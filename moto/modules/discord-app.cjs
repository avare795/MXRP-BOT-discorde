const {createHash} = require("node:crypto");
const {appendFileSync, readFileSync, renameSync, statSync, writeFileSync} = require("node:fs");
const {homedir} = require("node:os");
const {setTimeout: delay} = require("node:timers/promises");
const {join} = require("node:path");
const {
  ChannelType, Client, Events, GatewayIntentBits, InteractionContextType,
  MessageFlags, Partials, PermissionFlagsBits, SlashCommandBuilder,
} = require("discord.js");
const {commandAccess} = require("./command-access.cjs");
const {registerTickets} = require("./tickets.cjs");
const {registerGiveaways} = require("./giveaways.cjs");
const {startConfigBridge} = require("./config-bridge.cjs");
const {registerMemberNotices} = require("./member-notices.cjs");
const {registerServerLogs} = require("./server-logs.cjs");
const {registerSocialNotices} = require("./social-notices.cjs");
const {registerSelfRoles} = require("./self-roles.cjs");
const {registerHoneypot} = require("./honeypot.cjs");
const {registerAutoMod} = require("./automod.cjs");
const {registerStatChannels} = require("./stat-channels.cjs");
const {registerTempVoice} = require("./temp-voice.cjs");
const {registerClearMessages} = require("./clear-messages.cjs");
const {registerVoiceModeration} = require("./voice-moderation.cjs");
const {registerDiscordSettings} = require("./discord-settings.cjs");

process.umask(0o077);
const panel = join(process.env.MXRP_DATA || homedir(), ".bot-dashboard");
const canUse = commandAccess(panel);
const tokenFile = join(panel, "discord-bot-token.json");
const appFile = join(panel, "discord-app.json");
const stateFile = join(panel, "servers.json");
const roadmapFile = join(panel, "roadmaps.json");
const roadmapUrl = "https://github.com/avare795/MXRP-ragdoll/blob/main/ROADMAP.md";
const roadmapRaw = "https://raw.githubusercontent.com/avare795/MXRP-ragdoll/main/ROADMAP.md";
const membersEnabled = process.env.MXRP_MEMBERS_INTENT === "1";
const imageAccess = process.env.MXRP_MESSAGE_INTENT === "1" || read(join(panel, "message-content-intent.json"), false) === true;
const intents = [
  GatewayIntentBits.Guilds, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildInvites,
  GatewayIntentBits.GuildExpressions ?? GatewayIntentBits.GuildEmojisAndStickers,
  GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildScheduledEvents,
];
if (membersEnabled) intents.push(GatewayIntentBits.GuildMembers);
if (imageAccess) intents.push(GatewayIntentBits.MessageContent);
const client = new Client({intents, partials: [Partials.Channel, Partials.Message, Partials.GuildMember, Partials.Reaction, Partials.User]});
const connectionFile = join(panel, "discord-connection.jsonl");
const outages = new Map();
const errorCode = error => {
  const value = String(error?.cause?.code || error?.code || error?.name || "");
  return /^[a-zA-Z0-9_]{1,64}$/.test(value) ? value : "";
};
function recordConnection(event, fields = {}) {
  try {
    if ((statSync(connectionFile, {throwIfNoEntry: false})?.size || 0) >= 128_000) {
      renameSync(connectionFile, connectionFile + ".previous");
    }
    appendFileSync(connectionFile, JSON.stringify({at: Date.now(), pid: process.pid, event, ...fields}) + "\n", {mode: 0o600});
  } catch (error) {
    console.warn("Journal de connexion indisponible", errorCode(error));
  }
}
recordConnection("start");
process.on("exit", code => recordConnection("exit", {code}));
process.on("uncaughtExceptionMonitor", error => recordConnection("fatal", {code: errorCode(error)}));
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    recordConnection("stop", {code: signal});
    process.kill(process.pid, signal);
  });
}
client.on(Events.ShardDisconnect, (event, shard) => {
  if (!outages.has(shard)) outages.set(shard, Date.now());
  recordConnection("disconnect", {shard, code: event.code});
});
client.on(Events.ShardReconnecting, shard => {
  if (!outages.has(shard)) outages.set(shard, Date.now());
  recordConnection("reconnecting", {shard});
});
function connected(shard) {
  const since = outages.get(shard);
  outages.delete(shard);
  recordConnection("connected", {shard, ...(since ? {duration: Date.now() - since} : {})});
}
client.on(Events.ShardReady, connected);
client.on(Events.ShardResume, connected);
client.on(Events.ShardError, (error, shard) => recordConnection("gateway_error", {shard, code: errorCode(error)}));
const basePermissions = [
  PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
];
const invitePermissions = [
  ...basePermissions,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.Administrator,
].reduce((sum, flag) => sum | flag, 0n);

function read(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

function save(file, value) {
  const temp = file + ".tmp";
  writeFileSync(temp, JSON.stringify(value), {mode: 0o600});
  renameSync(temp, file);
}

const servers = read(stateFile, {});
const roadmaps = read(roadmapFile, {});
const giveaways = registerGiveaways(client, {read, save, directory: panel});
const tickets = registerTickets(client, {read, save, directory: panel, canUse});
const memberNotices = registerMemberNotices(client, {read, save, directory: panel, enabled: membersEnabled});
const serverLogs = registerServerLogs(client, {read, save, directory: panel});
const social = registerSocialNotices(client, {read, save, directory: panel});
const selfRoles = registerSelfRoles(client, {read, save, directory: panel, captchaEnabled: id => memberNotices.status(id).captcha});
const honeypot = registerHoneypot(client, {read, save, directory: panel, imageAccess, log: serverLogs.emit});
const autoMod = registerAutoMod(client, {read, save, directory: panel, contentAccess: imageAccess, log: serverLogs.emit});
const statChannels = registerStatChannels(client, {read, save, directory: panel, membersEnabled});
const tempVoice = registerTempVoice(client, {read, save, directory: panel});
const clearCommand = registerClearMessages(client, canUse);
const voiceModeration = registerVoiceModeration(client, {read, save, directory: panel, canUse});
const settingsCommand = registerDiscordSettings(client, panel, canUse);
const registeringSettings = new Map();

function registerGuildSettings(guild) {
  if (registeringSettings.has(guild.id)) return registeringSettings.get(guild.id);
  const {contexts, integration_types, dm_permission, ...commandData} = settingsCommand;
  const pending = guild.commands.create(commandData).then(command => {
    console.log(`Commande /configurer disponible dans ${guild.name} (${command.id}).`);
  }).finally(() => registeringSettings.delete(guild.id));
  registeringSettings.set(guild.id, pending);
  return pending;
}

async function syncSettingsCommands(ready) {
  const guilds = [...ready.guilds.cache.values()];
  if (!guilds.length) return;
  let complete = true;
  for (const guild of guilds) {
    if (!guild.available) {
      complete = false;
      continue;
    }
    try {
      await registerGuildSettings(guild);
    } catch (error) {
      complete = false;
      console.error("Inscription locale de /configurer en échec", guild.id, error.code || error.name);
    }
  }
  if (!complete) return;
  const commands = await ready.application.commands.fetch();
  const globalSettings = commands.find(command => command.name === settingsCommand.name);
  if (globalSettings) {
    await globalSettings.delete();
    console.log("Ancienne commande globale /configurer retirée après inscription dans les serveurs.");
  }
}

for (const event of [Events.GuildCreate, Events.GuildAvailable]) {
  client.on(event, guild => {
    if (!client.isReady()) return;
    void registerGuildSettings(guild).catch(error => console.warn("Inscription locale de /configurer en échec", guild.id, error.code || error.name));
  });
}
const command = new SlashCommandBuilder()
  .setName("releases")
  .setDescription("Gérer les annonces GitHub de MXRP-ragdoll")
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(null)
  .addSubcommand(sub => sub.setName("configurer").setDescription("Choisir le salon et la mention")
    .addChannelOption(option => option.setName("salon").setDescription("Salon des releases")
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
    .addStringOption(option => option.setName("mention").setDescription("Personnes à notifier")
      .addChoices({name: "Sans mention", value: "none"}, {name: "@everyone", value: "everyone"}, {name: "@everyone et rôles", value: "both"},
        {name: "Un ou plusieurs rôles", value: "role"}))
    .addRoleOption(option => option.setName("role").setDescription("Premier rôle à notifier"))
    .addRoleOption(option => option.setName("role2").setDescription("Deuxième rôle à notifier"))
    .addRoleOption(option => option.setName("role3").setDescription("Troisième rôle à notifier"))
    .addRoleOption(option => option.setName("role4").setDescription("Quatrième rôle à notifier"))
    .addRoleOption(option => option.setName("role5").setDescription("Cinquième rôle à notifier")))
  .addSubcommand(sub => sub.setName("etat").setDescription("Consulter la configuration"))
  .addSubcommand(sub => sub.setName("desactiver").setDescription("Arrêter les annonces sur ce serveur"))
  .addSubcommand(sub => sub.setName("derniere").setDescription("Afficher la dernière release GitHub en privé"));

const roadmapCommand = new SlashCommandBuilder()
  .setName("roadmap")
  .setDescription("Synchroniser la roadmap GitHub avec un salon Discord")
  .setDefaultMemberPermissions(null)
  .addSubcommand(sub => sub.setName("configurer").setDescription("Choisir le salon de la roadmap")
    .addChannelOption(option => option.setName("salon").setDescription("Salon de la roadmap")
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
  .addSubcommand(sub => sub.setName("desactiver").setDescription("Arrêter les mises à jour de la roadmap"));

function roleIds(settings) {
  return settings.roles ?? (settings.role ? [settings.role] : []);
}

function mentionText(settings) {
  const everyone = ["everyone", "both"].includes(settings.mention) ? ["@everyone"] : [];
  const roles = ["role", "both"].includes(settings.mention) ? roleIds(settings).map(id => "<@&" + id + ">") : [];
  return [...everyone, ...roles].join(" ");
}

function configureReleases(id, channel, mention, roles) {
  const current = servers[id];
  const sameChannel = current?.channel === channel;
  const settings = {
    enabled: true, channel, mention, roles,
    since: current?.enabled && sameChannel ? current.since : new Date().toISOString(),
    announced: sameChannel ? current.announced || [] : [],
    latest: sameChannel ? current.latest : undefined,
  };
  servers[id] = settings;
  save(stateFile, servers);
  schedulePoll(0);
  return settings;
}

function configureRoadmap(id, channel) {
  const previous = roadmaps[id];
  roadmaps[id] = previous?.channel === channel
    ? {...previous, enabled: true, revision: ""}
    : {enabled: true, channel, message: "", revision: ""};
  save(roadmapFile, roadmaps);
  void syncRoadmaps();
}

function disableUpdate(id, section) {
  const [settings, file] = section === "roadmap" ? [roadmaps, roadmapFile] : [servers, stateFile];
  if (!settings[id]) return;
  settings[id] = {...settings[id], enabled: false};
  save(file, settings);
}

async function configurationStatus(id) {
  const release = servers[id];
  const roadmap = roadmaps[id];
  return {
    releases: release ? {channel: release.channel, enabled: release.enabled, mention: release.mention, roles: roleIds(release)} : null,
    roadmap: roadmap ? {channel: roadmap.channel, enabled: roadmap.enabled} : null,
    panels: tickets.panels(id),
    ticketAvailability: tickets.availability(id),
    members: memberNotices.status(id),
    logs: serverLogs.status(id),
    social: social.status(id),
    selfRoles: await selfRoles.list(client.guilds.cache.get(id)),
    honeypot: honeypot.status(id),
    automod: autoMod.status(id),
    stats: statChannels.status(id),
    tempVoice: tempVoice.status(id),
  };
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand() || !["releases", "roadmap"].includes(interaction.commandName)) return;
  const reply = content => interaction.deferred
    ? interaction.editReply({content, allowedMentions: {parse: []}})
    : interaction.reply({content, flags: MessageFlags.Ephemeral, allowedMentions: {parse: []}});
  try {
    if (!canUse(interaction)) {
      await reply("Cette commande est réservée aux membres autorisés.");
      return;
    }
    const id = interaction.guildId;
    const current = servers[id];
    const selected = interaction.options.getSubcommand();
    const subcommand = interaction.commandName === "roadmap"
      ? (selected === "configurer" ? "roadmap" : "roadmap-desactiver")
      : selected;
    if (subcommand === "derniere") {
      await interaction.deferReply({flags: MessageFlags.Ephemeral});
      const latest = (await fetchReleases()).at(-1);
      await reply(latest
        ? `Dernière release : **${(latest.name || latest.tag_name).slice(0, 160)}**\n${latest.html_url}`
        : "Aucune release publique sur GitHub.");
      return;
    }
    if (subcommand === "etat") {
      const releases = current?.enabled
        ? `Salon : <#${current.channel}>. Mention : ${mentionText(current) || "aucune"}.`
        : "Les annonces sont désactivées sur ce serveur.";
      const roadmap = roadmaps[id]?.enabled ? `Roadmap : <#${roadmaps[id].channel}>.` : "Roadmap désactivée.";
      await reply(`${releases}\n${roadmap}`);
      return;
    }
    if (subcommand === "roadmap-desactiver") {
      disableUpdate(id, "roadmap");
      await reply("Les mises à jour de la roadmap sont désactivées.");
      return;
    }
    if (subcommand === "desactiver") {
      disableUpdate(id, "releases");
      await reply("Les annonces sont désactivées sur ce serveur.");
      return;
    }
    const channel = interaction.options.getChannel("salon", true);
    const isRoadmap = subcommand === "roadmap";
    const roles = isRoadmap ? [] : ["role", "role2", "role3", "role4", "role5"]
      .map(name => interaction.options.getRole(name)).filter(Boolean);
    const mention = (isRoadmap ? null : interaction.options.getString("mention")) || (roles.length ? "role" : "none");
    if ((["role", "both"].includes(mention)) !== Boolean(roles.length) || roles.some(role => role.id === id)) {
      await reply("Choisissez entre un et cinq rôles, ou sélectionnez @everyone sans ajouter de rôle.");
      return;
    }
    await interaction.deferReply({flags: MessageFlags.Ephemeral});
    const guild = interaction.guild ?? await client.guilds.fetch(id);
    const [target, member] = await Promise.all([
      guild.channels.fetch(channel.id, {force: true}),
      guild.members.fetchMe({force: true}),
    ]);
    if (!target?.isSendable()) {
      await reply(`Je n’arrive pas à accéder à <#${channel.id}>. Vérifiez que le bot peut voir ce salon.`);
      return;
    }
    const botPermissions = target.permissionsFor(member);
    const labels = ["Voir le salon", "Envoyer des messages"];
    const missing = basePermissions.flatMap((permission, index) => botPermissions.has(permission) ? [] : [labels[index]]);
    if (missing.length) {
      await reply(`Permissions manquantes pour MXRP dans <#${channel.id}> : ${missing.join(", ")}.`);
      return;
    }
    if (isRoadmap) {
      configureRoadmap(id, channel.id);
      await reply(`La roadmap sera publiée et mise à jour dans <#${channel.id}>. Les mises à jour se font sans mention.`);
      return;
    }
    if ((["everyone", "both"].includes(mention) || roles.some(role => !role.mentionable)) &&
        !botPermissions.has(PermissionFlagsBits.MentionEveryone)) {
      await reply("Il me faut la permission de mentionner @everyone et les rôles dans ce salon pour cette option.");
      return;
    }
    const settings = configureReleases(id, channel.id, mention, [...new Set(roles.map(role => role.id))]);
    await reply(`La dernière release disponible sera publiée dans <#${channel.id}> si elle n’y a pas déjà été annoncée. Mention pour les prochaines releases : ${mentionText(settings) || "aucune"}.`);
  } catch (error) {
    console.error("Commande Discord en échec", error.code || error.name);
    if (!interaction.replied) await reply("Impossible d’enregistrer cette configuration. Réessayez.").catch(() => {});
  }
});

async function fetchReleases() {
  const results = [];
  for (let page = 1; ; page += 1) {
    const response = await fetch(`https://api.github.com/repos/avare795/MXRP-ragdoll/releases?per_page=100&page=${page}`, {
      headers: {Accept: "application/vnd.github+json", "User-Agent": "MXRP-ragdoll-release-bot"},
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
    const releases = await response.json();
    results.push(...releases.filter(release => !release.draft && release.published_at));
    if (releases.length < 100) break;
  }
  return results.sort((a, b) => a.published_at.localeCompare(b.published_at) || a.id - b.id);
}

function messageFor(id, release, settings, canEmbed) {
  const description = (release.body || "").trim().slice(0, 3000);
  const embed = {
    title: `${release.prerelease ? "Préversion" : "Nouvelle release"} · ${release.name || release.tag_name}`.slice(0, 256),
    url: release.html_url, timestamp: release.published_at, color: 0x5865F2,
    footer: {text: `MXRP-ragdoll · ${release.tag_name}`.slice(0, 2048)},
  };
  if (description) embed.description = description;
  const mention = mentionText(settings);
  const content = canEmbed ? mention : [
    mention, embed.title, release.html_url, description.slice(0, 1400),
  ].filter(Boolean).join("\n").slice(0, 2000);
  return {
    content, embeds: canEmbed ? [embed] : [],
    flags: canEmbed ? undefined : MessageFlags.SuppressEmbeds,
    allowedMentions: {
      parse: ["everyone", "both"].includes(settings.mention) ? ["everyone"] : [],
      roles: ["role", "both"].includes(settings.mention) ? roleIds(settings) : [],
    },
    nonce: createHash("sha256").update(`${id}:${release.id}`).digest("hex").slice(0, 24),
    enforceNonce: true,
  };
}

let syncingRoadmaps = false;

async function syncRoadmaps() {
  if (syncingRoadmaps) return;
  const targets = Object.entries(roadmaps).filter(([id, settings]) => settings.enabled && client.guilds.cache.has(id));
  if (targets.length === 0) return;
  syncingRoadmaps = true;
  try {
    const response = await fetch(roadmapRaw, {
      headers: {"User-Agent": "MXRP-ragdoll-roadmap-bot"},
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
    const markdown = (await response.text()).trim();
    if (!markdown) throw new Error("ROADMAP.md est vide");
    const revision = createHash("sha256").update(markdown).digest("hex");
    const link = `\n\n[Voir la roadmap complète sur GitHub](${roadmapUrl})`;
    const limit = 2000 - link.length;
    const lines = markdown
      .replace(/^\s*- \[ \]\s*/gm, "• ⬜ ")
      .replace(/^\s*- \[[xX]\]\s*/gm, "• ✅ ");
    const content = (lines.length > limit ? lines.slice(0, limit - 1).trimEnd() + "…" : lines) + link;
    const payload = {content, allowedMentions: {parse: []}, flags: MessageFlags.SuppressEmbeds};
    for (const [id, settings] of targets) {
      if (settings.revision === revision || roadmaps[id] !== settings) continue;
      try {
        const channel = await client.channels.fetch(settings.channel);
        if (!channel?.isSendable() || channel.guildId !== id || roadmaps[id] !== settings) continue;
        const edited = settings.message
          ? await channel.messages.edit(settings.message, payload).catch(error => {
            if (error.code !== 10008) throw error;
            return null;
          })
          : null;
        const message = edited || await channel.send(payload);
        if (roadmaps[id] !== settings) continue;
        settings.message = message.id;
        settings.revision = revision;
        save(roadmapFile, roadmaps);
        console.log(`Roadmap synchronisée sur le serveur ${id}.`);
      } catch (error) {
        console.error(`Roadmap non mise à jour sur le serveur ${id}`, error.code || error.name);
      }
    }
  } catch (error) {
    console.error("Vérification de la roadmap en échec", error.message);
  } finally {
    syncingRoadmaps = false;
  }
}

let polling = false;
let pollTimer;
let pollAgain = false;

function schedulePoll(delay = 300_000) {
  if (polling) {
    pollAgain = true;
    return;
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, delay);
}

async function poll() {
  polling = true;
  try {
    void syncRoadmaps();
    const targets = Object.entries(servers).filter(([id, settings]) => settings.enabled && client.guilds.cache.has(id));
    if (targets.length === 0) return;
    const releases = await fetchReleases();
    const latestRelease = releases.at(-1);
    if (!latestRelease) return;
    for (const [id, settings] of targets) {
      try {
        const pending = releases.filter(release => !settings.announced.includes(release.id)
          && (release.id === latestRelease.id || Date.parse(release.published_at) >= Date.parse(settings.since)));
        const channel = await client.channels.fetch(settings.channel);
        if (!channel?.isSendable() || channel.guildId !== id) throw new Error("Salon inaccessible");
        const member = await channel.guild.members.fetchMe();
        const permissions = channel.permissionsFor(member);
        const canEmbed = permissions.has(PermissionFlagsBits.EmbedLinks);
        for (const release of pending) {
          if (servers[id] !== settings) break;
          const catchUp = Date.parse(release.published_at) < Date.parse(settings.since);
          const delivery = catchUp ? {...settings, mention: "none"} : settings;
          if (["everyone", "both"].includes(delivery.mention) && !permissions.has(PermissionFlagsBits.MentionEveryone)
            || delivery.mention === "role" && !permissions.has(PermissionFlagsBits.MentionEveryone)
              && roleIds(delivery).some(role => !channel.guild.roles.cache.get(role)?.mentionable)) {
            console.warn("Mention de release non autorisée dans le salon", id, channel.id);
          }
          const message = await channel.send(messageFor(id, release, delivery, canEmbed));
          const latest = servers[id];
          if (latest.channel === settings.channel) {
            latest.announced.push(release.id);
            if (release.id === latestRelease.id) latest.latest = {release: release.id, message: message.id};
            save(stateFile, servers);
          }
          console.log(`Release ${release.tag_name} publiée sur le serveur ${id}.`);
        }
        if (!pending.length && servers[id] === settings) {
          await ensureLatest(id, settings, channel, latestRelease, permissions, canEmbed);
        }
      } catch (error) {
        console.error(`Annonce non envoyée sur le serveur ${id}`, error.code || error.name);
      }
    }
  } catch (error) {
    console.error("Vérification des releases en échec", error.message);
  } finally {
    polling = false;
    const delay = pollAgain ? 0 : 300_000;
    pollAgain = false;
    schedulePoll(delay);
  }
}

async function ensureLatest(id, settings, channel, release, permissions, canEmbed) {
  const canRead = permissions.has(PermissionFlagsBits.ReadMessageHistory);
  const recorded = settings.latest?.release === release.id ? settings.latest : null;
  if (recorded) {
    if (!canRead) return;
    try {
      await channel.messages.fetch({message: recorded.message, force: true, cache: false});
      return;
    } catch (error) {
      if (error.code !== 10008) throw error;
    }
  } else if (canRead) {
    const messages = await channel.messages.fetch({limit: 50, cache: false});
    const existing = messages.find(message => message.author.id === client.user.id && !message.interactionMetadata
      && (message.content.includes(release.html_url) || message.embeds.some(embed => embed.url === release.html_url)));
    if (existing && servers[id] === settings) {
      settings.latest = {release: release.id, message: existing.id};
      save(stateFile, servers);
      return;
    }
  }
  if (servers[id] !== settings) return;
  const payload = messageFor(id, release, {...settings, mention: "none"}, canEmbed);
  payload.nonce = createHash("sha256").update(`restore:${id}:${release.id}:${recorded?.message || ""}`).digest("hex").slice(0, 24);
  const message = await channel.send(payload);
  if (servers[id].channel === settings.channel) {
    servers[id].latest = {release: release.id, message: message.id};
    save(stateFile, servers);
  }
  console.log(`Dernière release ${release.tag_name} remise dans le salon du serveur ${id}, sans ping.`);
}

client.once(Events.ClientReady, async ready => {
  try {
    const params = new URLSearchParams({
      client_id: ready.application.id, scope: "bot applications.commands",
      permissions: String(invitePermissions), integration_type: "0",
    });
    save(appFile, {id: ready.application.id, invite: `https://discord.com/oauth2/authorize?${params}`});
    console.log(`Application Discord connectée : ${ready.user.tag}.`);
    startConfigBridge(client, panel, {
      status: configurationStatus, releases: configureReleases, roadmap: configureRoadmap,
      disable: disableUpdate, tickets: tickets.publishSetup, removeTicketPanel: tickets.removePanel,
      ticketAvailability: tickets.setAvailability,
      giveawayList: giveaways.list, giveawayConfigure: giveaways.configure,
      members: memberNotices.configure, memberStatus: memberNotices.status,
      logs: serverLogs.configure, logConfiguration: serverLogs.emit,
      social: social.configure,
      selfRoles: selfRoles.publish, retireTemplate: selfRoles.retireTemplate, removeSelfRolePanel: selfRoles.remove,
      honeypot: honeypot.configure,
      automod: autoMod.configure,
      stats: statChannels.configure,
      tempVoice: tempVoice.configure,
    });
    console.log(`Événements d’arrivée et de départ : ${membersEnabled ? "actifs" : "autorisation Discord manquante"}.`);
    schedulePoll(0);
    social.start();
    statChannels.start();
    tempVoice.start();
    voiceModeration.start();
  } catch (error) {
    recordConnection("fatal", {code: errorCode(error)});
    console.error("Initialisation de MXRP en échec", errorCode(error));
    process.exit(1);
  }
  void registerCommands(ready).catch(error => {
    recordConnection("command_error", {command: "synchronisation", code: errorCode(error)});
  });
});

async function registerCommands(ready) {
  const roadmapData = roadmapCommand.toJSON();
  let pending = [
    [settingsCommand.name, () => syncSettingsCommands(ready)],
    ["mod", () => ready.application.commands.create(voiceModeration.command)],
    ["clear", () => ready.application.commands.create(clearCommand)],
    ["releases", () => ready.application.commands.create(command.toJSON())],
    ["roadmap", () => ready.application.commands.create({...roadmapData, contexts: [InteractionContextType.Guild]})],
    ["tickets", () => ready.application.commands.create(tickets.command)],
  ];
  for (const retryDelay of [0, 10_000, 30_000, 120_000]) {
    if (retryDelay) await delay(retryDelay);
    const failed = [];
    for (const [name, register] of pending) {
      try {
        await register();
      } catch (error) {
        recordConnection("command_error", {command: name, code: errorCode(error)});
        console.warn(`Inscription de /${name} en échec`, errorCode(error));
        if (!error?.status || error.status === 429 || error.status >= 500) failed.push([name, register]);
      }
    }
    pending = failed;
    if (!pending.length) break;
  }
  // Keep a working local command until the global version is confirmed.
  const globalCommands = await ready.application.commands.fetch();
  if (!globalCommands.some(existing => existing.name === roadmapData.name)) return;
  for (const id of Object.keys(servers)) {
    const guild = ready.guilds.cache.get(id);
    if (!guild) continue;
    try {
      const localCommands = await guild.commands.fetch();
      const duplicate = localCommands.find(existing => existing.name === roadmapData.name);
      if (duplicate) {
        await duplicate.delete();
        console.log(`Doublon local de /roadmap retiré du serveur ${id}.`);
      }
    } catch (error) {
      console.error(`Vérification du doublon /roadmap en échec sur ${id}`, error.code || error.name);
    }
  }
}

client.on(Events.Error, error => {
  recordConnection("gateway_error", {code: errorCode(error)});
  console.error("Connexion Discord en échec", error.code || error.name);
});

async function connect() {
  let retryDelay = 5_000;
  for (;;) {
    try {
      const token = read(tokenFile, {}).token;
      if (token) {
        await client.login(token);
        return;
      }
    } catch (error) {
      recordConnection("login_error", {code: errorCode(error)});
      console.error("Connexion Discord en échec", errorCode(error));
      try {
        await client.destroy();
      } catch (cleanupError) {
        recordConnection("gateway_error", {code: errorCode(cleanupError)});
        console.error("Nettoyage de la connexion Discord en échec", errorCode(cleanupError));
        process.exit(1);
      }
    }
    await delay(retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60_000);
  }
}
void connect();

