const {randomBytes} = require("node:crypto");
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, InteractionContextType, MessageFlags,
  PermissionFlagsBits: P, SlashCommandBuilder,
} = require("discord.js");

const command = new SlashCommandBuilder()
  .setName("clear").setDescription("Supprimer des messages dans le salon actuel")
  .setContexts(InteractionContextType.Guild).setDefaultMemberPermissions(null)
  .addSubcommand(sub => sub.setName("salon").setDescription("Effacer les derniers messages ou vider le salon")
    .addIntegerOption(option => option.setName("nombre").setDescription("Nombre de messages à effacer (100 par défaut)").setMinValue(1).setMaxValue(1000))
    .addBooleanOption(option => option.setName("tout").setDescription("Effacer tout l’historique du salon")))
  .addSubcommand(sub => sub.setName("membre").setDescription("Effacer les messages d’un membre dans le salon actuel")
    .addUserOption(option => option.setName("utilisateur").setDescription("Membre dont les messages seront effacés").setRequired(true))
    .addIntegerOption(option => option.setName("nombre").setDescription("Nombre de messages du membre à effacer (100 par défaut)").setMinValue(1).setMaxValue(1000))
    .addBooleanOption(option => option.setName("tout").setDescription("Effacer tous les messages de ce membre dans ce salon")))
  .addSubcommand(sub => sub.setName("plage").setDescription("Effacer les messages entre deux messages, bornes incluses")
    .addStringOption(option => option.setName("debut").setDescription("Lien ou identifiant du premier message").setRequired(true))
    .addStringOption(option => option.setName("fin").setDescription("Lien ou identifiant du dernier message").setRequired(true)));

const tag = "mxrp-clear:";
const needed = [P.ViewChannel, P.ReadMessageHistory, P.ManageMessages];
const quiet = {allowedMentions: {parse: []}};
const expiryMs = 120_000;
const ageLimit = 14 * 24 * 60 * 60 * 1000 - 60_000;
const problem = message => Object.assign(new Error(message), {publicMessage: message});

function messageId(input, guild, channel) {
  const value = input.trim();
  if (/^\d{16,20}$/.test(value) && BigInt(value) <= (1n << 64n) - 1n) return value;
  const match = value.match(/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d{16,20})(?:\?[^\s]*)?$/i);
  if (match && match[1] === guild && match[2] === channel && BigInt(match[3]) <= (1n << 64n) - 1n) return match[3];
  throw problem("Utilise un lien ou un identifiant de message du salon actuel.");
}

async function access(interaction, canUse) {
  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !channel?.messages?.fetch || typeof channel.bulkDelete !== "function") {
    throw problem("Utilise cette commande dans un salon ou un fil du serveur qui contient des messages.");
  }
  const [member, bot] = await Promise.all([
    guild.members.fetch({user: interaction.user.id, force: true}), guild.members.fetchMe({force: true}),
  ]);
  if (!canUse(interaction, member)) throw problem("Cette commande est réservée aux membres autorisés.");
  if (!channel.permissionsFor(member)?.has([P.ViewChannel, P.ReadMessageHistory])) throw problem("Tu dois pouvoir lire ce salon et son historique.");
  if (!channel.permissionsFor(bot)?.has(needed)) throw problem("MXRP doit pouvoir lire l’historique et gérer les messages de ce salon.");
  return channel;
}

function buttons(id, running = false) {
  const option = (action, label, style) => new ButtonBuilder().setCustomId(`${tag}${action}:${id}`).setLabel(label).setStyle(style);
  return [new ActionRowBuilder().addComponents(running
    ? [option("stop", "Arrêter le nettoyage", ButtonStyle.Secondary)]
    : [option("confirm", "Supprimer", ButtonStyle.Danger), option("cancel", "Annuler", ButtonStyle.Secondary)])];
}

async function clean(channel, job, progress, result) {
  let before;
  const ceiling = (BigInt(job.upper) + 1n).toString();
  before = ceiling;
  while (!job.cancelled && result.removed + result.missing < job.limit) {
    const remaining = job.limit - result.removed - result.missing;
    const pageSize = job.author ? 100 : Math.min(100, remaining);
    const page = await channel.messages.fetch({before, limit: pageSize, cache: false});
    if (!page.size) break;
    if (job.cancelled) break;
    const messages = [...page.values()];
    const oldest = messages.reduce((min, message) => BigInt(message.id) < BigInt(min.id) ? message : min);
    const selected = messages.filter(message => BigInt(message.id) >= job.lower && BigInt(message.id) <= BigInt(job.upper)
      && (!job.author || message.author?.id === job.author))
      .sort((a, b) => a.id === b.id ? 0 : BigInt(a.id) > BigInt(b.id) ? -1 : 1)
      .slice(0, remaining);
    const recent = selected.filter(message => Date.now() - message.createdTimestamp < ageLimit);
    if (recent.length > 1) {
      const deleted = await channel.bulkDelete(recent.map(message => message.id));
      result.removed += deleted.size;
      result.missing += recent.length - deleted.size;
    }
    const individually = recent.length > 1 ? selected.filter(message => !recent.includes(message)) : selected;
    for (const message of individually) {
      if (job.cancelled) break;
      try {
        await message.delete();
        result.removed++;
      } catch (error) {
        if (error.code !== 10008) throw error;
        result.missing++;
      }
      await progress();
    }
    await progress();
    if (page.size < pageSize || BigInt(oldest.id) <= job.lower || before === oldest.id) break;
    before = oldest.id;
  }
}

function registerClearMessages(client, canUse) {
  const requests = new Map();
  const active = new Set();

  async function prepare(interaction) {
    await interaction.deferReply({flags: MessageFlags.Ephemeral});
    const mode = interaction.options.getSubcommand();
    const channel = await access(interaction, canUse);
    let job;
    let description;
    if (mode === "plage") {
      const endpoints = ["debut", "fin"].map(key => messageId(interaction.options.getString(key, true), interaction.guildId, channel.id));
      const [first, second] = await Promise.all(endpoints.map(id => channel.messages.fetch({message: id, force: true, cache: false})));
      const ascending = BigInt(first.id) <= BigInt(second.id);
      const [lower, upper] = ascending ? [first, second] : [second, first];
      job = {lower: BigInt(lower.id), upper: upper.id, limit: Infinity};
      description = `Effacer tous les messages de <#${channel.id}> entre [ce message de début](${lower.url}) et [ce message de fin](${upper.url}), inclus ?`;
    } else {
      const count = interaction.options.getInteger("nombre");
      const full = interaction.options.getBoolean("tout") === true;
      const author = mode === "membre" ? interaction.options.getUser("utilisateur", true).id : undefined;
      if (full && count !== null) throw problem("Choisis un nombre ou l’option « tout », selon le nettoyage souhaité.");
      const page = await channel.messages.fetch({limit: 1, cache: false});
      const last = page.first();
      if (!last) throw problem("Ce salon ne contient aucun message.");
      job = {lower: 0n, upper: last.id, limit: full ? Infinity : count ?? 100, author};
      const from = author ? ` de <@${author}>` : "";
      description = full
        ? `Effacer tous les messages${from} dans <#${channel.id}> jusqu’au [dernier message actuel](${last.url}) ?`
        : `Effacer jusqu’à **${job.limit} messages**${from} dans <#${channel.id}>, à partir du [dernier message actuel](${last.url}) en remontant ?`;
    }
    const id = randomBytes(12).toString("hex");
    requests.set(id, {...job, user: interaction.user.id, guild: interaction.guildId, channel: channel.id});
    setTimeout(() => {
      if (!requests.get(id)?.running) requests.delete(id);
    }, expiryMs).unref();
    await interaction.editReply({content: description + "\n\nLa suppression est définitive. Tu as 2 minutes pour confirmer.", components: buttons(id), ...quiet});
  }

  async function handleButton(interaction) {
    const [action, id] = interaction.customId.slice(tag.length).split(":");
    const job = requests.get(id);
    if (!job || job.user !== interaction.user.id || job.guild !== interaction.guildId || job.channel !== interaction.channelId) {
      return await interaction.reply({content: "Cette demande a expiré ou n’est pas liée à ce salon.", flags: MessageFlags.Ephemeral});
    }
    if (action === "stop" && job.running) {
      job.cancelled = true;
      return await interaction.reply({content: "Arrêt demandé. Les suppressions déjà effectuées sont définitives.", flags: MessageFlags.Ephemeral});
    }
    if (job.running || !["confirm", "cancel"].includes(action)) return await interaction.deferUpdate();
    if (action === "cancel") {
      requests.delete(id);
      return await interaction.update({content: "Nettoyage annulé.", components: []});
    }
    if (active.has(job.channel)) {
      return await interaction.reply({content: "Un nettoyage est déjà en cours dans ce salon.", flags: MessageFlags.Ephemeral});
    }
    active.add(job.channel);
    job.running = true;
    const result = {removed: 0, missing: 0};
    try {
      await interaction.deferUpdate();
      const channel = await access(interaction, canUse);
      await interaction.editReply({content: "Nettoyage en cours…", components: buttons(id, true)});
      let last = Date.now();
      await clean(channel, job, async () => {
        if (Date.now() - last < 15_000) return;
        last = Date.now();
        await interaction.editReply({content: `Nettoyage en cours · ${result.removed} message(s) supprimé(s).`}).catch(() => {});
      }, result);
      await interaction.editReply({content: `Nettoyage ${job.cancelled ? "arrêté" : "terminé"}. **${result.removed} message(s)** supprimé(s).`, components: []}).catch(() => {});
      console.log("Clear MXRP", job.guild, job.channel, result.removed, job.cancelled ? "arrêté" : "terminé");
    } catch (error) {
      console.warn("Clear MXRP interrompu", job.guild, job.channel, error.code || error.name);
      if (interaction.deferred) await interaction.editReply({content: `${error.publicMessage || "Discord a interrompu le nettoyage."} ${result.removed} message(s) supprimé(s).`, components: []}).catch(() => {});
    } finally {
      active.delete(job.channel);
      requests.delete(id);
    }
  }

  client.on(Events.InteractionCreate, async interaction => {
    try {
      if (interaction.isChatInputCommand() && interaction.commandName === "clear") await prepare(interaction);
      else if (interaction.isButton() && interaction.customId.startsWith(tag)) await handleButton(interaction);
    } catch (error) {
      const content = error.publicMessage || (error.code === 10008
        ? "Un des messages est introuvable dans ce salon."
        : "Impossible de préparer le nettoyage. Vérifie le salon et ses permissions.");
      if (interaction.deferred) await interaction.editReply({content, components: [], ...quiet}).catch(() => {});
    }
  });
  return command.toJSON();
}

module.exports = {registerClearMessages};
