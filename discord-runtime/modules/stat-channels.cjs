const {join} = require("node:path");
const {ChannelType, OverwriteType, PermissionFlagsBits: P} = require("discord.js");

const kinds = {
  members: {title: "Membres"},
  humans: {title: "Membres (sans bots)", needsMembers: true},
  bots: {title: "Bots", needsMembers: true},
  roles: {title: "Rôles"},
  channels: {title: "Salons"},
  roleMembers: {title: "Membres ayant un rôle", target: "role"},
  categoryChannels: {title: "Salons d’une catégorie", target: "category"},
};
const idPattern = /^\d{16,22}$/;
const interval = 10 * 60 * 1000;
const problem = message => Object.assign(new Error(message), {publicMessage: message});
const validId = value => typeof value === "string" && idPattern.test(value);
const channelName = (prefix, number, separator = " · ") => `${prefix}${separator}${String(number).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f")}`;
const counterSuffix = /([ \u00a0\u202f]*·[ \u00a0\u202f]*)\d+(?:[ \u00a0\u202f]\d{3})*$/;
function counterNameParts(name) {
  const suffix = counterSuffix.exec(name);
  return suffix && suffix.index > 0
    ? {prefix: name.slice(0, suffix.index), separator: suffix[1]}
    : {prefix: name, separator: " · "};
}
const channelCount = channels => [...channels.values()].filter(channel => channel && channel.type !== ChannelType.GuildCategory && !channel.isThread()).length;

async function snapshot(guild, counters, membersEnabled) {
  const types = new Set(counters.map(counter => counter.kind));
  const [roles, channels, initialMembers, roleCounts, total] = await Promise.all([
    types.has("roles") || types.has("roleMembers") ? guild.roles.fetch() : null,
    guild.channels.fetch(),
    counters.some(counter => kinds[counter.kind]?.needsMembers) ? guild.members.fetch({time: 15_000}).catch(() => null) : null,
    types.has("roleMembers") ? guild.client.rest.get(`/guilds/${guild.id}/roles/member-counts`).catch(() => null) : null,
    types.has("members") && !membersEnabled
      ? guild.client.rest.get(`/guilds/${guild.id}`, {query: new URLSearchParams({with_counts: "true"})}).catch(() => null)
      : null,
  ]);
  const members = initialMembers ?? (types.has("roleMembers") && !roleCounts && membersEnabled
    ? await guild.members.fetch({time: 15_000}).catch(() => null) : null);
  return {roles, channels, members, roleCounts, total};
}

function count(guild, {kind, target}, {roles, channels, members, roleCounts, total}) {
  switch (kind) {
    case "members": return total?.approximate_member_count ?? guild.memberCount;
    case "humans": return members?.filter(member => !member.user.bot).size;
    case "bots": return members?.filter(member => member.user.bot).size;
    case "roles": return roles?.filter(role => role.id !== guild.id).size;
    case "channels": return channelCount(channels);
    case "roleMembers":
      if (!roles?.has(target)) return undefined;
      return roleCounts ? roleCounts[target] ?? 0 : members?.filter(member => member.roles.cache.has(target)).size;
    case "categoryChannels":
      if (channels.get(target)?.type !== ChannelType.GuildCategory) return undefined;
      return channels.filter(channel => channel?.parentId === target && !channel.isThread()).size;
    default: return undefined;
  }
}

function registerStatChannels(client, {read, save, directory, membersEnabled}) {
  const file = join(directory, "stat-channels.json");
  const guilds = read(file, {});
  const active = new Set();
  const details = new Map();
  let pendingTick = Promise.resolve();
  const keyFor = (guild, channel) => `${guild}:${channel}`;
  const status = id => ({membersEnabled, kinds, entries: (guilds[id] || []).map(entry => ({
    ...entry, ...details.get(keyFor(id, entry.channel)),
  }))});

  function persist(id, entries) {
    save(file, {...guilds, [id]: entries});
    guilds[id] = entries;
  }

  async function configure(guild, body) {
    if (body.action === "refresh") {
      if (active.has(guild.id)) throw problem("Un compteur est en cours de modification. Réessayez dans un instant.");
      await tick(guild);
      return status(guild.id);
    }
    if (active.has(guild.id)) throw problem("Un compteur est déjà en cours de modification. Réessayez dans un instant.");
    active.add(guild.id);
    try {
      const entries = guilds[guild.id] || [];
      if (body.action === "repair-team") {
        const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
        const category = [...channels.values()].filter(c => c?.type === ChannelType.GuildCategory && c.name === "📊 STATISTIQUES");
        if (category.length !== 1) throw problem("Il faut une seule catégorie 📊 STATISTIQUES du modèle Team.");
        const pilot = [...roles.values()].filter(r => r.name === "Pilote" && !r.managed);
        if (pilot.length !== 1) throw problem("Il faut un seul rôle Pilote pour relier ces deux compteurs.");
        const repaired = [];
        for (const [prefix, kind, target] of [["👥 Membres", "members", ""], ["🏁 Pilotes", "roleMembers", pilot[0].id]]) {
          const matches = [...channels.values()].filter(c => c?.type === ChannelType.GuildVoice && c.parentId === category[0].id &&
            (c.name === prefix || c.name.startsWith(prefix + " · ")));
          if (matches.length !== 1) throw problem("Il faut un seul salon vocal nommé " + prefix + " dans Statistiques.");
          repaired.push({channel: matches[0].id, prefix, kind, target});
        }
        persist(guild.id, [...entries.filter(entry => !repaired.some(item => item.channel === entry.channel)), ...repaired]);
        await tick(guild);
        return status(guild.id);
      }
      if (body.action === "remove") {
        if (!entries.some(entry => entry.channel === body.channel)) throw problem("Ce compteur est introuvable.");
        persist(guild.id, entries.filter(entry => entry.channel !== body.channel));
        details.delete(keyFor(guild.id, body.channel));
        return status(guild.id);
      }
      const spec = Object.hasOwn(kinds, body.kind) ? kinds[body.kind] : null;
      if (!spec || (spec.needsMembers && !membersEnabled)) throw problem("Ce type de compteur n’est pas disponible.");
      const prefix = typeof body.prefix === "string" ? body.prefix.trim() : "";
      if (!prefix || prefix.length > 65) throw problem("Indiquez un nom de 1 à 65 caractères.");
      const target = spec.target ? body.target : "";
      if (spec.target && !validId(target)) throw problem("Choisissez un rôle ou une catégorie à compter.");
      const editing = body.action === "edit";
      const mode = editing ? "existing" : body.mode;
      if (!["new", "existing"].includes(mode)) throw problem("Choisissez comment ajouter le salon vocal.");
      const existing = mode === "existing" && entries.find(entry => entry.channel === body.channel);
      if (editing && !existing) throw problem("Ce compteur est introuvable.");
      if (!editing && existing && existing.kind === body.kind && existing.target === target && existing.prefix === prefix) {
        await tick(guild);
        return status(guild.id);
      }
      if (mode === "existing" && (!validId(body.channel) || (existing && !editing))) {
        throw problem("Choisissez un salon vocal qui n’est pas encore utilisé comme compteur.");
      }
      const entry = {kind: body.kind, target, prefix};
      const data = await snapshot(guild, [entry], membersEnabled);
      let value = count(guild, entry, data);
      if (!Number.isInteger(value) && mode === "new") throw problem("Impossible de compter cette statistique. Vérifiez le rôle, la catégorie ou l’accès aux membres.");
      const bot = await guild.members.fetchMe({force: true});
      let channel;
      if (mode === "new") {
        if (!bot.permissions.has(P.ManageChannels)) throw problem("MXRP doit avoir la permission Gérer les salons.");
        if (!bot.permissions.has([P.ViewChannel, P.Connect]))
          throw problem("Autorisez le bot à voir les salons et à se connecter aux vocaux avant de créer un compteur.");
        if (entry.kind === "channels") value++;
        channel = await guild.channels.create({name: channelName(prefix, value), type: ChannelType.GuildVoice,
          permissionOverwrites: [
            {id: guild.id, type: OverwriteType.Role, deny: [P.Connect]},
            {id: bot.id, type: OverwriteType.Member, allow: [P.Connect]},
          ], reason: "Création d’un compteur MXRP"});
      } else {
        channel = data.channels.get(body.channel);
        if (channel?.type !== ChannelType.GuildVoice) throw problem("Choisissez un salon vocal.");
        if (!channel.permissionsFor(bot)?.has([P.ViewChannel, P.Connect, P.ManageChannels]))
          throw problem("Dans les permissions de ce vocal, autorisez le bot à voir le salon, à s’y connecter et à le gérer.");
        if (spec.target === "role" && !data.roles?.has(target)) throw problem("Ce rôle est introuvable.");
        if (spec.target === "category" && data.channels.get(target)?.type !== ChannelType.GuildCategory)
          throw problem("Cette catégorie est introuvable.");
        entry.channel = channel.id;
        const livePrefix = counterNameParts(channel.name).prefix;
        if (editing && prefix !== livePrefix) entry.pendingPrefix = prefix;
        persist(guild.id, existing ? entries.map(item => item === existing ? entry : item) : [...entries, entry]);
        await tick(guild);
        return status(guild.id);
      }
      entry.channel = channel.id;
      persist(guild.id, [...entries, entry]);
      details.set(keyFor(guild.id, channel.id), {value, updated: Date.now(), health: ""});
      return status(guild.id);
    } finally {
      active.delete(guild.id);
    }
  }

  function tick(selectedGuild) {
    const next = pendingTick.then(() => updateCounters(selectedGuild));
    pendingTick = next.catch(error => console.warn("Statistiques MXRP", error.code || error.name));
    return next;
  }

  async function updateCounters(selectedGuild) {
    for (const [id, entries] of Object.entries(guilds)) {
      if (selectedGuild && id !== selectedGuild.id) continue;
      const guild = selectedGuild || client.guilds.cache.get(id);
      if (!guild?.available || (!selectedGuild && active.has(id)) || !entries.length) continue;
      try {
        const data = await snapshot(guild, entries, membersEnabled);
        for (const entry of entries) {
          if ((!selectedGuild && active.has(id)) || !guilds[id]?.includes(entry)) continue;
          const key = keyFor(id, entry.channel);
          const current = details.get(key);
          const channel = data.channels.get(entry.channel);
          const value = count(guild, entry, data);
          if (!channel || !Number.isInteger(value)) {
            details.set(key, {...current, health: channel ? "Statistique temporairement indisponible." : "Salon vocal introuvable."});
            continue;
          }
          const parts = counterNameParts(channel.name);
          const prefix = entry.pendingPrefix || parts.prefix;
          const name = channelName(prefix, value, parts.separator);
          const clearPendingPrefix = () => {
            if (entry.pendingPrefix && guilds[id]?.includes(entry)) {
              const {pendingPrefix, ...saved} = entry;
              persist(id, guilds[id].map(item => item === entry ? saved : item));
            }
          };
          if (channel.name === name) {
            clearPendingPrefix();
            details.set(key, {...current, prefix, value, health: "", renameError: ""});
            continue;
          }
          if (Date.now() - (current?.updated || 0) < interval) {
            const remaining = Math.ceil((interval - (Date.now() - current.updated)) / 60_000);
            const retry = `Nouvel essai automatique dans environ ${remaining} min.`;
            details.set(key, {...current, prefix, value, health: [current.renameError, retry].filter(Boolean).join(" ")});
            continue;
          }
          try {
            await guild.client.rest.patch(`/channels/${channel.id}`, {
              body: {name}, reason: "Actualisation des statistiques MXRP",
            });
            clearPendingPrefix();
            details.set(key, {prefix, value, updated: Date.now(), health: ""});
          } catch (error) {
            const code = error.code || error.status;
            const renameError = [50001, 50013, 403].includes(Number(code))
              ? "Discord refuse le renommage. Vérifie que le bot peut voir et gérer ce vocal."
              : `Impossible de renommer le salon${code ? ` (Discord ${code})` : ""}.`;
            details.set(key, {...current, prefix, value, updated: Date.now(), health: renameError, renameError});
            console.warn("Actualisation des statistiques MXRP", id, entry.channel, error.code || error.name);
          }
        }
      } catch (error) {
        for (const entry of entries) {
          const key = keyFor(id, entry.channel);
          details.set(key, {...details.get(key), health: "Lecture des statistiques indisponible sur Discord."});
        }
        console.warn("Statistiques Discord indisponibles", id, error.code || error.name);
      }
    }
  }

  function start() {
    let automaticUpdate = false;
    const refresh = () => {
      if (automaticUpdate) return;
      automaticUpdate = true;
      const update = tick();
      const done = () => { automaticUpdate = false; };
      void update.then(done, done);
    };
    refresh();
    setInterval(refresh, 60_000).unref();
  }

  return {status, configure, start};
}

module.exports = {registerStatChannels};
