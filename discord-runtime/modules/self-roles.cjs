const {explicitMentions} = require("./message-mentions.cjs");
const {join} = require("node:path");
const {Events, MessageFlags, PermissionFlagsBits: P} = require("discord.js");

const restricted = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks,
  P.KickMembers, P.BanMembers, P.ModerateMembers, P.ManageMessages, P.ManageThreads, P.ViewAuditLog,
  P.ManageNicknames, P.MentionEveryone, P.MuteMembers, P.DeafenMembers, P.MoveMembers];
const quiet = {allowedMentions: {parse: []}};
const problem = message => Object.assign(new Error(message), {publicMessage: message});
const clean = value => typeof value === "string" ? value.trim() : "";

async function buttonEmoji(guild, value) {
  const emoji = clean(value);
  if (!emoji) return undefined;
  if (/^\p{RGI_Emoji}$/v.test(emoji)) return {name: emoji};
  const id = emoji.match(/^<a?:[\w]{2,32}:(\d{16,22})>$/)?.[1];
  if (id) {
    const entry = await guild.emojis.fetch(id).catch(() => null);
    if (entry?.available) return {id: entry.id, name: entry.name, animated: entry.animated};
    throw problem("Choisissez un emoji personnalisé disponible sur ce serveur.");
  }
  throw problem("Saisissez un seul emoji par bouton ou collez son code Discord complet.");
}

function roleRestriction(guild, role, bot) {
  if (!role || role.id === guild.id || role.managed) return "Rôle géré automatiquement ou indisponible";
  if (!bot?.permissions.has(P.ManageRoles)) return "MXRP a besoin de la permission Gérer les rôles";
  if (bot.roles.highest.comparePositionTo(role) <= 0) return "Placez ce rôle sous celui de MXRP dans Discord";
  if (role.permissions.any(restricted)) return "Ce rôle possède des droits de gestion ou de modération";
  return "";
}

function registerSelfRoles(client, {read, save, directory, captchaEnabled = () => false}) {
  const {randomInt, randomBytes} = require("node:crypto");
  const challenges = new Map();
  const file = join(directory, "self-roles.json");
  const panels = read(file, {});
  const status = guild => Object.values(panels).filter(panel => panel.guild === guild);

  async function remove(guild, id, confirmAcceptance) {
    const panel = panels[id];
    if (!panel || panel.guild !== guild.id) throw problem("Ce panneau de rôles est introuvable.");
    if (panel.acceptance && !confirmAcceptance)
      throw problem("Confirmez la suppression du règlement obligatoire. Les nouveaux membres auront besoin d’un nouveau panneau pour accéder aux salons.");
    try {
      const channel = await guild.channels.fetch(panel.channel);
      const message = await channel.messages.fetch(panel.message);
      if (message.author.id !== guild.client.user.id) throw problem("Ce message n’appartient pas à ce bot.");
      await message.delete();
    } catch (error) {
      if (error.code !== 10003 && error.code !== 10008) {
        if ([50001, 50013].includes(error.code)) throw problem("Discord refuse la suppression. Vérifiez l’accès du bot au salon du panneau.");
        throw error;
      }
    }
    delete panels[id];
    save(file, panels);
    return status(guild.id);
  }

  async function retireTemplate(guild, key) {
    if (typeof key !== "string" || !/^[a-z0-9-]{1,40}$/.test(key))
      throw problem("Référence du modèle invalide.");
    for (const panel of status(guild.id)) {
      if (panel.templateKey !== key) continue;
      try {
        const channel = await guild.channels.fetch(panel.channel);
        if (!channel) throw problem("Le salon de l’ancien panneau est inaccessible.");
        const message = await channel.messages.fetch(panel.message);
        await message.edit({components: [], ...quiet});
      } catch (error) {
        if (error.code !== 10003 && error.code !== 10008) throw error;
      }
      delete panels[panel.message];
      save(file, panels);
    }
    return status(guild.id);
  }

  async function publish(guild, channel, body) {
    const templateKey = typeof body.templateKey === "string" && /^[a-z0-9-]{1,40}$/.test(body.templateKey) ? body.templateKey : "";
    if (templateKey && !body.panel) {
      const match = status(guild.id).find(panel => panel.templateKey === templateKey && panel.channel === channel.id);
      if (match) body = {...body, panel: match.message};
    }
    const prior = body.panel ? panels[body.panel] : null;
    if (body.panel && (!prior || prior.guild !== guild.id || prior.channel !== channel.id)) {
      throw problem("Sélectionnez un panneau de ce serveur dans son salon d’origine.");
    }
    let previous = prior ? await channel.messages.fetch(prior.message).catch(error => {
      if (error.code === 10008 && templateKey) return null;
      if (error.code === 10008) throw problem("Le panneau a été supprimé de Discord. Publiez un nouveau panneau.");
      throw error;
    }) : null;
    if (prior && !previous && templateKey) {
      delete panels[prior.message];
      save(file, panels);
      return publish(guild, channel, {...body, panel: ""});
    }
    const acceptance = body.acceptance === true || prior?.acceptance === true;
    if (!previous && acceptance && typeof body.replaceMessage === "string" && /^\d{16,22}$/.test(body.replaceMessage)) {
      const candidate = await channel.messages.fetch(body.replaceMessage).catch(error => {
        if (error.code === 10008) return null;
        throw error;
      });
      if (candidate && candidate.author?.id === client.user.id && !candidate.components.length && !panels[candidate.id])
        previous = candidate;
    }
    const text = clean(body.text);
    if (!text || text.length > 1500 || !Array.isArray(body.choices) || !body.choices.length || body.choices.length > 10) {
      throw problem("Écrivez le texte du panneau et choisissez entre 1 et 10 rôles.");
    }
    const bot = await guild.members.fetchMe({force: true});
    const ids = new Set();
    const buttons = [];
    const descriptions = [];
    const roles = await guild.roles.fetch();
    for (const choice of body.choices) {
      const id = choice?.role;
      const role = typeof id === "string" ? roles.get(id) : null;
      const restriction = roleRestriction(guild, role, bot);
      if (restriction) throw problem(role ? `${role.name} — ${restriction}.` : restriction + ".");
      if (ids.has(id)) throw problem(`Le rôle « ${role.name} » est sélectionné plusieurs fois.`);
      const label = clean(choice.label) || role.name;
      const description = clean(choice.description);
      if (label.length > 80 || description.length > 200) throw problem("Le bouton est limité à 80 caractères et sa description à 200.");
      ids.add(id);
      const emoji = await buttonEmoji(guild, choice.emoji);
      buttons.push({type: 2, style: 1, custom_id: `self-role:${id}`, label, emoji});
      if (description) descriptions.push(`**${label}** — ${description}`);
    }
    const content = [text, descriptions.join("\n")].filter(Boolean).join("\n\n");
    if (content.length > 2000) throw problem("Le texte et les descriptions dépassent ensemble la limite Discord de 2 000 caractères.");
    const components = [];
    for (let index = 0; index < buttons.length; index += 5) components.push({type: 1, components: buttons.slice(index, index + 5)});
    const payload = {content, components, allowedMentions: previous ? quiet.allowedMentions : explicitMentions(text)};
    const message = previous ? await previous.edit(payload) : await channel.send(payload);
    panels[message.id] = {message: message.id, guild: guild.id, channel: channel.id, url: message.url,
      text, acceptance, templateKey: templateKey || prior?.templateKey || "", roles: [...ids], choices: body.choices.map(choice => ({
        role: choice.role, label: clean(choice.label), description: clean(choice.description), emoji: clean(choice.emoji),
      }))};
    try {
      save(file, panels);
    } catch (error) {
      if (prior) {
        panels[message.id] = prior;
        await message.edit({content: previous.content, components: previous.components, ...quiet}).catch(() => {});
      } else {
        delete panels[message.id];
        await message.edit({components: []}).catch(() => {});
      }
      throw error;
    }
    return status(guild.id);
  }

  async function list(guild) {
    return Promise.all(status(guild.id).map(async panel => {
      if (panel.choices) return panel;
      try {
        const channel = await guild.channels.fetch(panel.channel);
        const message = await channel.messages.fetch(panel.message);
        const descriptions = message.content.slice(panel.text.length).trim().split("\n");
        const choices = message.components.flatMap(row => row.components).flatMap(button => {
          const role = button.customId?.match(/^self-role:(\d{16,22})$/)?.[1];
          if (!role || !panel.roles.includes(role)) return [];
          const emoji = button.emoji;
          const prefix = "**" + button.label + "** — ";
          return [{role, label: button.label, description: descriptions.find(line => line.startsWith(prefix))?.slice(prefix.length) || "",
            emoji: emoji?.id ? "<" + (emoji.animated ? "a" : "") + ":" + emoji.name + ":" + emoji.id + ">" : emoji?.name || ""}];
        });
        return {...panel, choices};
      } catch {
        return panel;
      }
    }));
  }

  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.inGuild()) return;
    const modal = interaction.isModalSubmit() && interaction.customId.startsWith("mxrp-captcha:");
    if (!modal && (!interaction.isButton() || !interaction.customId.startsWith("self-role:"))) return;
    const panel = panels[interaction.message?.id];
    const key = interaction.guildId + ":" + interaction.user.id;
    const challenge = challenges.get(key);
    const id = modal ? challenge?.role : interaction.customId.slice("self-role:".length);
    try {
      if (panel?.acceptance && panel.guild === interaction.guildId && panel.channel === interaction.channelId &&
          panel.roles.includes(id) && captchaEnabled(interaction.guildId) && !modal) {
        const now = Date.now();
        for (const [member, entry] of challenges) if (entry.expires <= now) challenges.delete(member);
        if (challenges.size >= 3000 && !challenges.has(key))
          return await interaction.reply({content:"Réessaie dans quelques instants.", flags: MessageFlags.Ephemeral});
        const nonce = randomBytes(9).toString("hex");
        const code = String(randomInt(100000, 1000000));
        challenges.set(key, {nonce, code, role: id, message: panel.message, expires: now + 120000});
        return await interaction.showModal({custom_id: "mxrp-captcha:" + nonce, title: "Vérification · Code " + code,
          components: [{type: 1, components: [{type: 4, custom_id: "code", label: "Recopie le code à six chiffres",
            style: 1, required: true, min_length: 6, max_length: 6}]}]});
      }
      await interaction.deferReply({flags: MessageFlags.Ephemeral});
      if (modal) {
        if (!challenge || challenge.nonce !== interaction.customId.slice("mxrp-captcha:".length))
          return await interaction.editReply("Vérification expirée. Clique de nouveau sur le bouton du règlement.");
        challenges.delete(key);
        if (challenge.message !== panel?.message || challenge.expires <= Date.now() ||
            interaction.fields.getTextInputValue("code").trim() !== challenge.code)
          return await interaction.editReply("Code incorrect ou expiré. Clique de nouveau sur le bouton du règlement.");
      }
      if (panel?.guild !== interaction.guildId || panel.channel !== interaction.channelId || !panel.roles.includes(id)) {
        return await interaction.editReply("Ce bouton n’est plus disponible.");
      }
      const guild = interaction.guild;
      const [role, bot, member] = await Promise.all([
        guild.roles.fetch(id, {force: true}), guild.members.fetchMe({force: true}),
        guild.members.fetch({user: interaction.user.id, force: true}),
      ]);
      if (roleRestriction(guild, role, bot)) return await interaction.editReply("MXRP ne peut plus attribuer ce rôle.");
      if (member.roles.cache.has(id)) return await interaction.editReply({content: panel.acceptance ?
        "Tu as déjà accepté le règlement." : `Tu as déjà le rôle **${role.name}**.`, ...quiet});
      await member.roles.add(id, "Rôle choisi via le panneau MXRP");
      await interaction.editReply({content: panel.acceptance ? "Règlement accepté. Les salons membres sont maintenant accessibles." :
        `Rôle **${role.name}** ajouté.`, ...quiet});
    } catch (error) {
      console.error("Attribution de rôle MXRP", error.code || error.name);
      if (interaction.deferred) await interaction.editReply("MXRP n’a pas pu attribuer ce rôle.").catch(() => {});
    }
  });
  return {status, publish, list, retireTemplate, remove};
}

module.exports = {registerSelfRoles, roleRestriction};
