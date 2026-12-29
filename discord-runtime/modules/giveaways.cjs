const {explicitMentions} = require("./message-mentions.cjs");
const {join} = require("node:path");
const {randomUUID, randomInt, createHash} = require("node:crypto");
const {Events, ChannelType, PermissionFlagsBits: P, MessageFlags} = require("discord.js");

function registerGiveaways(client, {read, save, directory}) {
  const file = join(directory, "giveaways.json");
  let entries = read(file, {});
  const updating = new Set();
  const deleting = new Set();
  let timer;
  const retryAfter = new Map();
  const fail = message => Object.assign(new Error(message), {status: 400, publicMessage: message});
  const update = entry => {
    const next = {...entries, [entry.id]: entry};
    save(file, next);
    entries = next;
    schedule();
  };
  const button = entry => [{type: 1, components: [{
    type: 2, style: 1, label: "Enter / withdraw", custom_id: `mxrp-giveaway:${entry.id}`,
  }]}];
  function message(entry, notify = false) {
    const lines = ["🎁 **Giveaway**", `Ends <t:${Math.floor(entry.until / 1000)}:R> · ${entry.count} winner(s)`];
    lines.push(`**Participants:** ${entry.participants.length}`);
    if (entry.state === "cancelled") lines.push("Giveaway cancelled.");
    if (entry.state === "drawn") lines.push(entry.winners.length
      ? "Winners · " + entry.winners.map(id => `<@${id}>`).join(", ") : "No entries.");
    lines.push("", "**Prize**", entry.prize);
    return {content: lines.join("\n"), components: entry.state === "open" ? button(entry) : [],
      allowedMentions: notify ? explicitMentions(entry.prize) : {parse: []}};
  }
  const list = guild => Object.values(entries).filter(entry => entry.guild === guild.id)
    .sort((a, b) => b.until - a.until).slice(0, 100).map(({participants, ...entry}) => ({
      ...entry, participantCount: participants.length,
    }));
  const defaults = {
    publicMessage: "🎉 Congratulations {winners}! You won this prize:\n\n{prize}\n\nPlease contact the staff to claim it.",
    privateMessage: "🎉 Congratulations {winner}! You won this prize on **{server}**:\n\n{prize}\n\nPlease contact the staff in {channel} to claim it.",
  };
  function prizeText(value) {
    const prize = typeof value === "string" ? value.trim().replace(/\r\n?/g, "\n") : "";
    if (!prize || prize.length > 500) throw fail("Décris le lot en 1 à 500 caractères.");
    return prize;
  }
  function templates(body) {
    return Object.fromEntries(Object.entries(defaults).map(([field, fallback]) => {
      const value = body[field] === undefined ? fallback : body[field];
      if (typeof value !== "string" || !value.trim() || value.length > 1200)
        throw fail("Les messages doivent contenir entre 1 et 1 200 caractères.");
      return [field, value.trim()];
    }));
  }
  function notification(entry, winner) {
    const mentions = entry.winners.map(id => `<@${id}>`);
    const variables = {winners: mentions.join(", "), winner: winner ? `<@${winner}>` : mentions.join(", "),
      prize: entry.prize, channel: `<#${entry.channel}>`, server: client.guilds.cache.get(entry.guild)?.name || "Discord"};
    const key = winner ? "privateMessage" : "publicMessage";
    let content = (entry[key] || defaults[key]).replace(/\{(winners|winner|prize|channel|server)\}/g, (_, field) => variables[field]).slice(0, 2000);
    if (!winner && !mentions.every(mention => content.includes(mention))) {
      const prefix = mentions.join(", ") + "\n";
      content = prefix + content.slice(0, 2000 - prefix.length);
    }
    const nonce = createHash("sha256").update(entry.id + ":" + (winner || "public")).digest("hex").slice(0, 24);
    return {content, nonce, enforceNonce: true, allowedMentions: winner ? {parse: []} : explicitMentions(entry[key] || defaults[key], entry.winners)};
  }
  function needsDelivery(entry) {
    return entry.pending || entry.delivery?.public === "pending" ||
      Object.values(entry.delivery?.private || {}).includes("pending");
  }
  async function refreshGiveawayMessage(id) {
    const entry = entries[id];
    if (entry.state !== "open" || entry.counterUnavailable || (entry.displayedCount === entry.participants.length && entry.displayedPrize === entry.prize) ||
        updating.has(id) || Date.now() < (retryAfter.get(id) || 0)) return;
    updating.add(id);
    try {
      const room = await client.channels.fetch(entry.channel);
      const current = entries[id];
      if (current.state !== "open" || room?.guildId !== current.guild) return;
      await room.messages.edit(current.message, message(current));
      update({...entries[id], displayedCount: current.participants.length, displayedPrize: current.prize});
      retryAfter.delete(id);
    } catch (error) {
      if ([10003,10008].includes(error.code)) update({...entries[id], counterUnavailable:true});
      else {
        retryAfter.set(id, Date.now() + 30000);
        console.warn("Compteur giveaway en attente", error.code || error.name);
      }
    } finally {
      updating.delete(id);
      // A draw may have happened while Discord was processing the counter edit.
      if (entries[id].state !== "open") retryAfter.delete(id);
      schedule();
    }
  }
  async function publishResult(entry) {
    if (!needsDelivery(entry) || updating.has(entry.id) || Date.now() < (retryAfter.get(entry.id) || 0)) return;
    updating.add(entry.id);
    async function deliver(task) {
      try { await task(); return "sent"; }
      catch (error) {
        if ([10003,10008,10013,50001,50007,50013].includes(error.code)) return "unavailable";
        console.warn("Résultat giveaway en attente", error.code || error.name);
        return "pending";
      }
    }
    try {
      if (entry.pending) {
        const status = await deliver(async () => {
          const room = await client.channels.fetch(entry.channel);
          if (room?.guildId !== entry.guild) throw Object.assign(new Error(), {code:10003});
          await room.messages.edit(entry.message, message(entry));
        });
        if (status !== "pending") update({...entries[entry.id], pending: false, unavailable: status === "unavailable"});
      }
      if (entry.delivery?.public === "pending") {
        const status = await deliver(async () => {
          const room = await client.channels.fetch(entry.channel);
          if (room?.guildId !== entry.guild) throw Object.assign(new Error(), {code:10003});
          await room.send(notification(entry));
        });
        const current = entries[entry.id];
        update({...current, delivery: {...current.delivery, public: status}});
      }
      for (const [id, status] of Object.entries(entry.delivery?.private || {})) {
        if (status !== "pending") continue;
        const result = await deliver(async () => {
          const recipient = await client.users.fetch(id);
          await recipient.send(notification(entry, id));
        });
        const current = entries[entry.id];
        update({...current, delivery: {...current.delivery, private: {...current.delivery.private,[id]:result}}});
      }
    } finally {
      updating.delete(entry.id);
      if (needsDelivery(entries[entry.id])) retryAfter.set(entry.id, Date.now() + 30000);
      else retryAfter.delete(entry.id);
      schedule();
    }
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
    const delivery = winners.length ? {public:"pending", private:Object.fromEntries(winners.map(id => [id, "pending"]))} : null;
    const result = {...entry, state, winners, pending: true, delivery};
    update(result);
    void publishResult(result).catch(console.error);
  }
  async function remove(entry) {
    if (updating.has(entry.id) || deleting.has(entry.id))
      throw fail("Une mise à jour est en cours. Réessaie dans quelques instants.");
    deleting.add(entry.id);
    try {
      try {
        const room = await client.channels.fetch(entry.channel);
        if (room && room.guildId !== entry.guild) throw fail("Ce message appartient à un autre serveur.");
        if (room) await room.messages.delete(entry.message);
      } catch (error) {
        if (![10003, 10008].includes(error.code)) throw error;
      }
      const next = {...entries};
      delete next[entry.id];
      save(file, next);
      entries = next;
      retryAfter.delete(entry.id);
    } finally { deleting.delete(entry.id); schedule(); }
  }
  async function configure(guild, body) {
    if (body.action !== "create") {
      const entry = entries[body.id];
      if (!entry || entry.guild !== guild.id || !["draw", "cancel", "edit", "delete"].includes(body.action))
        throw fail("Choisis un giveaway de ce serveur.");
      if (body.action === "delete") {
        await remove(entry);
        return list(guild);
      }
      if (deleting.has(entry.id)) throw fail("Ce giveaway est en cours de suppression.");
      if (body.action === "edit") {
        if (entry.state !== "open" || Date.now() >= entry.until) throw fail("Ce giveaway est terminé.");
        const prize = body.prize === undefined ? entry.prize : prizeText(body.prize);
        update({...entry, prize, ...templates(body)});
        void refreshGiveawayMessage(entry.id).catch(console.error);
        return list(guild);
      }
      await finish(entry, body.action === "draw" ? "drawn" : "cancelled");
      return list(guild);
    }
    const prize = prizeText(body.prize);
    const {until, winners} = body;
    const now = Date.now();
    const messages = templates(body);
    if (!Number.isSafeInteger(until) || until <= now || !Number.isFinite(new Date(until).getTime()) ||
        !Number.isInteger(winners) || winners < 1 || winners > 20 || !/^\d{16,22}$/.test(body.channel))
      throw fail("Renseigne un lot, un salon, une date de fin future et jusqu’à 20 gagnants.");
    if (Object.values(entries).filter(entry => entry.guild === guild.id && entry.state === "open").length >= 20)
      throw fail("Limite de 20 giveaways actifs sur ce serveur.");
    const room = await guild.channels.fetch(body.channel);
    const bot = await guild.members.fetchMe();
    if (room?.type !== ChannelType.GuildText || !room.permissionsFor(bot)?.has([P.ViewChannel,P.SendMessages,P.ReadMessageHistory]))
      throw fail("Choisis un salon texte où le bot peut lire et envoyer des messages.");
    const entry = {id: randomUUID(), guild: guild.id, channel: room.id, prize, count: winners,
      until, ...messages, state: "open", participants: [], winners: []};
    const sent = await room.send(message(entry, true));
    try { update({...entry, message: sent.id, displayedCount: 0, displayedPrize: prize}); }
    catch (error) { await sent.delete().catch(() => {}); throw error; }
    return list(guild);
  }

  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isButton() || !interaction.customId.startsWith("mxrp-giveaway:")) return;
    try {
      await interaction.deferReply({flags: MessageFlags.Ephemeral});
      const entry = entries[interaction.customId.slice("mxrp-giveaway:".length)];
      if (!entry || entry.guild !== interaction.guildId || entry.message !== interaction.message.id || deleting.has(entry.id)) {
        await interaction.editReply("This giveaway is no longer available.");
        return;
      }
      if (entry.state !== "open" || Date.now() >= entry.until) {
        await interaction.editReply("This giveaway has ended.");
        return;
      }
      const id = interaction.user.id;
      const joined = entry.participants.includes(id);
      if (!joined && entry.participants.length >= 10000) {
        await interaction.editReply("This giveaway has reached its entry limit.");
        return;
      }
      update({...entry, participants: joined ? entry.participants.filter(value => value !== id) : [...entry.participants,id]});
      void refreshGiveawayMessage(entry.id).catch(console.error);
      await interaction.editReply(joined ? "Your entry was withdrawn." : "Your entry was recorded.");
    } catch (error) {
      console.warn("Participation giveaway", error.code || error.name);
      if (interaction.deferred && !interaction.replied)
        await interaction.editReply("MXRP could not confirm your entry. Please try again.").catch(() => {});
    }
  });
  function eligible(entry) {
    return client.guilds.cache.get(entry.guild)?.available !== false && client.guilds.cache.has(entry.guild)
      && !deleting.has(entry.id) && !updating.has(entry.id);
  }
  function due(entry, now) {
    const retry = retryAfter.get(entry.id) || now;
    if (entry.state !== "open") return needsDelivery(entry) ? retry : Infinity;
    const dirty = !entry.counterUnavailable &&
      (entry.displayedCount !== entry.participants.length || entry.displayedPrize !== entry.prize);
    return entry.until <= now ? retry : dirty ? Math.min(entry.until, retry) : entry.until;
  }
  function schedule() {
    clearTimeout(timer);
    if (!client.isReady()) return;
    const now = Date.now();
    let next = Infinity;
    for (const entry of Object.values(entries)) {
      if (eligible(entry)) next = Math.min(next, due(entry, now));
    }
    if (!Number.isFinite(next)) return;
    // Node timers cannot wait longer than a signed 32-bit millisecond interval.
    timer = setTimeout(() => {
      if (!client.isReady()) return;
      const current = Date.now();
      for (const entry of Object.values(entries)) {
        if (!eligible(entry) || due(entry, current) > current) continue;
        const task = entry.state !== "open" ? publishResult(entry)
          : entry.until <= current ? finish(entry, "drawn") : refreshGiveawayMessage(entry.id);
        void task.catch(error => {
          retryAfter.set(entry.id, Date.now() + 30000);
          console.error(error);
          schedule();
        });
      }
      schedule();
    }, Math.min(2147483647, Math.max(50, next - now))).unref();
  }
  client.on(Events.ClientReady, schedule);
  client.on(Events.GuildAvailable, schedule);
  client.on(Events.ShardResume, schedule);
  schedule();
  return {list, configure};
}
module.exports = {registerGiveaways};
