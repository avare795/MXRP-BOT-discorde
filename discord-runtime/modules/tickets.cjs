const {explicitMentions} = require("./message-mentions.cjs");
const {randomBytes} = require("node:crypto");
const {join} = require("node:path");
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Events, InteractionContextType,
  MessageFlags, ModalBuilder, OverwriteType, PermissionFlagsBits, SlashCommandBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} = require("discord.js");

const P = PermissionFlagsBits;
const quiet = {allowedMentions: {parse: []}};
const snowflake = /^\d{16,22}$/;
const maxOpenTickets = 3;
const panelCommand = new SlashCommandBuilder()
  .setName("tickets")
  .setDescription("Créer le panneau de support")
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(null)
  .addSubcommand(sub => sub.setName("panneau").setDescription("Configurer et publier un panneau de tickets")
    .addChannelOption(option => option.setName("salon").setDescription("Salon où afficher le panneau")
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
    .addChannelOption(option => option.setName("categorie").setDescription("Catégorie des tickets actifs")
      .addChannelTypes(ChannelType.GuildCategory).setRequired(true))
    .addChannelOption(option => option.setName("archives").setDescription("Catégorie des tickets sauvegardés")
      .addChannelTypes(ChannelType.GuildCategory).setRequired(true))
    .addRoleOption(option => option.setName("staff").setDescription("Rôle autorisé à gérer les tickets").setRequired(true))
    .addStringOption(option => option.setName("mode").setDescription("Ouvrir avec un bouton ou un menu de motifs")
      .addChoices({name: "Bouton simple", value: "button"}, {name: "Menu de motifs", value: "menu"})));

function field(id, label, max, style = TextInputStyle.Paragraph) {
  return new ActionRowBuilder().addComponents(new TextInputBuilder()
    .setCustomId(id).setLabel(label).setStyle(style).setMaxLength(max).setRequired(true));
}

async function reply(interaction, content) {
  if (interaction.deferred) return interaction.editReply({content, ...quiet});
  return interaction.reply({content, flags: MessageFlags.Ephemeral, ...quiet});
}

function controls(ticket) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("mx-ticket:claim").setLabel("Prendre").setEmoji("🙋")
      .setStyle(ButtonStyle.Primary).setDisabled(Boolean(ticket.assignee) || ticket.status !== "open"),
    new ButtonBuilder().setCustomId("mx-ticket:close").setLabel("Fermer").setEmoji("🔒")
      .setStyle(ButtonStyle.Secondary).setDisabled(ticket.status !== "open"),
    new ButtonBuilder().setCustomId("mx-ticket:archive").setLabel("Archiver").setEmoji("📁")
      .setStyle(ButtonStyle.Success).setDisabled(ticket.status === "archived"),
    new ButtonBuilder().setCustomId("mx-ticket:delete").setLabel("Supprimer").setEmoji("🗑️").setStyle(ButtonStyle.Danger),
  );
}

function ticketMessage(ticket) {
  const [status, color] = {open: ["🟢 Ouvert", 0x57c98f], closed: ["🔒 Fermé", 0xe0a93b],
    archived: ["📁 Archivé", 0x8a97a8]}[ticket.status];
  return {
    content: "",
    embeds: [{
      title: `🎫 ${ticket.label}`.slice(0, 256), color, description: ticket.reason,
      fields: [
        {name: "Demandeur", value: `<@${ticket.owner}>`, inline: true},
        {name: "État", value: status, inline: true},
        {name: "Pris en charge par", value: ticket.assignee ? `<@${ticket.assignee}>` : "En attente du staff", inline: true},
      ],
    }],
    components: [controls(ticket)],
    ...quiet,
  };
}

function staffMember(interaction, ticket) {
  const roles = interaction.member?.roles;
  return (!ticket.adminRoles && interaction.memberPermissions?.has(P.ManageGuild))
    || adminIds(ticket).some(id => roles?.cache?.has(id) || (Array.isArray(roles) && roles.includes(id)));
}

function adminIds(settings) {
  return settings.adminRoles ?? (settings.staff ? [settings.staff] : []);
}

function panelError(message) {
  return Object.assign(new Error(message), {publicMessage: message});
}

function viewerIds(values, label) {
  if (values === undefined) return [];
  if (!Array.isArray(values) || values.length > 10 || values.some(id => typeof id !== "string" || !snowflake.test(id))) {
    throw panelError(`Choisis au maximum 10 ${label} avec des identifiants Discord valides.`);
  }
  return [...new Set(values)];
}

function registerTickets(client, {read, save, directory, canUse = () => false}) {
  const file = join(directory, "tickets.json");
  const state = read(file, {panels: {}, tickets: {}});
  state.availability ??= {};
  const drafts = new Map();
  const active = new Set();
  const persist = () => save(file, state);
  const unavailable = "Les ouvertures de tickets sont temporairement en pause. Réessaie plus tard.";

  function availability(guildId) {
    return {paused: state.availability[guildId] === true};
  }

  function setAvailability(guildId, paused) {
    state.availability[guildId] = paused;
    persist();
    return availability(guildId);
  }

  async function panelForm(interaction) {
    if (!canUse(interaction)) {
      return reply(interaction, "Cette commande est réservée aux membres autorisés.");
    }
    const channel = interaction.options.getChannel("salon", true);
    const category = interaction.options.getChannel("categorie", true);
    const archive = interaction.options.getChannel("archives", true);
    const staff = interaction.options.getRole("staff", true);
    const mode = interaction.options.getString("mode") || "menu";
    if (category.id === archive.id || staff.id === interaction.guildId) {
      return reply(interaction, "Choisis deux catégories différentes et un rôle staff autre que @everyone.");
    }
    for (const [id, draft] of drafts) if (draft.expires <= Date.now()) drafts.delete(id);
    const id = randomBytes(10).toString("hex");
    drafts.set(id, {
      guild: interaction.guildId, author: interaction.user.id,
      channel: channel.id, category: category.id, archive: archive.id, staff: staff.id,
      mode,
      expires: Date.now() + 15 * 60_000,
    });
    const modal = new ModalBuilder().setCustomId(`mx-ticket:panel:${id}`).setTitle("Créer le panneau de tickets")
      .addComponents(field("message", "Ton message", 1800));
    if (mode === "menu") modal.addComponents(field("motifs", "Motifs — un par ligne", 1600));
    return interaction.showModal(modal);
  }

  async function publishSetup(guild, draft) {
    const templateKey = typeof draft.templateKey === "string" && /^[a-z0-9-]{1,40}$/.test(draft.templateKey) ? draft.templateKey : "";
    if (templateKey && !draft.panel) {
      const match = Object.entries(state.panels).find(([, panel]) =>
        panel.templateKey === templateKey && panel.guild === guild.id && panel.channel === draft.channel);
      if (match) draft = {...draft, panel: match[0]};
    }
    const message = typeof draft.message === "string" ? draft.message.trim() : "";
    const mode = draft.mode ?? "menu";
    if (!["button", "menu"].includes(mode)) throw panelError("Choisis un mode d’ouverture des tickets.");
    const lines = typeof draft.motifs === "string" ? draft.motifs.split(/\r?\n/) : [];
    const labels = mode === "menu" ? [...new Set(lines.map(line => line.trim()).filter(Boolean))] : [];
    if (!message || message.length > 1800) {
      throw panelError("Saisis un message de 1 800 caractères maximum.");
    }
    if (mode === "menu" && (labels.length < 1 || labels.length > 25 || labels.some(label => label.length > 80))) {
      throw panelError("Saisis entre 1 et 25 motifs différents, de 80 caractères maximum chacun.");
    }
    const adminRoles = viewerIds(adminIds(draft), "rôles admin");
    if (draft.category === draft.archive || !adminRoles.length || adminRoles.includes(guild.id)) {
      throw panelError("Choisis deux catégories différentes et au moins un rôle admin autre que @everyone.");
    }
    const prior = draft.panel ? state.panels[draft.panel] : null;
    if (draft.panel && (!prior?.messageId || prior.guild !== guild.id || prior.channel !== draft.channel)) {
      throw panelError("Choisis un panneau existant dans son salon d’origine.");
    }
    if (draft.motifRoles !== undefined && (!Array.isArray(draft.motifRoles) || draft.motifRoles.length !== labels.length)) {
      throw panelError("Les rôles par motif ne correspondent pas aux choix du panneau.");
    }
    const motifRoles = labels.map((_, index) => viewerIds(draft.motifRoles?.[index], "rôles par motif")
      .filter(id => !adminRoles.includes(id)));
    if (motifRoles.some(ids => ids.includes(guild.id))) throw panelError("@everyone ne peut pas avoir accès aux tickets.");
    const [channel, category, archive, bot, guildRoles] = await Promise.all([
      guild.channels.fetch(draft.channel), guild.channels.fetch(draft.category), guild.channels.fetch(draft.archive),
      guild.members.fetchMe(), guild.roles.fetch(),
    ]);
    if (!channel?.isSendable() || ![category, archive].every(item => item?.type === ChannelType.GuildCategory)) {
      throw panelError("Le salon ou les catégories ne sont plus disponibles.");
    }
    if ([...adminRoles, ...motifRoles.flat()].some(id => !guildRoles.has(id))) throw panelError("Un des rôles n’existe plus.");
    if (!channel.permissionsFor(bot).has([P.ViewChannel, P.SendMessages])) {
      throw panelError("MXRP doit pouvoir voir le salon du panneau et y envoyer des messages.");
    }
    if (![category, archive].every(item => item.permissionsFor(bot).has([P.ViewChannel, P.ManageChannels, P.ManageRoles]))) {
      throw panelError("Dans les deux catégories, autorise MXRP à voir les salons, gérer les salons et gérer les permissions.");
    }
    const id = prior ? draft.panel : randomBytes(10).toString("hex");
    const revision = randomBytes(5).toString("hex");
    const opener = mode === "button"
      ? new ButtonBuilder().setCustomId(`mx-ticket:direct:${id}`).setLabel("Ouvrir un ticket").setStyle(ButtonStyle.Primary)
      : new StringSelectMenuBuilder().setCustomId(`mx-ticket:open:${id}:${revision}`)
        .setPlaceholder("Choisis un motif")
        .addOptions(labels.map((label, index) => ({label, value: String(index)})));
    const payload = {content: message, components: [new ActionRowBuilder().addComponents(opener)], allowedMentions: prior ? quiet.allowedMentions : explicitMentions(message)};
    let sent;
    try {
      sent = prior ? await channel.messages.edit(prior.messageId, payload) : await channel.send(payload);
    } catch (error) {
      if (error.code === 10008 && prior && templateKey) {
        delete state.panels[id];
        persist();
        return publishSetup(guild, {...draft, panel: ""});
      }
      if (error.code === 10008 && prior) throw panelError("Le panneau a été supprimé dans Discord. Sélectionne Nouveau panneau pour le republier.");
      if ([50001, 50013].includes(error.code)) throw panelError("Discord refuse la publication. Vérifie les permissions de MXRP dans le salon et ses catégories.");
      throw error;
    }
    state.panels[id] = {guild: guild.id, category: category.id, archive: archive.id, adminRoles,
      labels, mode, revision, channel: channel.id, messageId: sent.id, message, url: sent.url, motifRoles,
      templateKey: templateKey || prior?.templateKey || ""};
    persist();
    return {id, url: sent.url, channel: channel.id};
  }

  async function removePanel(guild, id) {
    const panel = typeof id === "string" && /^[a-f0-9]{20}$/.test(id) ? state.panels[id] : null;
    if (!panel?.messageId || panel.guild !== guild.id) throw panelError("Ce panneau de tickets est introuvable.");
    try {
      const channel = await guild.channels.fetch(panel.channel);
      const message = await channel.messages.fetch(panel.messageId);
      if (message.author.id !== client.user.id) throw panelError("Ce message n’appartient pas à ce bot.");
      await message.delete();
    } catch (error) {
      if (error.code !== 10003 && error.code !== 10008) {
        if ([50001, 50013].includes(error.code)) throw panelError("Discord refuse la suppression. Vérifie l’accès du bot au salon du panneau.");
        throw error;
      }
    }
    delete state.panels[id];
    persist();
    return panels(guild.id);
  }

  async function publishPanel(interaction, id) {
    const draft = drafts.get(id);
    if (!draft || draft.expires <= Date.now() || draft.author !== interaction.user.id || draft.guild !== interaction.guildId ||
        !canUse(interaction)) {
      return reply(interaction, "Ce formulaire a expiré. Relance /tickets panneau.");
    }
    await interaction.deferReply({flags: MessageFlags.Ephemeral});
    drafts.delete(id);
    const {url, channel} = await publishSetup(interaction.guild, {
      ...draft, message: interaction.fields.getTextInputValue("message"),
      motifs: draft.mode === "menu" ? interaction.fields.getTextInputValue("motifs") : "",
    });
    return reply(interaction, `Panneau publié dans <#${channel}>.\n${url}`);
  }

  async function askReason(interaction, id, revision) {
    const panel = state.panels[id];
    const value = interaction.values[0];
    if (panel?.guild !== interaction.guildId || panel.mode === "button" || panel.revision !== revision
        || !/^\d{1,2}$/.test(value) || !panel.labels[value]) {
      return reply(interaction, "Ce panneau est indisponible.");
    }
    if (availability(interaction.guildId).paused) return reply(interaction, unavailable);
    return interaction.showModal(new ModalBuilder().setCustomId(`mx-ticket:reason:${id}:${value}${revision ? `:${revision}` : ""}`).setTitle("Ouvrir un ticket")
      .addComponents(field("reason", "Décris ta demande", 1000)));
  }

  async function openTicket(interaction, id, option, direct = false, revision) {
    const panel = state.panels[id];
    const label = direct ? "Demande de support" : panel?.labels[option];
    const reason = direct ? "Décris ta demande dans ce salon." : interaction.fields.getTextInputValue("reason").trim();
    if (panel?.guild !== interaction.guildId || (panel.mode === "button") !== direct || !label || !reason
        || (!direct && (!/^\d{1,2}$/.test(option) || panel.revision !== revision))) {
      return reply(interaction, "Ce panneau est indisponible ou les informations du ticket sont incomplètes.");
    }
    if (availability(interaction.guildId).paused) return reply(interaction, unavailable);
    const guild = interaction.guild;
    const owner = interaction.user.id;
    const key = `${guild.id}:${owner}`;
    const opened = Object.entries(state.tickets).filter(([id, ticket]) => ticket.guild === guild.id
      && ticket.owner === owner && ticket.status === "open" && guild.channels.cache.has(id));
    if (opened.length >= maxOpenTickets) {
      return reply(interaction, `Tu as déjà ${opened.length} tickets ouverts : ${opened.map(([id]) => `<#${id}>`).join(", ")}. Ferme-en un avant d’en ouvrir un autre.`);
    }
    if (active.has(key)) return reply(interaction, "Un ticket est déjà en cours de création pour toi.");
    active.add(key);
    try {
      await interaction.deferReply({flags: MessageFlags.Ephemeral});
      const [category, guildRoles, bot] = await Promise.all([guild.channels.fetch(panel.category), guild.roles.fetch(), guild.members.fetchMe()]);
      const admins = adminIds(panel).filter(id => id !== guild.id && guildRoles.has(id));
      if (category?.type !== ChannelType.GuildCategory || !admins.length) {
        return reply(interaction, "La catégorie ou les rôles admin ne sont plus disponibles.");
      }
      if (!category.permissionsFor(bot)?.has([P.ViewChannel, P.ManageChannels, P.ManageRoles]))
        return reply(interaction, "MXRP doit pouvoir voir la catégorie des tickets, gérer les salons et gérer les permissions.");
      if (category.children?.cache.size >= 50)
        return reply(interaction, "La catégorie des tickets est pleine. Le staff doit archiver des tickets.");
      const readOnly = [P.ViewChannel, P.ReadMessageHistory];
      const writing = [P.SendMessages, P.SendMessagesInThreads];
      const basic = [...readOnly, ...writing, P.AttachFiles, P.EmbedLinks];
      const readers = panel.motifRoles ? (direct ? [] : panel.motifRoles[option] || []) : panel.viewerRoles || [];
      const extraRoles = readers.filter(id => id !== guild.id && !admins.includes(id) && guildRoles.has(id));
      const extraUsers = (panel.viewerUsers || []).filter(id => id !== owner && id !== client.user.id);
      const extraMembers = await Promise.all(extraUsers.map(id => guild.members.fetch(id).catch(cause => {
        if (cause.code === 10007) return null;
        throw cause;
      })));
      if (availability(guild.id).paused) return reply(interaction, unavailable);
      if (state.panels[id] !== panel) return reply(interaction, "Le panneau a changé. Ouvre de nouveau le ticket depuis Discord.");
      const channel = await guild.channels.create({
        name: `ticket-${owner.slice(-5)}-${randomBytes(2).toString("hex")}`,
        type: ChannelType.GuildText,
        parent: category.id,
        topic: `Ticket MXRP · demandeur ${owner}`,
        permissionOverwrites: [
          {id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [P.ViewChannel, ...writing]},
          ...admins.map(id => ({id, type: OverwriteType.Role, allow: basic})),
          {id: owner, type: OverwriteType.Member, allow: basic},
          {id: client.user.id, type: OverwriteType.Member, allow: basic},
          ...extraRoles.map(id => ({id, type: OverwriteType.Role, allow: readOnly})),
          ...extraMembers.filter(Boolean).map(member => ({id: member.id, type: OverwriteType.Member, allow: readOnly})),
        ],
      });
      const ticket = {guild: guild.id, owner, adminRoles: admins, archive: panel.archive,
        label, reason, status: "open", assignee: null};
      state.tickets[channel.id] = ticket;
      persist();
      try {
        await channel.send(ticketMessage(ticket));
      } catch (error) {
        console.error("Fiche du ticket non publiée", error.code || error.name);
        return reply(interaction, `Salon créé : <#${channel.id}>. La fiche du ticket n’a pas pu être publiée.`);
      }
      return reply(interaction, `Ton ticket est ouvert dans <#${channel.id}>.`);
    } finally {
      active.delete(key);
    }
  }

  async function handleButton(interaction, action, confirmation) {
    const id = interaction.channelId;
    const ticket = state.tickets[id];
    const ownerClosing = action === "close" && ticket?.owner === interaction.user.id;
    if (ticket?.guild !== interaction.guildId || (!ownerClosing && !staffMember(interaction, ticket))) {
      return reply(interaction, "Ce bouton est réservé au staff de ce ticket.");
    }
    if (action === "delete") {
      const yes = new ButtonBuilder().setCustomId(`mx-ticket:confirm:${interaction.user.id}`)
        .setLabel("Supprimer définitivement").setStyle(ButtonStyle.Danger);
      return interaction.reply({
        content: "Supprimer ce salon et ses messages définitivement ?",
        components: [new ActionRowBuilder().addComponents(yes)],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (action === "confirm" && confirmation !== interaction.user.id) return reply(interaction, "Cette confirmation ne t’appartient pas.");
    if (active.has(id)) return reply(interaction, "Une autre action est en cours sur ce ticket.");
    active.add(id);
    try {
      await interaction.deferReply({flags: MessageFlags.Ephemeral});
      if (action === "claim" && ticket.status === "open" && !ticket.assignee) {
        ticket.assignee = interaction.user.id;
      } else if (action === "close" && ticket.status === "open") {
        await interaction.channel.permissionOverwrites.edit(ticket.owner,
          {SendMessages: false, SendMessagesInThreads: false}, {type: OverwriteType.Member});
        ticket.status = "closed";
      } else if (action === "archive" && ticket.status !== "archived") {
        const category = await interaction.guild.channels.fetch(ticket.archive);
        if (category?.type !== ChannelType.GuildCategory) return reply(interaction, "La catégorie d’archives est introuvable.");
        await interaction.channel.permissionOverwrites.edit(ticket.owner,
          {ViewChannel: false, SendMessages: false, SendMessagesInThreads: false}, {type: OverwriteType.Member});
        await interaction.channel.setParent(category.id, {lockPermissions: false});
        ticket.status = "archived";
      } else if (action === "confirm") {
        await interaction.channel.delete("Suppression de ticket confirmée par le staff");
        delete state.tickets[id];
        persist();
        return;
      } else {
        return reply(interaction, "Cette action n’est plus disponible sur ce ticket.");
      }
      persist();
      await interaction.message.edit(ticketMessage(ticket)).catch(error => {
        console.error("Fiche du ticket non actualisée", error.code || error.name);
      });
      const confirmations = {claim: "Ticket pris en charge.", close: "Ticket fermé. Le demandeur peut encore lire le salon.",
        archive: "Ticket archivé. Le salon a été déplacé et l’accès du demandeur retiré."};
      return reply(interaction, confirmations[action]);
    } finally {
      active.delete(id);
    }
  }

  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.inGuild()) return;
    const command = interaction.isChatInputCommand() && interaction.commandName === "tickets";
    const component = interaction.customId?.startsWith("mx-ticket:");
    if (!command && !component) return;
    try {
      if (command) return await panelForm(interaction);
      const [, action, id, option, revision] = interaction.customId.split(":");
      if (interaction.isStringSelectMenu() && action === "open") return await askReason(interaction, id, option);
      if (interaction.isModalSubmit() && action === "panel") return await publishPanel(interaction, id);
      if (interaction.isModalSubmit() && action === "reason") return await openTicket(interaction, id, option, false, revision);
      if (interaction.isButton() && action === "direct") return await openTicket(interaction, id, null, true);
      if (interaction.isButton()) return await handleButton(interaction, action, id);
    } catch (error) {
      console.error("Action de ticket en échec", error.code || error.name);
      if (!interaction.replied) {
        await reply(interaction, error.publicMessage || "Action impossible. Vérifie les permissions de MXRP et la place disponible dans la catégorie.").catch(() => {});
      }
    }
  });
  client.on(Events.ChannelDelete, channel => {
    if (!state.tickets[channel.id]) return;
    delete state.tickets[channel.id];
    persist();
  });

  function panels(guildId) {
    return Object.entries(state.panels).filter(([, panel]) => panel.guild === guildId && panel.messageId)
      .map(([id, panel]) => ({id, channel: panel.channel, category: panel.category, archive: panel.archive,
        adminRoles: adminIds(panel), message: panel.message, mode: panel.mode || "menu", motifs: panel.labels.join("\n"),
        motifRoles: panel.motifRoles || [], url: panel.url}));
  }

  return {command: panelCommand.toJSON(), publishSetup, panels, availability, setAvailability, removePanel};
}

module.exports = {registerTickets};
