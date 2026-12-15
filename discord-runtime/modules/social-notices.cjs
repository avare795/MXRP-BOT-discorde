const {randomBytes, createHash} = require("node:crypto");
const {join} = require("node:path");

const platforms = {
  youtube: {name: "YouTube", event: "Nouvelle vidéo", fields: []},
  twitch: {name: "Twitch", event: "Live en cours", fields: ["clientId", "clientSecret"]},
  instagram: {name: "Instagram", event: "Nouvelle publication", fields: ["accessToken"]},
  tiktok: {name: "TikTok", event: "Nouvelle vidéo", fields: ["clientId", "clientSecret", "refreshToken"]},
};

function problem(message) {
  return Object.assign(new Error(message), {publicMessage: message});
}

async function responseFor(url, options = {}) {
  const response = await fetch(url, {...options, redirect: "error", signal: AbortSignal.timeout(15_000)});
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? "Accès refusé par la plateforme. Vérifiez les autorisations ou les identifiants."
      : response.status === 404 ? "Compte ou chaîne introuvable."
        : response.status === 429 ? "Limite de requêtes atteinte. Une nouvelle tentative est prévue."
          : `La plateforme a répondu HTTP ${response.status}.`;
    throw problem(message);
  }
  return response;
}

async function json(url, options) {
  return (await responseFor(url, options)).json();
}

function tokenForm(data) {
  return {method: "POST", body: new URLSearchParams(data)};
}
const bearer = token => ({Authorization: `Bearer ${token}`});

function decodeXml(text) {
  const known = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'"};
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code) => {
    if (code[0] !== "#") return known[code] || entity;
    const number = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
  });
}

async function youtube(source) {
  const url = "https://www.youtube.com/feeds/videos.xml?channel_id=" + encodeURIComponent(source.account);
  const data = await (await responseFor(url)).text();
  if (!/<feed[\s>]/.test(data)) throw problem("Le flux YouTube n’est pas disponible.");
  return Array.from(data.matchAll(/<entry>([\s\S]*?)<\/entry>/g), ([, entry]) => {
    const id = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const title = decodeXml(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "Nouvelle vidéo");
    return id && {id, title, url: `https://www.youtube.com/watch?v=${id}`};
  }).filter(Boolean);
}

async function twitch(source, remember) {
  const credentials = source.credentials;
  if (!credentials.accessToken || credentials.expiresAt < Date.now() + 60_000) {
    const token = await json("https://id.twitch.tv/oauth2/token", tokenForm({
      client_id: credentials.clientId, client_secret: credentials.clientSecret, grant_type: "client_credentials",
    }));
    remember({accessToken: token.access_token, expiresAt: Date.now() + token.expires_in * 1000});
  }
  const url = "https://api.twitch.tv/helix/streams?user_login=" + encodeURIComponent(source.account);
  const headers = {"Client-Id": credentials.clientId, ...bearer(credentials.accessToken)};
  try {
    if (!source.initialized) {
      const account = await json("https://api.twitch.tv/helix/users?login=" + encodeURIComponent(source.account), {headers});
      if (!account.data.length) throw problem("Compte Twitch introuvable.");
    }
    const result = await json(url, {headers});
    return result.data.map(stream => ({id: stream.id, title: stream.title, url: `https://www.twitch.tv/${source.account}`}));
  } catch (error) {
    if (error.publicMessage?.startsWith("Accès refusé")) remember({expiresAt: 0});
    throw error;
  }
}

async function instagram(source, remember) {
  const credentials = source.credentials;
  if (Date.now() - credentials.refreshedAt > 7 * 86_400_000) {
    const query = new URLSearchParams({grant_type: "ig_refresh_token", access_token: credentials.accessToken});
    const token = await json(`https://graph.instagram.com/refresh_access_token?${query}`);
    remember({accessToken: token.access_token, refreshedAt: Date.now()});
  }
  const options = {headers: bearer(credentials.accessToken)};
  const graph = "https://graph.instagram.com/v27.0";
  let account = source.account;
  if (account.startsWith("@")) {
    const profile = await json(`${graph}/me?fields=username`, options);
    if (profile.username?.toLowerCase() !== account.slice(1)) {
      throw problem(`Le jeton Instagram doit autoriser le compte ${account}.`);
    }
    account = "me";
  }
  const query = new URLSearchParams({fields: "id,caption,permalink,timestamp", limit: "20"});
  const result = await json(`${graph}/${account}/media?${query}`, options);
  return result.data.map(post => ({id: post.id, title: post.caption || "Nouvelle publication", url: post.permalink}));
}

async function tiktok(source, remember) {
  const credentials = source.credentials;
  if (!credentials.accessToken || credentials.expiresAt < Date.now() + 60_000) {
    const token = await json("https://open.tiktokapis.com/v2/oauth/token/", tokenForm({
      client_key: credentials.clientId, client_secret: credentials.clientSecret,
      grant_type: "refresh_token", refresh_token: credentials.refreshToken,
    }));
    if (!token.access_token) throw problem("TikTok a refusé le renouvellement du jeton. Vérifiez les identifiants et le droit video.list.");
    remember({accessToken: token.access_token, refreshToken: token.refresh_token || credentials.refreshToken,
      expiresAt: Date.now() + token.expires_in * 1000});
  }
  const result = await json("https://open.tiktokapis.com/v2/video/list/?fields=id,title,video_description,share_url", {
    method: "POST", headers: {...bearer(credentials.accessToken), "Content-Type": "application/json"},
    body: JSON.stringify({max_count: 20}),
  });
  if (result.error?.code && result.error.code !== "ok") throw problem("TikTok a refusé l’accès aux vidéos. Vérifiez le droit video.list.");
  return (result.data?.videos || []).map(video => ({id: video.id, title: video.title || video.video_description, url: video.share_url}));
}

const readers = {youtube, twitch, instagram, tiktok};
const domains = {youtube: "www.youtube.com", twitch: "www.twitch.tv", instagram: "www.instagram.com", tiktok: "www.tiktok.com"};
const readyForPolling = source => platforms[source.platform].fields.every(field => Boolean(source.credentials?.[field]));

const youtubeChannelId = /^UC[\w-]{22}$/;
const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"]);

async function resolveYouTubeAccount(value) {
  const input = typeof value === "string" ? value.trim() : "";
  if (youtubeChannelId.test(input)) return input;
  const invalid = () => problem("Collez le lien d’une chaîne ou d’une vidéo YouTube publique, ou saisissez son @pseudo.");
  let url;
  try {
    url = new URL(input.startsWith("@") ? `https://www.youtube.com/${input}`
      : /^[a-z]+:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    throw invalid();
  }
  if (!youtubeHosts.has(url.hostname) || !["http:", "https:"].includes(url.protocol)
      || url.username || url.password || url.port || input.length > 500) throw invalid();
  const path = url.pathname;
  const channel = path.match(/^\/channel\/(UC[\w-]{22})(?:\/|$)/)?.[1];
  if (channel) return channel;
  const shortHost = url.hostname === "youtu.be" || url.hostname === "www.youtu.be";
  const video = shortHost ? path.slice(1).replace(/\/$/, "")
    : path === "/watch" ? url.searchParams.get("v")
      : path.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1];
  const profile = !shortHost && path.match(/^\/(?:@[^/]+|(?:c|user)\/[^/]+)(?:\/|$)/)?.[0].replace(/\/$/, "");
  if (!profile && !/^[\w-]{11}$/.test(video || "")) throw invalid();
  let page = new URL(profile || `/watch?v=${video}`, "https://www.youtube.com");
  const signal = AbortSignal.timeout(10_000);
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      // Request the public page with optional cookies declined.
      const response = await fetch(page.href, {signal, redirect: "manual", headers: {Cookie: "SOCS=CAI"}});
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location) break;
        page = new URL(location, page);
        if (page.origin !== "https://www.youtube.com" || page.username || page.password) break;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        break;
      }
      const html = await response.text();
      const id = html.match(/<meta\s+itemprop=["']channelId["']\s+content=["'](UC[\w-]{22})["']/i)?.[1]
        || (profile && html.match(/<link\b[^>]*\bhref=["']https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]{22})["']/i)?.[1])
        || (profile && html.match(/<link\s+rel=["']canonical["']\s+href=["']https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})["']/i)?.[1]);
      if (id) return id;
      break;
    }
  } catch {
    throw problem("Impossible de joindre YouTube. Réessayez dans un instant.");
  }
  throw problem("Impossible d’identifier la chaîne avec ce lien. Essayez le lien public de la chaîne ou son identifiant UC…");
}

function identity(platform, value) {
  const account = (typeof value === "string" ? value : "").trim();
  if (platform === "youtube") {
    const id = account.match(/^(?:https:\/\/(?:www\.)?youtube\.com\/channel\/)?(UC[\w-]{22})\/?$/i)?.[1];
    if (id) return id;
    throw problem("YouTube : utilisez l’identifiant UC… ou l’URL /channel/ de la chaîne.");
  }
  if (platform === "twitch") {
    const login = account.match(/^(?:https:\/\/(?:www\.)?twitch\.tv\/|@)?([\w]{1,25})\/?$/i)?.[1];
    if (login) return login.toLowerCase();
    throw problem("Twitch : indiquez le pseudo ou l’URL de la chaîne.");
  }
  if (platform === "instagram") {
    if (!account || account === "me" || /^\d{5,25}$/.test(account)) return account || "me";
    const username = account.match(/^@([a-z\d._]{1,30})$/i)?.[1]
      || account.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-z\d._]{1,30})\/?(?:[?#].*)?$/i)?.[1];
    if (username && !/^\.+$/.test(username)) return "@" + username.toLowerCase();
    throw problem("Instagram : collez le lien du profil ou saisissez son @pseudo. Vous pouvez aussi indiquer « me » ou l’identifiant numérique.");
  }
  return "Compte TikTok autorisé";
}

function registerSocialNotices(client, {read, save, directory}) {
  const file = join(directory, "social-notices.json");
  const servers = read(file, {});
  const persist = () => save(file, servers);
  let timer;
  let busy = false;
  let again = false;

  function status(guild) {
    return (servers[guild] || []).map(source => {
      const {id, platform, label, account, channel, enabled, health, initialized} = source;
      const ready = readyForPolling(source);
      return {id, platform, label, account, channel, enabled, ready,
        health: ready ? health || (initialized ? "Surveillance active." : "En attente de la première vérification.")
          : "Compte enregistré. Identifiants à compléter dans MXRP Host."};
    });
  }

  function schedule(delay = 300_000) {
    if (busy) { again = true; return; }
    clearTimeout(timer);
    timer = setTimeout(poll, delay);
  }

  function configure(guild, body, local) {
    const sources = servers[guild] ||= [];
    const index = sources.findIndex(source => source.id === body.id);
    if (body.id && index < 0) throw problem("Ce compte suivi est introuvable.");
    if (body.action === "remove") {
      if (index < 0) throw problem("Choisissez un compte à retirer.");
      sources.splice(index, 1);
      persist();
      return status(guild);
    }
    const old = sources[index];
    const platform = body.platform;
    if (!Object.hasOwn(platforms, platform) || (old && old.platform !== platform)) throw problem("Choisissez une plateforme.");
    const account = identity(platform, body.account);
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (label.length > 80 || typeof body.enabled !== "boolean") throw problem("Vérifiez le nom et l’état du compte.");
    const fields = platforms[platform].fields;
    const entries = Object.entries(body.credentials || {}).filter(([, value]) => value !== "");
    if (entries.some(([key, value]) => !fields.includes(key) || typeof value !== "string"
        || !value.trim() || value.length > 4096)) throw problem("Identifiants de plateforme invalides.");
    if (entries.length && !local) throw problem("Pour enregistrer des identifiants, utilisez le tableau de bord MXRP Host.");
    const changingAccount = !old || old.account !== account;
    const credentials = {...old?.credentials, ...Object.fromEntries(entries.map(([key, value]) => [key, value.trim()]))};
    if (entries.length && platform !== "instagram") {
      delete credentials.accessToken;
      delete credentials.expiresAt;
    }
    if (platform === "instagram" && (entries.length || !credentials.refreshedAt)) credentials.refreshedAt = Date.now();
    const resetHistory = changingAccount || (platform === "tiktok" && entries.some(([key]) => key === "refreshToken"));
    const source = {
      ...old, id: old?.id || randomBytes(10).toString("hex"), platform, account,
      label: label || account, channel: body.channel, credentials, enabled: body.enabled,
      initialized: resetHistory ? false : old.initialized, seen: resetHistory ? [] : old.seen, health: "",
    };
    if (index < 0) sources.push(source);
    else sources[index] = source;
    persist();
    schedule(0);
    return status(guild);
  }

  async function check(guild, source) {
    const current = () => servers[guild]?.includes(source) && source.enabled;
    const remember = values => {
      if (current()) {
        Object.assign(source.credentials, values);
        persist();
      }
    };
    try {
      const posts = await readers[source.platform](source, remember);
      if (!current()) return;
      if (!source.initialized) {
        source.seen = posts.map(post => post.id);
        source.initialized = true;
        source.health = "Surveillance active.";
        persist();
        return;
      }
      const seen = new Set(source.seen || []);
      let destination;
      for (const post of [...posts].reverse()) {
        if (seen.has(post.id) || !current()) continue;
        if (typeof post.url !== "string" || !URL.canParse(post.url)) continue;
        const link = new URL(post.url);
        if (link.protocol !== "https:" || link.hostname !== domains[source.platform]) continue;
        destination ||= await client.channels.fetch(source.channel);
        if (!current()) return;
        if (destination?.guildId !== guild || !destination.isSendable()) throw problem("Le salon Discord n’est plus accessible.");
        const type = platforms[source.platform];
        const title = String(post.title || type.event).trim().replace(/[\r\n]+/g, " ").slice(0, 160);
        const nonce = createHash("sha256").update(`social:${source.id}:${post.id}`).digest("hex").slice(0, 24);
        await destination.send({
          content: `**${type.event} sur ${type.name}** · ${source.label}\n${title}\n${link.href}`,
          allowedMentions: {parse: []}, enforceNonce: true, nonce,
        });
        if (!current()) return;
        seen.add(post.id);
        source.seen = [...seen].slice(-200);
        persist();
      }
      if (source.health !== "Surveillance active.") {
        source.health = "Surveillance active.";
        persist();
      }
    } catch (error) {
      const health = error.publicMessage || "Vérification momentanément impossible. Nouvelle tentative prévue.";
      if (current() && source.health !== health) {
        source.health = health;
        persist();
      }
    }
  }

  async function poll() {
    busy = true;
    try {
      const targets = Object.entries(servers).flatMap(([guild, sources]) =>
        sources.filter(source => source.enabled && readyForPolling(source) && client.guilds.cache.has(guild)).map(source => [guild, source]));
      for (let index = 0; index < targets.length; index += 4) {
        await Promise.all(targets.slice(index, index + 4).map(([guild, source]) => check(guild, source)));
      }
    } finally {
      busy = false;
      const delay = again ? 0 : 300_000;
      again = false;
      schedule(delay);
    }
  }
  return {status, configure, start: () => schedule(0)};
}

module.exports = {registerSocialNotices, resolveYouTubeAccount};
