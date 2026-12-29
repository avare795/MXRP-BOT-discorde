const {join} = require("node:path");
const {ChannelType, Events, PermissionFlagsBits: P} = require("discord.js");
const {cryptoSpamAttachments, detectCryptoImageSpam} = require("./crypto-image-spam.cjs");

const windowMs = 3 * 60 * 60 * 1000;
const canClean = [P.ViewChannel, P.ReadMessageHistory, P.ManageMessages];
const problem = message => Object.assign(new Error(message), {publicMessage: message});
const warning = [
  "🚫 **ANTI-SPAM TRAP — DO NOT POST OR REACT**",
  "This channel helps catch spam bots. Do not send messages here or click the 🚫 reaction.",
  "Posting here can get you kicked from the server and can delete your messages from the last 3 hours in channels MXRP can moderate.",
  "The 🚫 reaction is a warning marker. Only posting a message triggers this trap.",
  "",
  "🚫 **SALON PIÈGE ANTI-SPAM — NE PAS PUBLIER NI RÉAGIR**",
  "Ce salon sert à détecter le spam. N’y publie aucun message et ne clique pas sur la réaction 🚫.",
  "Publier ici peut entraîner ton expulsion et la suppression de tes messages des 3 dernières heures dans les salons que MXRP peut modérer.",
  "La réaction 🚫 sert d’avertissement. Seule la publication d’un message déclenche le piège.",
].join("\n");

async function showWarning(channel, botId) {
  const recent = await channel.messages.fetch({limit: 50, cache: false});
  let message = recent.find(entry => entry.author?.id === botId && entry.content === warning);
  if (!message) {
    const previous = recent.find(entry => entry.author?.id === botId && entry.content.startsWith("🚫 **ANTI-SPAM TRAP"));
    const payload = {content: warning, allowedMentions: {parse: []}};
    message = previous ? await previous.edit(payload) : await channel.send(payload);
  }
  if (!message.reactions.cache.get("🚫")?.me) await message.react("🚫");
}

async function* destinations(guild, bot, cutoff) {
  const channels = await guild.channels.fetch();
  const active = await guild.channels.fetchActiveThreads().catch(error => {
    console.warn("Honeypot MXRP, fils actifs", guild.id, error.code || error.name);
    return null;
  });
  const seen = new Set();
  for (const channel of [...channels.values(), ...(active?.threads.values() || [])]) {
    if (!channel || seen.has(channel.id)) continue;
    seen.add(channel.id);
    yield channel;
    if (!channel.threads?.fetchArchived || !channel.permissionsFor(bot)?.has([P.ViewChannel, P.ReadMessageHistory])) continue;
    const types = channel.type === ChannelType.GuildText && channel.permissionsFor(bot).has(P.ManageThreads)
      ? ["public", "private"] : ["public"];
    for (const type of types) {
      let before;
      try {
        while (true) {
          const page = await channel.threads.fetchArchived({type, limit: 100, before});
          const threads = [...page.threads.values()];
          for (const thread of threads) {
            if (seen.has(thread.id) || (thread.archiveTimestamp ?? Infinity) < cutoff) continue;
            seen.add(thread.id);
            yield thread;
          }
          const oldest = threads.reduce((minimum, thread) => Math.min(minimum, thread.archiveTimestamp ?? Infinity), Infinity);
          if (!page.hasMore || !Number.isFinite(oldest) || oldest < cutoff || (before && oldest >= before.getTime())) break;
          before = new Date(oldest);
        }
      } catch (error) {
        console.warn("Honeypot MXRP, fils archivés", channel.id, error.code || error.name);
      }
    }
  }
}

async function cleanChannel(channel, bot, user, cutoff) {
  if (!channel.messages?.fetch || !channel.bulkDelete || !channel.permissionsFor(bot)?.has(canClean)) return 0;
  let before;
  let count = 0;
  while (true) {
    const page = await channel.messages.fetch({limit: 100, before, cache: false});
    if (!page.size) return count;
    const matches = [...page.values()].filter(item => item.author?.id === user && item.createdTimestamp >= cutoff);
    if (matches.length === 1) {
      try {
        await matches[0].delete();
        count++;
      } catch (error) {
        if (error.code !== 10008) throw error;
      }
    } else if (matches.length > 1) {
      const deleted = await channel.bulkDelete(matches.map(item => item.id), true);
      count += deleted.size;
    }
    const oldest = page.last();
    if (page.size < 100 || oldest.createdTimestamp < cutoff || before === oldest.id) return count;
    before = oldest.id;
  }
}

function registerHoneypot(client, {read, save, directory, imageAccess = false, log = () => {}}) {
  const file = join(directory, "honeypot.json");
  const guilds = read(file, {});
  const running = new Set();
  const scanning = new Set();
  const status = id => ({channel: "", enabled: false, imageEnabled: false, ...guilds[id], imageAccess});

  async function configure(guild, body) {
    if (typeof body.enabled !== "boolean") throw problem("Choisis si le salon piège doit être actif.");
    let channel = typeof body.channel === "string" && /^\d{16,22}$/.test(body.channel) ? body.channel : "";
    const imageEnabled = body.imageEnabled === true;
    if (imageEnabled && (!imageAccess || !(await guild.members.fetchMe()).permissions.has(P.KickMembers))) {
      throw problem("Le filtre d’images requiert l’accès aux pièces jointes et la permission Expulser des membres.");
    }
    if (body.enabled) {
      const bot = await guild.members.fetchMe({force: true});
      if (!bot.permissions.has(P.KickMembers)) throw problem("MXRP doit pouvoir expulser les membres.");
      let target;
      if (body.create === true && !channel) {
        if (!bot.permissions.has(P.ManageChannels)) throw problem("MXRP doit avoir la permission Gérer les salons.");
        target = (await guild.channels.fetch()).find(item => item?.type === ChannelType.GuildText && item.name === "anti-spam-ne-pas-poster");
        target ||= await guild.channels.create({name: "anti-spam-ne-pas-poster", type: ChannelType.GuildText,
          topic: "Do not post · Ne pas publier · Anti-spam trap"});
        channel = target.id;
      } else {
        if (!channel) throw problem("Choisis un salon réservé au piège.");
        target = await guild.channels.fetch(channel);
      }
      if (target?.type !== ChannelType.GuildText) throw problem("Choisis un salon textuel réservé au piège.");
      if (!target.permissionsFor(bot)?.has(canClean) || !bot.permissions.has(P.KickMembers)) {
        throw problem("MXRP doit pouvoir lire et supprimer les messages du salon piège et expulser des membres.");
      }
      await showWarning(target, client.user.id).catch(error => {
        console.warn("Avertissement du salon piège MXRP", guild.id, error.code || error.name);
        throw problem("MXRP doit pouvoir envoyer un message et ajouter une réaction dans le salon piège.");
      });
    }
    const next = {channel, enabled: body.enabled, imageEnabled};
    save(file, {...guilds, [guild.id]: next});
    guilds[guild.id] = next;
    return status(guild.id);
  }

  client.once(Events.ClientReady, async () => {
    for (const [id, config] of Object.entries(guilds)) {
      if (!config.enabled || !config.channel) continue;
      try {
        const channel = await client.guilds.cache.get(id)?.channels.fetch(config.channel);
        if (channel?.type === ChannelType.GuildText) await showWarning(channel, client.user.id);
      } catch (error) {
        console.warn("Avertissement du salon piège MXRP", id, error.code || error.name);
      }
    }
  });

  client.on(Events.MessageCreate, async message => {
    const guild = message.guild;
    if (!guild || !message.author || message.author.bot || message.webhookId || message.system) return;
    const config = status(guild.id);
    const trap = config.enabled && config.channel === message.channelId;
    const user = message.author.id;
    const key = `${guild.id}:${user}`;
    if (running.has(key)) return;
    if (!trap) {
      if (!imageAccess || !config.imageEnabled || scanning.has(key) || scanning.size >= 2) return;
      const images = cryptoSpamAttachments(message);
      if (!images.length || !message.deletable || !message.member?.kickable) return;
      scanning.add(key);
      try {
        if (!await detectCryptoImageSpam(images) || !status(guild.id).imageEnabled || running.has(key)) return;
      } finally {
        scanning.delete(key);
      }
    }
    running.add(key);
    try {
      const [member, bot] = await Promise.all([guild.members.fetch({user, force: true}), guild.members.fetchMe({force: true})]);
      if (!member.kickable || member.permissions.any([P.Administrator, P.ManageGuild, P.KickMembers])) return;
      // Kick first so the spammer cannot keep posting while the history is cleaned.
      await member.kick(trap ? "Publication dans le salon piège MXRP" : "Arnaque crypto détectée dans des images par MXRP");
      const cutoff = message.createdTimestamp - windowMs;
      let count = 0;
      let failures = 0;
      try {
        for await (const channel of destinations(guild, bot, cutoff)) {
          try {
            count += await cleanChannel(channel, bot, user, cutoff);
          } catch (error) {
            failures++;
            console.warn("Honeypot MXRP, nettoyage partiel", channel.id, error.code || error.name);
          }
        }
      } catch (error) {
        failures++;
        console.warn("Honeypot MXRP, liste des salons", guild.id, error.code || error.name);
      }
      log(guild.id, "automod", trap ? "Salon piège déclenché" : "Arnaque crypto détectée",
        `<@${user}> · Expulsé · ${count} message(s) supprimé(s)${failures ? ` · ${failures} salon(s) non nettoyé(s)` : ""}`, message.channelId);
      console.log("Honeypot MXRP", guild.id, user, "expulsé", count, "message(s) supprimé(s)", failures, "échec(s)");
    } catch (error) {
      console.warn("Honeypot MXRP, action incomplète", guild.id, error.code || error.name);
    } finally {
      running.delete(key);
    }
  });
  return {status, configure};
}

module.exports = {registerHoneypot};
