const {join} = require("node:path");
const jpeg = require("jpeg-js");
const {PNG} = require("pngjs");

const maxBytes = 4 * 1024 * 1024;
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const cdn = new Set(["https://cdn.discordapp.com", "https://media.discordapp.net"]);
const mrBeastGallery = ["203b57253a7b3518", "b8f3b5a02034a595", "08202c8a47020302", "9c8b67a381626014"];

function matchesKnownGallery(hashes) {
  const matched = new Set();
  for (const hash of hashes) {
    if (!/^[a-f0-9]{16}$/.test(hash)) continue;
    const index = mrBeastGallery.findIndex((reference, i) => !matched.has(i)
      && (BigInt("0x" + hash) ^ BigInt("0x" + reference)).toString(2).replaceAll("0", "").length <= 6);
    if (index >= 0) matched.add(index);
  }
  return matched.size >= 3;
}

function matchesCryptoSpam(texts) {
  const images = texts.map(text => text.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim());
  const bonus = /\b(?:activate code for bonus|claim (?:your )?(?:crypto )?bonus|crypto bonus)\b/;
  const withdrawal = /\b(?:withdrawal success(?:ful(?:ly)?)?|withdrawal of)\b/;
  const crypto = /\b(?:crypto(?:currency)?|usdt|bitcoin|btc)\b/;
  const impersonation = /\b(?:donald (?:j )?trump|mr ?beast)\b/;
  return images.some((image, index) => bonus.test(image) && images.some((other, second) => second !== index && withdrawal.test(other)))
    && images.some(image => crypto.test(image))
    && (images.some(image => impersonation.test(image)) || images.filter(image => withdrawal.test(image)).length >= 2);
}

async function imageBytes(attachment) {
  const url = new URL(attachment.url);
  if (!cdn.has(url.origin) || !url.pathname.startsWith("/attachments/") || url.username || url.password) return null;
  const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(6000)});
  if (!response.ok || !imageTypes.has(response.headers.get("content-type"))) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function fingerprint(bytes) {
  try {
    let image;
    if (bytes[0] === 255 && bytes[1] === 216) {
      image = jpeg.decode(bytes, {maxResolutionInMP:8, maxMemoryUsageInMB:96});
    } else if (bytes.length > 24 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      && bytes.readUInt32BE(16) * bytes.readUInt32BE(20) <= 8_000_000) {
      image = PNG.sync.read(bytes);
    } else return "";
    const scaleX = image.width / 9;
    const scaleY = image.height / 8;
    let bits = 0n;
    for (let y = 0; y < 8; y++) {
      let left = 0;
      for (let x = 0; x < 9; x++) {
        const firstX = Math.floor(x * scaleX), lastX = Math.max(firstX + 1, Math.floor((x + 1) * scaleX));
        const firstY = Math.floor(y * scaleY), lastY = Math.max(firstY + 1, Math.floor((y + 1) * scaleY));
        let sum = 0;
        for (let j = firstY; j < lastY; j++) for (let i = firstX; i < lastX; i++) {
          const pixel = (j * image.width + i) * 4;
          sum += 0.3 * image.data[pixel] + 0.5 * image.data[pixel + 1] + 0.2 * image.data[pixel + 2];
        }
        const gray = sum / ((lastX - firstX) * (lastY - firstY));
        if (x > 0) bits = (bits << 1n) | (left > gray ? 1n : 0n);
        left = gray;
      }
    }
    return bits.toString(16).padStart(16, "0");
  } catch { return ""; }
}

let reading = null;
async function readScreens(pictures) {
  if (reading) return [];
  reading = (async () => {
    const {createWorker, PSM} = require("tesseract.js");
    const langPath = join(__dirname, "../node_modules/@tesseract.js-data/eng/4.0.0_best_int");
    const worker = await createWorker("eng", 1, {langPath, cacheMethod:"none"});
    try {
      await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT});
      const texts = [];
      for (const bytes of pictures) {
        try {
          const result = await worker.recognize(bytes);
          texts.push(result.data.text.slice(0,20000));
        } catch { texts.push(""); }
      }
      return texts;
    } finally { await worker.terminate(); }
  })();
  try { return await reading; }
  finally { reading = null; }
}

function cryptoSpamAttachments(message) {
  const text = message.content || "";
  if (!/<@!?\d{16,22}>|@everyone|@here/.test(text) || text.replace(/<@!?\d{16,22}>|@everyone|@here/g, "").trim()) return [];
  const images = [...message.attachments.values()].filter(attachment => imageTypes.has(attachment.contentType)
    && attachment.size <= maxBytes && attachment.width > 0 && attachment.height > 0
    && attachment.width * attachment.height <= 8_000_000);
  return images.length >= 3 ? images.slice(0, 4) : [];
}

async function detectCryptoImageSpam(images) {
  const pictures = [];
  for (const image of images) {
    try {
      const bytes = await imageBytes(image);
      if (bytes) pictures.push(bytes);
    } catch {
      // Continue checking the remaining attachments when an image is unavailable.
    }
  }
  if (matchesKnownGallery(pictures.map(fingerprint))) return true;
  if (pictures.length < 3) return false;
  try { return matchesCryptoSpam(await readScreens(pictures)); }
  catch { return false; }
}

module.exports = {cryptoSpamAttachments, detectCryptoImageSpam, matchesCryptoSpam, matchesKnownGallery};
