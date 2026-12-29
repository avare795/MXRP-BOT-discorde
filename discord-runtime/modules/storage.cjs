const {closeSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync} = require("node:fs");

// A phone can lose power at any time. A damaged file is set aside so the bot still starts.
function read(file, fallback) {
  let source;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
  try {
    return JSON.parse(source);
  } catch {
    try { renameSync(file, `${file}.corrompu-${Date.now()}`); } catch {}
    console.error("Réglages illisibles mis de côté", file.split("/").at(-1));
    return fallback;
  }
}

function save(file, value) {
  const temporary = file + ".tmp";
  const descriptor = openSync(temporary, "w", 0o600);
  try {
    writeFileSync(descriptor, JSON.stringify(value));
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, file);
}

module.exports = {read, save};
