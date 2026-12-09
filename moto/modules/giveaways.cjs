const {join} = require("node:path");
const {randomUUID, randomInt} = require("node:crypto");
const {Events, ChannelType, PermissionFlagsBits: P, MessageFlags} = require("discord.js");

function registerGiveaways(client, {read, save, directory}) {
  const file = join(directory, "giveaways.json");
  let entries = read(file, {});
  const updating = new Set();
  const fail = message => Object.assign(new Error(message), {status: 400});
  const update = entry => {
    const next = {...entries, [entry.id]: entry};
    save(file, next);
    entries = next;
  };
  const button = entry => [{type: 1, components: [{
    type: 2, style: 1, label: "Participer / se retirer", custom_id: `mxrp-giveaway:${entry.id}`,
  }]}];
  function message(entry) {
    const lines = [`🎁 **Giveaway** · ${entry.prize}`, `Fin <t:${Math.floor(entry.until / 1000)}:R> · ${entry.count} gagnant(s)`];
    if (entry.state === "cancelled") lines.push("Concours annulé.");
    if (entry.state === "drawn") lines.push(entry.winners.length
      ? "Gagnants · " + entry.winners.map(id => `<@${id}>`).join(", ") : "Aucun participant.");
    return {content: lines.join("\n"), components: entry.state === "open" ? button(entry) : [],
      allowedMentions: {parse: [], users: entry.winners || []}};
  }
  const list = guild => Object.values(entries).filter(entry => entry.guild === guild.id)
    .sort((a, b) => b.until - a.until).slice(0, 100).map(({participants, ...entry}) => ({
      ...entry, participantCount: participants.length,
    }));
  async function publishResult(entry) {
    if (!entry.pending || updating.has(entry.id)) return;
    updating.add(entry.id);
    try {
      const room = await client.channels.fetch(entry.channel);
      if (room?.guildId !== entry.guild) return;
      await room.messages.edit(entry.message, message(entry));
      update({...entries[entry.id], pending: false});
    } catch (error) {
      if ([10003, 10008].includes(error.code)) update({...entries[entry.id], pending: false, unavailable: true});
      else console.warn("Résultat giveaway en attente", error.code || error.name);
    } finally { updating.delete(entry.id); }
  }
  async function finish(entry, state) {
    if (entry.state !== "open") return publishResult(entry);
    const pool = [...entry.participants];
    const winners = [];
    if (state === "drawn") {
      while (pool.length && winners.length < entry.count) {
        const index = randomInt(pool.length);
        winners.push(pool[index]);
        const last = pool.pop();
        if (index < pool.length) pool[index] = last;
      }
    }
    const result = {...entry, state, winners, pending: true};
    update(result);
    await publishResult(result);
  }
  async function configure(guild, body) {
    if (body.action !== "create") {
      const entry = entries[body.id];
      if (!entry || entry.guild !== guild.id || !["draw", "cancel"].includes(body.action))
        throw fail("Choisis un giveaway de ce serveur.");
      await finish(entry, body.action === "draw" ? "drawn" : "cancelled");
      return list(guild);
    }
    const prize = typeof body.prize === "string" ? body.prize.trim().replace(/[\r\n]/g, " ") : "";
    const {minutes, winners} = body;
    if (!prize || prize.length > 150 || !Number.isInteger(minutes) || minutes < 1 || minutes > 43200 ||
        !Number.isInteger(winners) || winners < 1 || winners > 20 || !/^\d{16,22}$/.test(body.channel))
      throw fail("Renseigne un lot, un salon, une durée entre 1 minute et 30 jours et jusqu’à 20 gagnants.");
    if (Object.values(entries).filter(entry => entry.guild === guild.id && entry.state === "open").length >= 20)
      throw fail("Limite de 20 giveaways actifs sur ce serveur.");
    const room = await guild.channels.fetch(body.channel);
    const bot = await guild.members.fetchMe();
    if (room?.type !== ChannelType.GuildText || !room.permissionsFor(bot)?.has([P.ViewChannel,P.SendMessages,P.ReadMessageHistory]))
      throw fail("Choisis un salon texte où le bot peut lire et envoyer des messages.");
    const entry = {id: randomUUID(), guild: guild.id, channel: room.id, prize, count: winners,
      until: Date.now() + minutes * 60000, state: "open", participants: [], winners: []};
    const sent = await room.send(message(entry));
    try { update({...entry, message: sent.id}); }
    catch (error) { await sent.delete().catch(() => {}); throw error; }
    return list(guild);
  }

  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isButton() || !interaction.customId.startsWith("mxrp-giveaway:")) return;
    try {
      const entry = entries[interaction.customId.slice("mxrp-giveaway:".length)];
      if (!entry || entry.guild !== interaction.guildId || entry.message !== interaction.message.id ||
          entry.state !== "open" || Date.now() >= entry.until) {
        await interaction.reply({content:"Ce giveaway est terminé.", flags: MessageFlags.Ephemeral});
        return;
      }
      const id = interaction.user.id;
      const joined = entry.participants.includes(id);
      if (!joined && entry.participants.length >= 10000) {
        await interaction.reply({content:"Ce giveaway a atteint sa limite de participants.", flags: MessageFlags.Ephemeral});
        return;
      }
      update({...entry, participants: joined ? entry.participants.filter(value => value !== id) : [...entry.participants,id]});
      await interaction.reply({content:joined ? "Participation retirée." : "Participation enregistrée.", flags: MessageFlags.Ephemeral});
    } catch (error) { console.warn("Participation giveaway", error.code || error.name); }
  });
  setInterval(() => {
    if (!client.isReady()) return;
    for (const entry of Object.values(entries)) {
      if (!client.guilds.cache.has(entry.guild)) continue;
      if (entry.state === "open" && entry.until <= Date.now()) void finish(entry,"drawn").catch(console.error);
      else if (entry.pending) void publishResult(entry).catch(console.error);
    }
  }, 5000).unref();
  return {list, configure};
}
module.exports = {registerGiveaways};
