const {join} = require("node:path");
const {Events, InteractionContextType, MessageFlags, PermissionFlagsBits: P, SlashCommandBuilder} = require("discord.js");

const memberOption = option => option.setName("membre").setDescription("Membre à modérer").setRequired(true);
const command = new SlashCommandBuilder()
  .setName("mod").setDescription("Modération du serveur")
  .setContexts(InteractionContextType.Guild).setDefaultMemberPermissions(null)
  .addSubcommand(sub => sub.setName("mute-vocal").setDescription("Couper le micro d’un membre pour une durée limitée")
    .addUserOption(memberOption)
    .addNumberOption(option => option.setName("heures").setDescription("Durée en heures, par exemple 0.5 pour une demi-heure")
      .setRequired(true).setMinValue(1 / 60).setMaxValue(24))
    .addStringOption(option => option.setName("raison").setDescription("Raison pour le journal Discord").setMaxLength(300)))
  .addSubcommand(sub => sub.setName("demute-vocal").setDescription("Lever un mute vocal temporaire appliqué par MXRP")
    .addUserOption(memberOption));

const problem = message => Object.assign(new Error(message), {publicMessage: message});
const keyFor = (guild, member) => `${guild}:${member}`;
const quiet = {allowedMentions: {parse: []}};

function registerVoiceModeration(client, {read, save, directory, canUse}) {
  const file = join(directory, "voice-moderation.json");
  let records = read(file, {});
  const processing = new Set();
  const retryAfter = new Map();
  let sweepTimer;
  let sweeping = false;

  function put(key, record) {
    const next = {...records};
    if (record) next[key] = record;
    else delete next[key];
    save(file, next);
    records = next;
    scheduleSweep();
  }

  async function release(guild, user, record) {
    const key = keyFor(guild.id, user);
    if (records[key] !== record) return false;
    const voice = guild.voiceStates.cache.get(user);
    if (!voice?.channelId) return false;
    if (voice.serverMute) await voice.setMute(false, "Fin du mute vocal temporaire MXRP");
    put(key, null);
    retryAfter.delete(key);
    return true;
  }

  async function expire(guild, user) {
    const key = keyFor(guild.id, user);
    const record = records[key];
    if (!record || record.until > Date.now() || processing.has(key) || (retryAfter.get(key) || 0) > Date.now()) return;
    processing.add(key);
    try {
      await release(guild, user, record);
    } catch (error) {
      if (error.code !== 40032) {
        retryAfter.set(key, Date.now() + 60_000);
        console.warn("Levée du mute vocal MXRP en attente", guild.id, error.code || error.name);
      }
    } finally {
      processing.delete(key);
    }
  }

  async function authorize(interaction, id) {
    const guild = interaction.guild;
    if (!guild || id === interaction.user.id || id === guild.ownerId || id === client.user.id) {
      throw problem("Choisis un autre membre que tu peux modérer.");
    }
    const [actor, target, bot] = await Promise.all([
      guild.members.fetch({user: interaction.user.id, force: true}),
      guild.members.fetch({user: id, force: true}),
      guild.members.fetchMe({force: true}),
    ]);
    const voice = target.voice.channel;
    if (!canUse(interaction, actor) ||
        (voice && !voice.permissionsFor(actor)?.has(P.ViewChannel))) {
      throw problem("Tu n’as pas accès à cette commande dans ce vocal.");
    }
    if (!(voice ? voice.permissionsFor(bot) : bot.permissions)?.has(P.MuteMembers)) {
      throw problem("MXRP doit avoir la permission Rendre les membres muets.");
    }
    if ((actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0)
        || bot.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
      throw problem("Ton rôle et celui de MXRP doivent être au-dessus du rôle le plus élevé du membre.");
    }
    return target;
  }

  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand() || interaction.commandName !== "mod") return;
    const id = interaction.options.getUser("membre", true).id;
    const key = keyFor(interaction.guildId, id);
    const finish = content => interaction.editReply({content, ...quiet});
    try {
      await interaction.deferReply({flags: MessageFlags.Ephemeral});
      if (processing.has(key)) return await finish("Une action est déjà en cours pour ce membre.");
      processing.add(key);
      try {
        const target = await authorize(interaction, id);
        const voice = target.voice;
        const previous = records[key];
        if (interaction.options.getSubcommand() === "demute-vocal") {
          if (!previous) return await finish("MXRP ne gère aucun mute temporaire pour ce membre.");
          if (!await release(interaction.guild, id, previous)) {
            put(key, {...previous, until: Date.now()});
            return await finish("Le membre est déconnecté. MXRP vérifiera et lèvera son mute à sa prochaine connexion.");
          }
          return await finish("Mute vocal levé.");
        }
        if (!voice.channelId) throw problem("Le membre doit être connecté à un salon vocal.");
        if (voice.serverMute && !previous) throw problem("Le micro est déjà coupé par une autre action de modération.");
        const hours = interaction.options.getNumber("heures", true);
        const duration = Math.round(hours * 3_600_000);
        const label = String(Number(hours.toFixed(6))).replace(".", ",") + " h";
        const reason = interaction.options.getString("raison")?.trim();
        const record = {until: Date.now() + duration};
        put(key, record);
        try {
          if (!voice.serverMute) await voice.setMute(true, `Mute vocal MXRP (${label}) par ${interaction.user.id}${reason ? " · " + reason : ""}`);
        } catch (error) {
          put(key, previous);
          throw error;
        }
        await finish(`Micro de <@${id}> coupé pour **${label}**. Fin <t:${Math.ceil(record.until / 1000)}:R>.`);
      } finally {
        processing.delete(key);
      }
    } catch (error) {
      if (!error.publicMessage) console.warn("Mute vocal MXRP", interaction.guildId, error.code || error.name);
      if (interaction.deferred) await finish(error.publicMessage || "Discord a refusé l’action. Vérifie le vocal et les permissions.").catch(() => {});
    }
  });

  client.on(Events.VoiceStateUpdate, (before, after) => {
    const key = keyFor(after.guild.id, after.id);
    if (!records[key] || processing.has(key)) return;
    if (before.serverMute && after.channelId && after.serverMute === false) {
      try {
        put(key, null);
        retryAfter.delete(key);
      } catch (error) {
        console.warn("Sauvegarde mute vocal MXRP", error.code || error.name);
      }
      return;
    }
    if (after.channelId) void expire(after.guild, after.id);
  });

  function scheduleSweep(delay = 10000) {
    if (!Object.keys(records).length) {
      clearTimeout(sweepTimer);
      sweepTimer = undefined;
    } else if (!sweepTimer && !sweeping) {
      sweepTimer = setTimeout(async () => {
        sweepTimer = undefined;
        sweeping = true;
        try {
          for (const key of Object.keys(records)) {
            const [guildId, user] = key.split(":");
            const guild = client.guilds.cache.get(guildId);
            if (guild?.available) await expire(guild, user);
          }
        } finally {
          sweeping = false;
          scheduleSweep();
        }
      }, delay).unref();
    }
  }
  function start() { scheduleSweep(0); }
  return {command: command.toJSON(), start};
}

module.exports = {registerVoiceModeration};
