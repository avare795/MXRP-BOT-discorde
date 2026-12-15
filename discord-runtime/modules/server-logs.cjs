const {join} = require("node:path");
const {Events, PermissionFlagsBits: P} = require("discord.js");

const modules = [
  ["members", "Arrivées et départs", "Membres"],
  ["nicknames", "Changements de pseudo", "Membres"],
  ["memberRoles", "Rôles des membres", "Membres"],
  ["boosts", "Boosts du serveur", "Membres"],
  ["moderation", "Modération", "Activité"],
  ["automod", "Automodération et anti-raid", "Activité"],
  ["slashCommands", "Commandes MXRP", "Activité"],
  ["messages", "Messages modifiés, supprimés ou épinglés", "Activité"],
  ["voice", "Déplacements en vocal", "Activité"],
  ["threads", "Fils de discussion", "Activité"],
  ["events", "Événements programmés", "Activité"],
  ["stages", "Conférences", "Activité"],
  ["channels", "Salons et catégories", "Serveur"],
  ["roles", "Création et modification des rôles", "Serveur"],
  ["emojis", "Emojis du serveur", "Serveur"],
  ["stickers", "Autocollants", "Serveur"],
  ["invites", "Invitations", "Serveur"],
  ["configuration", "Configuration MXRP", "Serveur"],
].map(([key, name, group]) => ({key, name, group}));
const moduleKeys = new Set(modules.map(item => item.key));
const named = value => String(value || "").replace(/[\r\n]/g, " ").slice(0, 100);
const tag = (type, id) => id ? `<${type}${id}>` : "Inconnu";
const channel = id => tag("#", id);
const user = id => tag("@", id);
const role = id => tag("@&", id);

function registerServerLogs(client, {read, save, directory}) {
  const file = join(directory, "server-logs.json");
  const guilds = read(file, {});
  const pending = new Map();
  const deletions = new Map();
  const deleteAudit = new Map();
  const auditWindow = 1800;
  let deletionTimer;
  function collectDeletions() {
    const cutoff = Date.now() - auditWindow;
    for (const [key, group] of deletions) {
      if (group.at > cutoff) continue;
      const audits = (deleteAudit.get(key) || []).filter(entry => Math.abs(entry.at - group.at) <= auditWindow);
      const actor = audits.length === 1 && group.items.length === 1 && audits[0].count === 1 ? audits[0].actor : "";
      for (const item of group.items) logDeletion(item, actor);
      deletions.delete(key);
      if (audits.length) deleteAudit.delete(key);
    }
    for (const [key, entries] of deleteAudit) {
      const current = entries.filter(entry => entry.at > cutoff - auditWindow);
      if (current.length) deleteAudit.set(key, current);
      else deleteAudit.delete(key);
    }
    deletionTimer = deletions.size || deleteAudit.size ? setTimeout(collectDeletions, auditWindow).unref() : undefined;
  }
  function scheduleDeletions() {
    if (!deletionTimer) deletionTimer = setTimeout(collectDeletions, auditWindow).unref();
  }

  function logDeletion(item, actor) {
    const {guild, channelId, id, author, content, attachments} = item;
    const summary = [
      `Salon : ${channel(channelId)} · Message : ${id}`,
      `Auteur : ${author ? user(author) : "Non disponible"}`,
      `Supprimé par : ${actor ? user(actor) + " (journal d’audit concordant)" : "Non identifié par Discord"}`,
    ].join("\n");
    emit(guild, "messages", "Message supprimé", summary, channelId, {content, attachments});
  }

  function status(id) {
    return {...(guilds[id] || {enabled: false, defaultChannel: "", ignored: [], destinations: {}}), modules};
  }

  function configure(id, settings) {
    guilds[id] = settings;
    save(file, guilds);
    return status(id);
  }

  function emit(guildId, kind, title, description = "", source = "", deleted = null) {
    const settings = guilds[guildId];
    const option = settings?.destinations[kind];
    if (!settings?.enabled || !option?.enabled) return;
    const destination = option.channel || settings.defaultChannel;
    if (!destination || (source && (settings.ignored.includes(source)
        || source === settings.defaultChannel || Object.values(settings.destinations).some(entry => entry.channel === source)))) return;
    const queue = pending.get(destination) || {count: 0, tail: Promise.resolve()};
    if (queue.count >= 50) return;
    const timestamp = Math.floor(Date.now() / 1000);
    queue.count += 1;
    pending.set(destination, queue);
    queue.tail = queue.tail.then(async () => {
      const current = guilds[guildId];
      const choice = current?.destinations[kind];
      if (!current?.enabled || !choice?.enabled || (choice.channel || current.defaultChannel) !== destination) return;
      const target = await client.channels.fetch(destination);
      if (target?.guildId !== guildId || !target.isSendable()) return;
      if (deleted) {
        const guild = target.guild;
        const privateDestination = guild && target.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel) === false;
        if (!privateDestination) description += "\nContenu réservé à un journal privé.";
        else {
          const quoted = deleted.content ? deleted.content.split(/\r?\n/).map(line => "> " + line).join("\n") : "Non disponible";
          description += "\n\n**Message**\n" + quoted;
          if (deleted.attachments) description += "\nPièces jointes : " + deleted.attachments;
        }
      }
      const person = /<@(\d{16,22})>/.exec(description)?.[1];
      const profile = person && (client.guilds?.cache.get(guildId)?.members.cache.get(person)?.user || client.users?.cache.get(person));
      const avatar = profile?.displayAvatarURL?.({size: 128});
      const embed = {title, description: description.slice(0, 3800) || undefined, color: 0xb9b9b9,
        timestamp: new Date(timestamp * 1000).toISOString(),
        ...(avatar ? {thumbnail: {url: avatar}} : {})};
      const allowedMentions = {parse: []};
      try {
        await target.send({embeds: [embed], allowedMentions});
      } catch (error) {
        if (error.code !== 50013 && error.status !== 403) throw error;
        await target.send({content: [`**${title}** · <t:${timestamp}:f>`, description].filter(Boolean).join("\n").slice(0, 1950),
          allowedMentions});
      }
    }).catch(error => {
      console.error(`Log ${kind} non envoyé sur ${guildId}`, error.code || error.name);
    }).finally(() => {
      if (--queue.count === 0) pending.delete(destination);
    });
  }

  client.on(Events.InteractionCreate, interaction => {
    if (!interaction.inGuild() || !interaction.isChatInputCommand()) return;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(false);
    const name = [interaction.commandName, group, sub].filter(Boolean).join(" ");
    emit(interaction.guildId, "slashCommands", "Commande MXRP utilisée",
      `${user(interaction.user.id)} · ` + "`/" + name + "`", interaction.channelId);
  });

  function entity(event, kind, title, describe, source = () => "") {
    if (!event) return;
    client.on(event, value => emit(value.guild?.id || value.guildId, kind, title, describe(value), source(value)));
  }
  function changed(event, kind, title, describe, source = () => "") {
    if (!event) return;
    client.on(event, (before, after) => emit(after.guild?.id || after.guildId, kind, title, describe(before, after), source(after)));
  }
  const identifyChannel = item => `${named(item.name)} · ${channel(item.id)}`;
  const identifyRole = item => `${named(item.name)} · ${role(item.id)}`;
  const nameChange = (before, after) => `${named(before.name)} → ${named(after.name)}`;

  entity(Events.GuildMemberAdd, "members", "Membre arrivé", member => user(member.id));
  entity(Events.GuildMemberRemove, "members", "Membre parti", member => user(member.id));
  client.on(Events.GuildMemberUpdate, (before, after) => {
    if (before.partial) return;
    if (before.nickname !== after.nickname) {
      emit(after.guild.id, "nicknames", "Pseudo modifié",
        `${user(after.id)} · ${named(before.nickname) || "Aucun pseudo"} → ${named(after.nickname) || "Aucun pseudo"}`);
    }
    if (Boolean(before.premiumSince) !== Boolean(after.premiumSince)) {
      emit(after.guild.id, "boosts", after.premiumSince ? "Boost ajouté" : "Boost retiré", user(after.id));
    }
  });
  for (const [created, updated, deleted, kind, singular, describe] of [
    [Events.ChannelCreate, Events.ChannelUpdate, Events.ChannelDelete, "channels", "Salon", identifyChannel],
    [Events.ThreadCreate, Events.ThreadUpdate, Events.ThreadDelete, "threads", "Fil", identifyChannel],
    [Events.GuildRoleCreate, Events.GuildRoleUpdate, Events.GuildRoleDelete, "roles", "Rôle", identifyRole],
    [Events.GuildEmojiCreate, Events.GuildEmojiUpdate, Events.GuildEmojiDelete, "emojis", "Emoji", item => named(item.name)],
    [Events.GuildStickerCreate, Events.GuildStickerUpdate, Events.GuildStickerDelete, "stickers", "Autocollant", item => named(item.name)],
    [Events.GuildScheduledEventCreate, Events.GuildScheduledEventUpdate, Events.GuildScheduledEventDelete, "events", "Événement", item => named(item.name)],
    [Events.StageInstanceCreate, Events.StageInstanceUpdate, Events.StageInstanceDelete, "stages", "Conférence", item => named(item.topic)],
  ]) {
    const source = item => ["channels", "threads"].includes(kind) ? item.id : item.channelId || "";
    if (kind === "threads") {
      client.on(created, (item, newlyCreated) => {
        if (newlyCreated) emit(item.guild.id, kind, "Fil créé", describe(item), source(item));
      });
    } else {
      entity(created, kind, `${singular} · création`, describe, source);
    }
    changed(updated, kind, `${singular} · modification`, (before, after) =>
      before?.name && before.name !== after.name ? nameChange(before, after) : describe(after), source);
    entity(deleted, kind, `${singular} · suppression`, describe, source);
  }
  entity(Events.InviteCreate, "invites", "Invitation créée", value => channel(value.channelId || value.channel?.id), value => value.channelId || value.channel?.id);
  entity(Events.InviteDelete, "invites", "Invitation supprimée", value => channel(value.channelId || value.channel?.id), value => value.channelId || value.channel?.id);
  client.on(Events.VoiceStateUpdate, (before, after) => {
    if (before.channelId === after.channelId) return;
    const id = after.guild.id;
    if (before.channelId && guilds[id]?.ignored.includes(before.channelId)) return;
    emit(id, "voice", before.channelId && after.channelId ? "Déplacement en vocal" : after.channelId ? "Connexion vocale" : "Déconnexion vocale",
      `${user(after.id)} · ${before.channelId ? channel(before.channelId) : "Hors vocal"} → ${after.channelId ? channel(after.channelId) : "Hors vocal"}`,
      after.channelId || before.channelId);
  });
  client.on(Events.MessageDelete, message => {
    if (!message.guildId || message.author?.id === client.user?.id) return;
    const settings = guilds[message.guildId];
    if (!settings?.enabled || !settings.destinations.messages?.enabled || settings.ignored.includes(message.channelId)) return;
    const item = {guild: message.guildId, channelId: message.channelId, id: message.id, author: message.author?.id,
      content: message.content?.slice(0, 1400), attachments: message.attachments?.size || 0};
    if (!item.author || deletions.size >= 100) return logDeletion(item, "");
    const key = `${item.guild}:${item.channelId}:${item.author}`;
    const group = deletions.get(key) || {at: Date.now(), items: []};
    if (group.items.length >= 25) return logDeletion(item, "");
    group.items.push(item);
    deletions.set(key, group);
    scheduleDeletions();
  });
  client.on(Events.MessageBulkDelete, (messages, target) => {
    emit(target.guildId, "messages", "Messages supprimés en lot", `${messages.size} message(s) dans ${channel(target.id)}`, target.id);
  });
  client.on(Events.MessageUpdate, (before, after) => {
    if (after.author && after.author.id === client.user?.id) return;
    if (!after.editedTimestamp || before.editedTimestamp === after.editedTimestamp) return;
    emit(after.guildId, "messages", "Message modifié", `${channel(after.channelId)} · ${after.url}`, after.channelId);
  });
  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (entry.action === 72) {
      const source = entry.extra?.channel?.id || entry.extra?.channelId;
      if (!source || !entry.targetId || !entry.executorId || !guilds[guild.id]?.destinations.messages?.enabled) return;
      const key = `${guild.id}:${source}:${entry.targetId}`;
      if (deleteAudit.size >= 100 && !deleteAudit.has(key)) return;
      const entries = deleteAudit.get(key) || [];
      if (entries.length < 25) entries.push({actor: entry.executorId, count: Number(entry.extra?.count), at: Date.now()});
      deleteAudit.set(key, entries);
      scheduleDeletions();
      return;
    }
    const name = {20: "Membre expulsé", 21: "Purge de membres", 22: "Membre banni", 23: "Bannissement levé",
      26: "Membre déplacé en vocal", 27: "Membre déconnecté du vocal", 74: "Message épinglé", 75: "Message désépinglé"}[entry.action];
    const actor = entry.executorId ? ` · Par ${user(entry.executorId)}` : "";
    if (entry.action === 25) {
      const roles = (entry.changes || []).flatMap(change => (Array.isArray(change.new) ? change.new : []).map(item =>
        `${change.key === "$remove" ? "−" : "+"} ${role(item.id)}`));
      emit(guild.id, "memberRoles", "Rôles d’un membre modifiés", `${user(entry.targetId)}${actor}\n${roles.join(" · ")}`);
    } else if (entry.action === 24 && entry.changes?.some(change => change.key === "mute" || change.key === "deaf")) {
      const flags = entry.changes.filter(change => change.key === "mute" || change.key === "deaf")
        .map(change => change.key === "mute" ? change.new ? "Micro coupé" : "Micro rétabli" : change.new ? "Son coupé" : "Son rétabli");
      emit(guild.id, "moderation", flags.join(" · "), `${user(entry.targetId)}${actor}`);
    } else if (entry.action === 24 && entry.changes?.some(change => change.key === "communication_disabled_until")) {
      emit(guild.id, "moderation", "Exclusion temporaire modifiée", `${user(entry.targetId)}${actor}`);
    } else if (entry.action === 26 || entry.action === 27) {
      const source = entry.extra?.channel?.id || entry.extra?.channelId || "";
      const count = Number(entry.extra?.count);
      const subject = entry.targetId ? user(entry.targetId)
        : Number.isSafeInteger(count) && count > 0 ? `${count} membre${count > 1 ? "s" : ""}`
          : "Identité non fournie par Discord";
      const destination = entry.action === 26 && source ? ` · Vers ${channel(source)}` : "";
      emit(guild.id, "moderation", name, `${subject}${destination}${actor}`, source);
    } else if (name) {
      const source = entry.extra?.channel?.id || entry.extra?.channelId || "";
      const isPin = entry.action === 74 || entry.action === 75;
      emit(guild.id, isPin ? "messages" : "moderation", name,
        `${isPin ? channel(source) : user(entry.targetId)}${actor}`, source);
    }
  });

  return {status, configure, emit};
}

module.exports = {registerServerLogs, moduleKeys};
