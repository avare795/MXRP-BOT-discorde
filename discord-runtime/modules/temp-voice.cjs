const {join} = require("node:path");
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Events, MessageFlags, ModalBuilder,
  OverwriteType, PermissionFlagsBits: P, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} = require("discord.js");

const idPattern = /^\d{16,22}$/;
const problem = message => Object.assign(new Error(message), {publicMessage: message});
const required = [P.ViewChannel, P.Connect, P.SendMessages, P.ManageChannels, P.ManageRoles, P.MoveMembers];
const quiet = {allowedMentions: {parse: []}};
const scope = "temp-voice:";
const defaultConfig = {enabled: false, lobby: ""};
const memberActions = {
  allow: {label: "Accès autorisé", emoji: "✅", list: "allowed", prompt: "Choisir un membre à autoriser ou retirer"},
  kick: {label: "Expulser", emoji: "👢", prompt: "Choisir un membre à sortir du vocal"},
  ban: {label: "Bannir / débannir", emoji: "⛔", list: "banned", prompt: "Choisir un membre à bannir ou débannir"},
  mute: {label: "Couper / rétablir le micro", emoji: "🔇", list: "muted", prompt: "Choisir un membre à rendre muet ou rétablir"},
};
const protectedPermissions = [P.Administrator, P.ManageGuild, P.ManageChannels, P.MoveMembers, P.MuteMembers];

function overwritesFor(guild, room) {
  const restricted = (room.locked ? P.Connect : 0n) | (room.hidden ? P.ViewChannel | P.Connect : 0n);
  const entries = new Map(room.base.map(entry => [entry.id, {
    ...entry, allow: BigInt(entry.allow) & ~restricted, deny: BigInt(entry.deny),
  }]));
  function memberEntry(id) {
    if (!entries.has(id)) entries.set(id, {id, type: OverwriteType.Member, allow: 0n, deny: 0n});
    return entries.get(id);
  }
  if (restricted) {
    const everyone = entries.get(guild.id) || {id: guild.id, type: OverwriteType.Role, allow: 0n, deny: 0n};
    everyone.deny |= restricted;
    entries.set(guild.id, everyone);
    for (const id of [room.owner, guild.client.user.id, ...(room.allowed || [])]) {
      const member = memberEntry(id);
      member.allow |= restricted;
      member.deny &= ~restricted;
    }
  }
  for (const id of room.banned || []) {
    const member = memberEntry(id);
    member.allow &= ~P.Connect;
    member.deny |= P.Connect;
  }
  for (const id of room.muted || []) {
    const member = memberEntry(id);
    member.allow &= ~P.Speak;
    member.deny |= P.Speak;
  }
  return [...entries.values()];
}

function registerTempVoice(client, {read, save, directory}) {
  const file = join(directory, "temp-voice.json");
  const data = read(file, {servers: {}, rooms: {}});
  const opening = new Set();
  const changing = new Set();
  const configuring = new Set();
  const posting = new Set();
  const cleanupTimers = new Map();
  const persist = () => save(file, data);
  const status = guild => ({...(data.servers[guild] || defaultConfig),
    rooms: Object.entries(data.rooms).filter(([, room]) => room.guild === guild).map(([id]) => id)});

  async function configure(guild, body) {
    if (typeof body.enabled !== "boolean") throw problem("Choisis si la création automatique doit être active.");
    if (configuring.has(guild.id)) throw problem("Les réglages de ce serveur sont déjà en cours de modification.");
    configuring.add(guild.id);
    try {
      let lobby = typeof body.lobby === "string" && idPattern.test(body.lobby) ? body.lobby : "";
      if (body.enabled) {
        const bot = await guild.members.fetchMe({force: true});
        if (body.create === true) {
          if (!bot.permissions.has(required)) throw problem("MXRP doit pouvoir gérer les salons et les permissions, déplacer les membres et écrire dans les vocaux.");
          lobby = (await guild.channels.create({name: "➕ Créer un vocal", type: ChannelType.GuildVoice,
            reason: "Salon d’entrée des vocaux temporaires MXRP"})).id;
        } else {
          const channel = lobby ? await guild.channels.fetch(lobby) : null;
          if (channel?.type !== ChannelType.GuildVoice || data.rooms[lobby]) throw problem("Choisis un salon vocal permanent.");
          if (!channel.permissionsFor(bot)?.has(required)) throw problem("MXRP doit pouvoir gérer ce vocal et ses permissions, déplacer les membres et écrire dans son chat.");
        }
      }
      const prior = data.servers[guild.id];
      const next = {lobby, enabled: body.enabled, chatReadOnly: body.chatReadOnly === true ||
        (prior?.lobby === lobby && prior.chatReadOnly === true)};
      save(file, {...data, servers: {...data.servers, [guild.id]: next}});
      data.servers[guild.id] = next;
      return status(guild.id);
    } finally {
      configuring.delete(guild.id);
    }
  }

  function controls() {
    const settings = [
      ["edit", "Nom et places", ButtonStyle.Primary, "✏️"],
      ["lock", "Verrouiller / ouvrir", ButtonStyle.Secondary, "🔒"],
      ["hide", "Masquer / afficher", ButtonStyle.Secondary, "👁️"],
    ];
    const access = Object.entries(memberActions).map(([id, action]) =>
      [id, action.label, id === "kick" || id === "ban" ? ButtonStyle.Danger : ButtonStyle.Secondary, action.emoji]);
    return [settings, access].map(actions => new ActionRowBuilder().addComponents(actions.map(([id, label, style, emoji]) =>
      new ButtonBuilder().setCustomId(scope + id).setLabel(label).setStyle(style).setEmoji(emoji))));
  }

  async function postControls(channel) {
    const room = data.rooms[channel.id];
    if (!room || room.panelVersion === 3 || posting.has(channel.id)) return;
    posting.add(channel.id);
    try {
      let message = room.panelMessage ? await channel.messages.fetch(room.panelMessage).catch(error => {
        if (error.code !== 10008) throw error;
        return null;
      }) : null;
      if (!message && room.panelVersion === 2) {
        const recent = await channel.messages.fetch({limit: 50});
        message = recent.find(item => item.author.id === client.user.id && item.components
          .some(row => row.components.some(component => component.customId?.startsWith(scope))));
      }
      if (!message) message = await channel.send({
        content: `## 🎙️ Vocal de <@${room.owner}>\n**Première ligne** : nom, nombre de places et accès au salon.\n**Deuxième ligne** : autoriser, expulser, bannir ou couper le micro d’un membre. Ces sanctions s’appliquent uniquement ici.\n-# Le salon disparaît quand il est vide. Si le propriétaire part, un membre présent reprend les réglages.`,
        components: controls(), ...quiet,
      });
      if (!data.rooms[channel.id]) return;
      data.rooms[channel.id].panelMessage = message.id;
      persist();
      if (!message.pinned) await message.pin("Panneau du vocal temporaire MXRP");
      if (data.rooms[channel.id]) {
        data.rooms[channel.id].panelVersion = 3;
        persist();
      }
    } finally {
      posting.delete(channel.id);
    }
  }

  function scheduleCleanup(channel) {
    if (cleanupTimers.has(channel.id)) return;
    cleanupTimers.set(channel.id, setTimeout(async () => {
      cleanupTimers.delete(channel.id);
      if (!data.rooms[channel.id] || channel.members.size || changing.has(channel.id)) return;
      try {
        await channel.delete("Salon vocal temporaire vide");
        delete data.rooms[channel.id];
        persist();
      } catch (error) {
        if (error.code === 10003) {
          delete data.rooms[channel.id];
          persist();
        } else console.warn("Nettoyage vocal MXRP", error.code || error.name);
      }
    }, 4000));
  }

  async function transfer(channel, room) {
    const next = channel.members.find(member => !member.user.bot);
    if (!next || changing.has(channel.id) || channel.members.has(room.owner)) return;
    changing.add(channel.id);
    try {
      const updated = {...room, owner: next.id, banned: (room.banned || []).filter(id => id !== next.id),
        muted: (room.muted || []).filter(id => id !== next.id)};
      if (room.locked || room.hidden || room.muted?.includes(next.id) || room.banned?.includes(next.id)) {
        await channel.permissionOverwrites.set(overwritesFor(channel.guild, updated), "Changement du propriétaire du vocal temporaire");
      }
      data.rooms[channel.id] = updated;
      persist();
    } finally {
      changing.delete(channel.id);
    }
  }

  async function enterLobby(state) {
    const {guild, member, channel: lobby} = state;
    const key = `${guild.id}:${member.id}`;
    if (opening.has(key)) return;
    opening.add(key);
    let created;
    try {
      const current = Object.entries(data.rooms).find(([, room]) => room.guild === guild.id && room.owner === member.id);
      const existing = current && await guild.channels.fetch(current[0]).catch(error => {
        if (error.code !== 10003) throw error;
        return null;
      });
      if (member.voice.channelId !== lobby.id) return;
      if (existing) {
        await member.voice.setChannel(existing, "Retour dans le vocal temporaire");
        return;
      }
      const lobbyChat = P.SendMessages | P.SendMessagesInThreads | P.CreatePublicThreads | P.CreatePrivateThreads |
        P.SendVoiceMessages | P.SendPolls;
      const base = lobby.permissionOverwrites.cache.map(entry => {
        const deny = data.servers[guild.id]?.chatReadOnly && entry.id === guild.id ? entry.deny.bitfield & ~lobbyChat : entry.deny.bitfield;
        return {id: entry.id, type: entry.type, allow: entry.allow.bitfield.toString(), deny: deny.toString()};
      });
      const room = {guild: guild.id, owner: member.id, lobby: lobby.id, base, locked: false, hidden: false};
      created = await guild.channels.create({name: `Vocal de ${member.displayName}`.slice(0, 100), type: ChannelType.GuildVoice,
        parent: lobby.parentId, permissionOverwrites: overwritesFor(guild, room), reason: "Vocal temporaire MXRP"});
      data.rooms[created.id] = room;
      persist();
      if (member.voice.channelId === lobby.id) {
        await member.voice.setChannel(created, "Ouverture du vocal temporaire");
        await postControls(created);
      }
    } catch (error) {
      console.warn("Création vocal MXRP", error.code || error.name);
    } finally {
      if (created) scheduleCleanup(created);
      opening.delete(key);
    }
  }

  client.on(Events.VoiceStateUpdate, (before, state) => {
    if (before.channelId === state.channelId) return;
    const room = data.rooms[before.channelId];
    if (room && before.channel) {
      if (!before.channel.members.size) scheduleCleanup(before.channel);
      else if (state.member?.id === room.owner) {
        void transfer(before.channel, room).catch(error => console.warn("Transfert vocal MXRP", error.code || error.name));
      }
    }
    const config = data.servers[state.guild.id];
    if (config?.enabled && state.channelId === config.lobby && state.member && !state.member.user.bot && state.channel) void enterLobby(state);
  });

  async function manageMember(interaction, channel, room, action) {
    const spec = memberActions[action];
    const id = interaction.values[0];
    await interaction.deferReply({flags: MessageFlags.Ephemeral});
    const finish = content => interaction.editReply({content, ...quiet});
    if (!id || id === room.owner) return await finish("Choisis un autre membre du serveur.");
    const previous = room[spec.list] || [];
    const remove = previous.includes(id);
    if (!remove) {
      const member = await channel.guild.members.fetch({user: id, force: true});
      if (member.user.bot || member.id === channel.guild.ownerId || (action !== "allow" && member.permissions.any(protectedPermissions))) {
        return await finish("Ce membre est protégé contre cette action.");
      }
      if (action === "allow") {
        if (room.banned?.includes(id)) return await finish("Débannis d’abord ce membre pour lui donner accès.");
        const lobbyId = room.lobby || data.servers[room.guild]?.lobby;
        const lobby = lobbyId ? await channel.guild.channels.fetch(lobbyId) : null;
        if (!lobby?.permissionsFor(member)?.has([P.ViewChannel, P.Connect])) {
          return await finish("Ce membre doit déjà avoir accès au salon d’entrée.");
        }
      }
      if (action === "kick" || action === "mute") {
        if (member.voice.channelId !== channel.id) return await finish("Ce membre n’est pas dans ce vocal.");
      }
      if (action === "kick") {
        await member.voice.setChannel(null, "Expulsion du vocal temporaire par son propriétaire");
        return await finish("Membre expulsé de ce vocal. Il peut revenir si l’accès est ouvert.");
      }
      if (previous.length >= 30) return await finish("Cette liste contient déjà 30 membres.");
    }
    const updated = {...room, [spec.list]: remove ? previous.filter(user => user !== id) : [...previous, id]};
    if (action === "ban" && !remove) updated.allowed = (room.allowed || []).filter(user => user !== id);
    await channel.permissionOverwrites.set(overwritesFor(channel.guild, updated), "Gestion des membres du vocal temporaire");
    data.rooms[channel.id] = updated;
    persist();
    if (action === "ban" && !remove) {
      const current = channel.members.get(id);
      if (current?.voice.channelId === channel.id) {
        try {
          await current.voice.setChannel(null, "Bannissement du vocal temporaire par son propriétaire");
        } catch (error) {
          console.warn("Déconnexion après bannissement vocal MXRP", error.code || error.name);
          return await finish("Le membre est banni de ce vocal. MXRP n’a pas pu le déconnecter immédiatement.");
        }
      }
    }
    const messages = {
      allow: ["Le membre peut entrer même si ce vocal est verrouillé ou masqué.", "Accès prioritaire retiré."],
      ban: ["Membre banni de ce vocal.", "Bannissement de ce vocal levé."],
      mute: ["Micro coupé dans ce vocal.", "Micro rétabli dans ce vocal."],
    };
    await finish(messages[action][Number(remove)]);
  }

  client.on(Events.InteractionCreate, async interaction => {
    if ((!interaction.isButton() && !interaction.isModalSubmit() && !interaction.isUserSelectMenu()) || !interaction.customId.startsWith(scope)) return;
    const channel = interaction.channel;
    const room = data.rooms[channel?.id];
    const reply = content => interaction.reply({content, flags: MessageFlags.Ephemeral, ...quiet});
    if (!room || interaction.guildId !== room.guild || interaction.user.id !== room.owner || !channel.members.has(interaction.user.id)) {
      return await reply("Ces commandes sont réservées au propriétaire présent dans le vocal.").catch(() => {});
    }
    const action = interaction.customId.slice(scope.length);
    try {
      if (interaction.isButton() && Object.hasOwn(memberActions, action)) {
        const spec = memberActions[action];
        const entries = (room[spec.list] || []).map(id => `<@${id}>`);
        const menu = new UserSelectMenuBuilder().setCustomId(scope + action).setPlaceholder(spec.prompt);
        return await interaction.reply({
          content: entries.length ? `${spec.prompt}. Membres dans la liste : ${entries.join(", ")}` : spec.prompt,
          components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral, ...quiet,
        });
      }
      if (interaction.isButton() && action === "edit") {
        const field = (id, label, value, length) => new ActionRowBuilder().addComponents(new TextInputBuilder()
          .setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setValue(value).setRequired(true).setMaxLength(length));
        return await interaction.showModal(new ModalBuilder().setCustomId(scope + "save").setTitle("Réglages du vocal")
          .addComponents(field("name", "Nom du salon", channel.name, 100), field("limit", "Nombre de places (0 = illimité)", String(channel.userLimit), 2)));
      }
      if (changing.has(channel.id)) return await reply("Une modification est en cours. Réessaie dans un instant.");
      changing.add(channel.id);
      try {
        if (interaction.isUserSelectMenu() && Object.hasOwn(memberActions, action)) {
          await manageMember(interaction, channel, room, action);
        } else if (interaction.isModalSubmit() && action === "save") {
          const name = interaction.fields.getTextInputValue("name").trim();
          const limit = interaction.fields.getTextInputValue("limit").trim();
          if (!name || !/^\d{1,2}$/.test(limit)) return await reply("Indique un nom et un nombre de places de 0 à 99.");
          await interaction.deferReply({flags: MessageFlags.Ephemeral});
          await channel.edit({name, userLimit: Number(limit)}, "Réglages du propriétaire du vocal temporaire");
          await interaction.editReply("Réglages du vocal enregistrés.");
        } else if (interaction.isButton() && ["lock", "hide"].includes(action)) {
          await interaction.deferReply({flags: MessageFlags.Ephemeral});
          const property = action === "lock" ? "locked" : "hidden";
          const updated = {...room, [property]: !room[property]};
          await channel.permissionOverwrites.set(overwritesFor(channel.guild, updated), "Accès choisi par le propriétaire du vocal temporaire");
          data.rooms[channel.id] = updated;
          persist();
          await interaction.editReply(action === "hide"
            ? updated.hidden ? "Salon masqué." : "Salon de nouveau visible selon les permissions d’origine."
            : updated.locked ? "Entrée verrouillée." : updated.hidden ? "Le salon est toujours masqué." : "Entrée ouverte selon les permissions d’origine.");
        }
      } finally {
        changing.delete(channel.id);
      }
    } catch (error) {
      console.warn("Réglage vocal MXRP", error.code || error.name);
      if (interaction.deferred) await interaction.editReply("MXRP n’a pas pu modifier le salon.").catch(() => {});
      else if (!interaction.replied) await reply("MXRP n’a pas pu modifier le salon.").catch(() => {});
    }
  });

  async function sweep() {
    for (const [id, room] of Object.entries(data.rooms)) {
      const guild = client.guilds.cache.get(room.guild);
      if (!guild?.available) continue;
      try {
        const channel = await guild.channels.fetch(id);
        if (!channel) continue;
        if (!channel.members.size) scheduleCleanup(channel);
        else {
          await transfer(channel, room);
          await postControls(channel);
        }
      } catch (error) {
        if (error.code === 10003) {
          delete data.rooms[id];
          persist();
        } else console.warn("Vérification vocal MXRP", error.code || error.name);
      }
    }
  }

  function start() {
    setTimeout(sweep, 15_000).unref();
    setInterval(sweep, 90_000).unref();
  }
  return {status, configure, start};
}

module.exports = {registerTempVoice};
