const {join} = require("node:path");
const {setTimeout: wait} = require("node:timers/promises");
const {Events, PermissionFlagsBits: P} = require("discord.js");
const {roleRestriction} = require("./self-roles.cjs");

const DEFAULTS = {
  welcome: "Bienvenue {membre} sur **{serveur}** ! 🎉",
  leave: "**{nom}** a quitté **{serveur}**.",
};

function registerMemberNotices(client, {read, save, directory, enabled}) {
  const file = join(directory, "member-notices.json");
  const configuration = read(file, {});

  function status(id) {
    const saved = configuration[id] || {};
    return {
      available: enabled,
      captcha: saved.captcha === true,
      welcome: saved.welcome || {enabled: false, channel: "", message: DEFAULTS.welcome},
      leave: saved.leave || {enabled: false, channel: "", message: DEFAULTS.leave},
      arrivalRoles: saved.arrivalRoles || [],
      arrivalPingChannels: saved.arrivalPingChannels || [],
    };
  }

  function configure(id, settings) {
    const previous = status(id);
    const next = {...configuration[id], ...settings, arrivalRoles: settings.arrivalRoles ?? previous.arrivalRoles,
      arrivalPingChannels: settings.arrivalPingChannels ?? previous.arrivalPingChannels};
    save(file, {...configuration, [id]: next});
    configuration[id] = next;
    return status(id);
  }

  async function notify(member, kind) {
    const settings = configuration[member.guild.id]?.[kind];
    if (!settings?.enabled || member.user?.bot) return;
    const name = member.displayName || member.user?.globalName || member.user?.username || "Un membre";
    const values = {
      membre: kind === "welcome" ? `<@${member.id}>` : name,
      nom: name,
      serveur: member.guild.name,
      total: String(member.guild.memberCount ?? ""),
    };
    try {
      const channel = await member.guild.channels.fetch(settings.channel);
      if (!channel?.isSendable()) return;
      const content = settings.message.replace(/\{(membre|nom|serveur|total)\}/g, (_, key) => values[key]).slice(0, 2000);
      const ping = kind === "welcome" && settings.message.includes("{membre}");
      const allowedMentions = {parse: [], users: ping ? [member.id] : []};
      const icon = member.guild.iconURL?.({size: 128});
      if (kind === "welcome" && settings.card) {
        try {
          await channel.send({
            content: ping ? `<@${member.id}>` : undefined, allowedMentions,
            embeds: [{author: {name: member.guild.name, ...(icon ? {icon_url: icon} : {})},
              description: content, color: 0xb9b9b9, ...(icon ? {thumbnail: {url: icon}} : {})}],
          });
          return;
        } catch (error) {
          if (error.code !== 50013 && error.status !== 403) throw error;
        }
      }
      await channel.send({content, allowedMentions});
    } catch (error) {
      console.error(`Message ${kind === "welcome" ? "d’accueil" : "de départ"} en échec sur ${member.guild.id}`, error.code || error.name);
    }
  }

  async function grantArrivalRoles(member) {
    const guild = member.guild;
    const selected = configuration[guild.id]?.arrivalRoles;
    if (!selected?.length || member.user.bot || member.pending) return;
    try {
      const [roles, bot] = await Promise.all([guild.roles.fetch(), guild.members.fetchMe({force: true})]);
      for (const id of selected) {
        if (!configuration[guild.id]?.arrivalRoles?.includes(id) || member.roles.cache.has(id)) continue;
        const restriction = roleRestriction(guild, roles.get(id), bot);
        if (restriction) {
          console.warn("Rôle d’arrivée MXRP ignoré", guild.id, id, restriction);
          continue;
        }
        try {
          await member.roles.add(id, "Rôle automatique à l’arrivée via MXRP");
        } catch (error) {
          console.warn("Attribution du rôle d’arrivée MXRP en échec", guild.id, id, error.code || error.name);
        }
      }
    } catch (error) {
      console.warn("Configuration des rôles d’arrivée MXRP indisponible", guild.id, error.code || error.name);
    }
  }

  async function pingArrival(member) {
    const guild = member.guild;
    const channels = configuration[guild.id]?.arrivalPingChannels;
    if (!channels?.length || member.user.bot || member.pending) return;
    let latest;
    try {
      latest = await guild.members.fetch({user: member.id, force: true});
    } catch (error) {
      if (error.code !== 10007) console.warn("Mention éclair MXRP, membre indisponible", guild.id, error.code || error.name);
      return;
    }
    if (latest.pending || latest.joinedTimestamp !== member.joinedTimestamp) return;
    await Promise.all(channels.map(async id => {
      try {
        const channel = await guild.channels.fetch(id);
        if (!channel?.isSendable() || !channel.permissionsFor(latest)?.has(P.ViewChannel)) return;
        if (!configuration[guild.id]?.arrivalPingChannels?.includes(id)) return;
        const message = await channel.send({content: `<@${latest.id}>`, allowedMentions: {parse: [], users: [latest.id]}});
        await wait(2000);
        await message.delete();
      } catch (error) {
        if (error.code !== 10008) console.warn("Mention éclair MXRP", guild.id, id, error.code || error.name);
      }
    }));
  }

  async function onboard(member) {
    if (member.pending || member.user.bot) return;
    await grantArrivalRoles(member);
    await pingArrival(member);
  }

  client.on(Events.MessageReactionAdd, (reaction, user) => {
    const {guildId, channelId} = reaction.message;
    if (user.bot || !configuration[guildId]?.reactionLocks?.includes(channelId)) return;
    void reaction.users.remove(user.id).catch(error =>
      console.warn("Réaction de Bienvenue non retirée", guildId, error.code || error.name));
  });

  if (enabled) {
    client.on(Events.GuildMemberAdd, member => {
      void onboard(member);
      void notify(member, "welcome");
    });
    client.on(Events.GuildMemberUpdate, (before, member) => {
      if (before.pending === true && member.pending === false) void onboard(member);
    });
    client.on(Events.GuildMemberRemove, member => { void notify(member, "leave"); });
  }
  return {status, configure};
}

module.exports = {registerMemberNotices};
