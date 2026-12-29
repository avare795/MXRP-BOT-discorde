const {join} = require("node:path");
const {Events, PermissionFlagsBits: P} = require("discord.js");

const rules = {
  words: {title: "Vocabulaire interdit", description: "Mots ou expressions à bloquer.", input: "words"},
  invites: {title: "Invitations Discord", description: "Liens d’invitation vers des serveurs Discord."},
  links: {title: "Liens externes", description: "Liens qui mènent en dehors de Discord."},
  discordLinks: {title: "Liens Discord", description: "Liens vers Discord, y compris les aperçus et les fichiers hébergés."},
  media: {title: "Images et vidéos", description: "Images, GIF, vidéos et autocollants joints aux messages."},
  caps: {title: "Majuscules excessives", description: "Pour les messages d’au moins 12 lettres.", input: "number", label: "Pourcentage maximal", default: 75, min: 1, max: 100},
  emojis: {title: "Émojis excessifs", description: "Émojis classiques et personnalisés.", input: "number", label: "Émojis autorisés par message", default: 8, min: 1, max: 40},
  mentions: {title: "Mentions excessives", description: "Mentions de membres, de rôles, @everyone et @here.", input: "number", label: "Mentions autorisées par message", default: 5, min: 1, max: 30},
  pings: {title: "Pings interdits", description: "Mentions spécifiques à bloquer.", input: "pings"},
  flood: {title: "Spam de messages", description: "Messages envoyés par un même membre en 10 secondes, tous salons surveillés confondus.", input: "number", label: "Messages autorisés en 10 secondes", default: 5, min: 2, max: 25},
  markdown: {title: "Markdown interdit", description: "Titres, gras, italique, citations, listes, code, spoilers et liens avec libellé."},
};

const snowflake = /^\d{16,22}$/;
const ping = /^(?:@everyone|@here|<@(?:&|!)?\d{16,22}>)$/;
const invite = /(?:^|[^\p{L}\p{N}_.-])(?:https?:\/\/)?(?:www\.)?(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)[a-z\d-]+/iu;
const mentions = /<@(?:&|!)?\d{16,22}>|(?<![\p{L}\p{N}_])@(?:everyone|here)\b/gu;
const emoji = /<a?:\w{2,32}:\d{16,22}>|\p{RGI_Emoji}/gv;
const markdown = /^(?:#{1,3}|-#|>{1,3}|[-*]|\d+\.)[ \t]|\[[^\]\n]+\]\(https?:\/\/|(?<!\\)(\*\*\*|\*\*|__|~~|\|\||\*|_)(?=\S)[^\n]+?\1|`[^\n]*`/m;
const wordBoundaryCharacters = /[\p{L}\p{N}_]/u.source;
const normalize = text => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const staffPermissions = [P.Administrator, P.ManageGuild, P.ManageMessages];
const defaults = {enabled: false, staffExempt: true, rules: {}, roles: [], channels: [], users: []};
const problem = message => Object.assign(new Error(message), {publicMessage: message});

function list(value, limit, pattern, label) {
  if (!Array.isArray(value) || value.length > limit) throw problem(`Vérifie ${label}.`);
  const entries = value.map(item => typeof item === "string" ? item.trim() : "");
  if (!entries.every(item => pattern.test(item))) throw problem(`Vérifie ${label}.`);
  return [...new Set(entries)];
}

function exceptions(source) {
  return {
    roles: list(source.roles ?? [], 100, snowflake, "les rôles exemptés"),
    channels: list(source.channels ?? [], 300, snowflake, "les salons exemptés"),
    users: list(source.users ?? [], 100, snowflake, "les utilisateurs exemptés"),
  };
}

function normalizeSettings(body, available) {
  if (typeof body.enabled !== "boolean" || !body.rules || typeof body.rules !== "object" || Array.isArray(body.rules)) {
    throw problem("Réglages d’automodération invalides.");
  }
  if (body.enabled && !available) throw problem("MXRP doit avoir accès au contenu des messages pour activer ces règles.");
  const selected = {};
  for (const [key, spec] of Object.entries(rules)) {
    const rule = body.rules[key];
    if (!rule) continue;
    const enabled = rule.enabled === true;
    if (enabled && spec.input === "number" && (!Number.isInteger(rule.limit) || rule.limit < spec.min || rule.limit > spec.max)) {
      throw problem(`${spec.title} : choisis une limite de ${spec.min} à ${spec.max}.`);
    }
    const values = spec.input === "words" ? list(rule.values, 40, /^[^\r\n]{1,65}$/, "les mots interdits")
      : spec.input === "pings" ? list(rule.values, 40, ping, "les pings interdits") : undefined;
    if (enabled && values && !values.length) throw problem(`${spec.title} : ajoute au moins une valeur.`);
    selected[key] = {enabled, ...exceptions(rule), ...(spec.input === "number" ? {limit: rule.limit ?? spec.default} : {values})};
  }
  if (body.enabled && !Object.values(selected).some(rule => rule.enabled)) throw problem("Active au moins une règle.");
  return {enabled: body.enabled, staffExempt: body.staffExempt !== false, rules: selected, ...exceptions(body)};
}

function exempt(message, config) {
  const channel = message.channel;
  if ([message.channelId, channel?.parentId, channel?.parent?.parentId].some(id => config.channels?.includes(id))
      || config.users?.includes(message.author.id)) return true;
  return Boolean(config.roles?.length && (!message.member || config.roles.some(id => message.member.roles.cache.has(id))));
}

const isStaff = message => message.author.id === message.guild?.ownerId
  || Boolean(message.member?.permissions?.any(staffPermissions, false));

function linkMatches(text, discord) {
  for (const match of text.matchAll(/https?:\/\/[^\s<>]+|(?:^|[\s<(])(?:[\p{L}\d-]+\.)+(?:[\p{L}]{2,24})(?::\d+)?(?:[/?#][^\s<>]*)?(?![\p{L}\d-])/giu)) {
    try {
      const link = match[0].trimStart().replace(/^[<(]|[)\]}.,!?;]+$/g, "");
      const host = new URL(/^https?:\/\//i.test(link) ? link : "https://" + link).hostname.toLowerCase().replace(/\.$/, "");
      const internal = ["discord.com", "discordapp.com", "discordapp.net", "discord.gg"].some(domain => host === domain || host.endsWith("." + domain));
      if (internal === discord) return true;
    } catch {}
  }
  return false;
}

function violation(content, active) {
  if (active.words) {
    const text = normalize(content);
    for (const value of active.words.values) {
      const word = normalize(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (word && new RegExp(`(?<!${wordBoundaryCharacters})${word}(?!${wordBoundaryCharacters})`, "u").test(text)) return "words";
    }
  }
  if (active.invites && invite.test(content)) return "invites";
  if (active.links && linkMatches(content, false)) return "links";
  if (active.discordLinks && linkMatches(content, true)) return "discordLinks";
  if (active.caps) {
    const text = content.replace(/https?:\/\/\S+|<[^>]*>/g, "");
    const letters = text.match(/\p{L}/gu)?.length || 0;
    const upper = text.match(/\p{Lu}/gu)?.length || 0;
    if (letters >= 12 && upper * 100 > letters * active.caps.limit) return "caps";
  }
  if (active.emojis && [...content.matchAll(emoji)].length > active.emojis.limit) return "emojis";
  const pings = active.mentions || active.pings ? Array.from(content.matchAll(mentions), match => match[0].replace("<@!", "<@")) : [];
  if (active.mentions && pings.length > active.mentions.limit) return "mentions";
  if (active.pings?.values.some(value => pings.includes(value.replace("<@!", "<@")))) return "pings";
  if (active.markdown && markdown.test(content)) return "markdown";
  return "";
}

function registerAutoMod(client, {read, save, directory, contentAccess, log = () => {}}) {
  const file = join(directory, "automod.json");
  const guilds = read(file, {});
  const flood = new Map();
  const status = id => ({...defaults, ...guilds[id], available: contentAccess, definitions: rules});

  function configure(guild, body) {
    const next = normalizeSettings(body, contentAccess);
    save(file, {...guilds, [guild.id]: next});
    guilds[guild.id] = next;
    for (const key of flood.keys()) if (key.startsWith(guild.id + ":")) flood.delete(key);
    return status(guild.id);
  }

  function tooFast(message, limit) {
    const now = Date.now();
    const key = `${message.guildId}:${message.author.id}`;
    const recent = (flood.get(key) || []).filter(time => now - time < 10_000);
    recent.push(now);
    flood.delete(key);
    if (flood.size >= 5000) flood.delete(flood.keys().next().value);
    flood.set(key, recent.slice(-limit));
    return recent.length > limit;
  }

  async function inspect(message, edited) {
    const config = guilds[message.guildId];
    if (!contentAccess || !config?.enabled || !message.author || message.author.bot || message.webhookId || message.system || !message.deletable) return;
    if ((config.staffExempt !== false && isStaff(message)) || exempt(message, config)) return;
    const active = Object.fromEntries(Object.entries(config.rules).filter(([, rule]) => rule.enabled && !exempt(message, rule)));
    const spam = !edited && active.flood && tooFast(message, active.flood.limit);
    const media = active.media && (message.stickers?.size || message.attachments?.some(file =>
      /^(?:image|video)\//i.test(file.contentType || "") || /\.(?:png|jpe?g|gif|webp|avif|bmp|heic|svg|mp4|mov|m4v|webm|mkv|avi)$/i.test(file.name || "")));
    const action = violation(message.content || "", active) || (media ? "media" : spam ? "flood" : "");
    if (!action) return;
    try {
      await message.delete();
      log(message.guildId, "automod", "Message supprimé par l’automodération",
        `<@${message.author.id}> · ${rules[action].title}`, message.channelId);
      console.log("Automodération MXRP", message.guildId, message.channelId, action);
    } catch (error) {
      if (error.code !== 10008) console.warn("Automodération MXRP : suppression impossible", error.code || error.name);
    }
  }
  client.on(Events.MessageCreate, message => { void inspect(message, false); });
  client.on(Events.MessageUpdate, (previous, message) => {
    if (!message.partial && (previous.content !== message.content || previous.attachments?.size !== message.attachments?.size))
      void inspect(message, true);
  });
  return {status, configure};
}

module.exports = {registerAutoMod, normalizeSettings, violation};
