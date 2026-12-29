const {randomBytes} = require("node:crypto");
const http = require("node:http");
const {join} = require("node:path");
const {
  ChannelType, Events, InteractionContextType, MessageFlags, PermissionFlagsBits: P,
  SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
} = require("discord.js");
const {sections, eachLine} = require("./discord-settings-fields.cjs");

const command = new SlashCommandBuilder().setName("configurer")
  .setDescription("Ouvrir les réglages MXRP de ce serveur")
  .setContexts(InteractionContextType.Guild).setDefaultMemberPermissions(null)
  .addAttachmentOption(option => option.setName("image").setDescription("Image ou GIF pour la publication d’un message"));
const tag = "mx-config:";
const lifetime = 12 * 60_000;
const quiet = {allowedMentions: {parse: []}};
const note = message => Object.assign(new Error(message), {publicMessage: message});
const cut = (value, max = 100) => String(value || "").slice(0, max);
const row = (...components) => ({type: 1, components});
const menu = (id, placeholder, options) => row({type: 3, custom_id: id, placeholder,
  options: options.map(({value, label, description, emoji}) => ({value, ...(emoji ? {emoji: {name: emoji}} : {}), label: cut(label) || "Sans titre", ...(description ? {description: cut(description)} : {})}))});
const button = (id, label, style = 2, disabled = false) => ({type: 2, custom_id: id, label, style, disabled});
const selectTypes = {user: 5, role: 6, channel: 8};
const messageTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread];
const channelLink = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/channels\/(\d{16,22})\/(\d{16,22})\/?$/i;
const imageMimes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const maxImage = 8 * 1024 * 1024;

function bridge(socketPath, guild, section, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : "";
    const path = `/guild/${guild}${section ? "/" + section : ""}`;
    const request = http.request({socketPath, path, method: body ? "POST" : "GET",
      headers: body ? {"Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload)} : {}}, response => {
      let data = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { data += chunk; });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const json = JSON.parse(data);
          if (response.statusCode >= 400) throw note(json.error || "MXRP a refusé ces réglages.");
          resolve(json);
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(30_000, () => request.destroy(new Error("Configuration timeout")));
    request.on("error", reject);
    request.end(payload);
  });
}

function readField(draft, field) {
  if (field.key.startsWith("motive:")) {
    const label = eachLine(draft.motifs)[Number(field.key.slice(7))];
    return Object.hasOwn(draft.byMotive, label) ? draft.byMotive[label] : [];
  }
  return field.key.split(".").reduce((parent, key) => parent?.[key], draft);
}

function writeField(draft, field, value) {
  if (field.key.startsWith("motive:")) {
    const label = eachLine(draft.motifs)[Number(field.key.slice(7))];
    Object.defineProperty(draft.byMotive, label, {value, enumerable: true, configurable: true, writable: true});
    return;
  }
  const parts = field.key.split(".");
  const last = parts.pop();
  const parent = parts.reduce((object, key) => object[key] ||= {}, draft);
  parent[last] = value;
}

function summary(field, value) {
  if (field.type === "bool") return value ? "Activé" : "Désactivé";
  if (Array.isArray(value)) return `${value.length} sélection(s)`;
  if (field.type === "select") return field.options.find(option => option.value === value)?.label || "À choisir";
  return value === "" || value == null ? "À renseigner" : selectTypes[field.type] ? "Sélectionné" : cut(value, 80);
}

async function prepareTargets(client, session, interaction, canUse) {
  const {guild, actor, draft} = session;
  const targets = new Map(draft.channels.map(id => [id, guild]));
  for (const link of eachLine(draft.extra)) {
    const match = link.match(channelLink);
    if (!match) throw note("Ajoute un lien Discord de salon valide par ligne dans Autres destinations.");
    targets.set(match[2], match[1]);
  }
  if (!targets.size) throw note("Sélectionne au moins un salon de destination.");
  const destinations = [];
  for (const [channelId, guildId] of targets) {
    const server = client.guilds.cache.get(guildId);
    if (!server?.available) throw note("MXRP doit être présent dans chaque serveur de destination.");
    const [channel, member, bot] = await Promise.all([server.channels.fetch(channelId),
      server.members.fetch({user: actor, force: true}).catch(() => null), server.members.fetchMe()]);
    if (!channel?.isSendable() || !messageTypes.includes(channel.type) || channel.guildId !== guildId) throw note("Une destination ne correspond pas à un salon textuel ou à un fil.");
    const send = channel.isThread() ? P.SendMessagesInThreads : P.SendMessages;
    if (!member || !canUse(interaction, member, server) || !channel.permissionsFor(member)?.has([P.ViewChannel, send])) {
      throw note("Tu dois pouvoir gérer chaque serveur choisi et écrire dans les salons de destination.");
    }
    const required = [P.ViewChannel, send];
    if (session.file) required.push(P.AttachFiles);
    if (draft.image) required.push(P.EmbedLinks);
    if (!channel.permissionsFor(bot)?.has(required)) throw note(`MXRP n’a pas les permissions de publication dans #${channel.name}.`);
    destinations.push(channel);
  }
  return destinations;
}

async function loadAttachment(file) {
  if (!file) return undefined;
  const url = new URL(file.url);
  if (!["https://cdn.discordapp.com", "https://media.discordapp.net"].includes(url.origin)
      || !url.pathname.startsWith("/attachments/") || !imageMimes.has(file.contentType) || file.size > maxImage) {
    throw note("Choisis une image PNG, JPEG, GIF ou WebP de 8 Mo maximum.");
  }
  const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(10_000)});
  if (!response.ok) throw note("La pièce jointe Discord a expiré. Relance /configurer avec ton image.");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxImage) throw note("La pièce jointe dépasse 8 Mo.");
    chunks.push(chunk);
  }
  return {attachment: Buffer.concat(chunks), name: file.name};
}

async function publishMessage(client, session, interaction, canUse) {
  const draft = session.draft;
  const content = draft.content.trim();
  const image = draft.image.trim();
  if (!content && !image && !session.file) throw note("Écris un message ou ajoute une image.");
  if (image) {
    const url = URL.canParse(image) ? new URL(image) : null;
    if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) throw note("Indique un lien HTTP ou HTTPS valide pour l’image.");
  }
  const destinations = await prepareTargets(client, session, interaction, canUse);
  const file = await loadAttachment(session.file);
  const successes = [];
  const failed = [];
  for (const channel of destinations) {
    const primary = channel.guildId === session.guild;
    const allowedMentions = draft.notify && primary ? {parse: [], users: [...new Set(Array.from(content.matchAll(/<@!?(\d{16,22})>/g), m => m[1]))].slice(0, 100),
      roles: [...new Set(Array.from(content.matchAll(/<@&(\d{16,22})>/g), m => m[1]))].slice(0, 100)} : quiet.allowedMentions;
    if (draft.notify && primary && /(?<!\w)@everyone\b/.test(content)) allowedMentions.parse.push("everyone");
    try {
      const sent = await channel.send({content: content ? content.replace(/@here\b/g, "@\u200bhere") : undefined,
        files: file ? [file] : [], embeds: image ? [{image: {url: image}}] : [], allowedMentions});
      successes.push(`[#${cut(channel.name, 40)}](${sent.url})`);
    } catch (error) {
      failed.push("#" + cut(channel.name, 40));
      console.warn("Publication Discord MXRP", channel.guildId, channel.id, error.code || error.name);
    }
  }
  return cut([successes.length ? `${successes.length} publication(s) · ${successes.join(", ")}` : "Aucune publication confirmée.",
    failed.length ? `Échec dans ${failed.length} salon(s) · ${failed.join(", ")}` : ""].filter(Boolean).join("\n"), 1750);
}

function registerDiscordSettings(client, directory, canUse) {
  const socket = join(directory, "config.sock");
  const sessions = new Map();
  const locks = new Map();
  const ui = (session, action) => tag + session.id + ":" + action;
  const spec = session => sections[session.section];
  const fields = session => spec(session).fields(session.draft, session.state);
  const update = (interaction, content, components) => interaction.editReply({content, components, ...quiet});

  function sectionState(entry, state) {
    if (!state || entry.entities) return entry.hint;
    try {
      const {enabled, paused} = entry.load(state);
      if (typeof paused === "boolean") return `${paused ? "En pause" : "Ouverte"} · ${entry.hint}`;
      return typeof enabled === "boolean" ? `${enabled ? "Activé" : "Désactivé"} · ${entry.hint}` : entry.hint;
    } catch { return entry.hint; }
  }

  async function home(session, interaction, message = "") {
    session.section = "";
    session.draft = null;
    session.confirm = null;
    const state = await bridge(socket, session.guild).catch(() => null);
    return update(interaction, [message, "## ⚙️ Réglages MXRP", "Choisis une fonction dans la liste. Tu es seul à voir ce menu, il expire après 12 minutes sans action."].filter(Boolean).join("\n"),
      [menu(ui(session, "section"), "Choisir une fonction", Object.entries(sections).map(([value, entry]) => ({
        value, label: entry.title, emoji: entry.emoji, description: sectionState(entry, state),
      })))]);
  }

  function entityPage(session, interaction, page) {
    const section = spec(session);
    const options = section.entities(session.state);
    const pages = Math.max(1, Math.ceil(options.length / 24));
    page = Math.max(0, Math.min(page, pages - 1));
    return update(interaction, `## ${section.emoji} ${section.title}\nChoisis un élément à modifier ou crée-en un.\nPage ${page + 1}/${pages}`,
      [menu(ui(session, "entity"), "Choisir un élément", [{label: "Ajouter un nouvel élément", value: "new"}, ...options.slice(page * 24, page * 24 + 24)]),
        row(button(ui(session, `entities:${page - 1}`), "Précédent", 2, page === 0),
          button(ui(session, `entities:${page + 1}`), "Suivant", 2, page + 1 >= pages), button(ui(session, "home"), "Menu"))]);
  }

  function openDraft(session, interaction, entity) {
    session.entity = entity;
    session.draft = spec(session).load(session.state, entity);
    session.original = JSON.stringify(session.draft);
    session.page = 0;
    session.revision = randomBytes(4).toString("hex");
    return editor(session, interaction);
  }

  function editor(session, interaction, status = "") {
    const section = spec(session);
    const list = fields(session);
    const total = Math.max(1, Math.ceil(list.length / 20));
    session.page = Math.max(0, Math.min(total - 1, session.page));
    const page = session.page;
    const components = [];
    if (list.length) components.push(menu(ui(session, "field"), "Choisir un réglage à modifier",
      list.slice(page * 20, page * 20 + 20).map((field, i) => ({
        label: field.label, value: String(page * 20 + i), description: summary(field, readField(session.draft, field)),
      }))));
    if (total > 1) components.push(row(button(ui(session, `page:${page - 1}`), "Précédent", 2, page === 0),
      button(ui(session, `page:${page + 1}`), "Suivant", 2, page + 1 >= total)));
    const actions = [button(ui(session, section.entities ? "entities:0" : "home"), "Retour")];
    if (section.remove?.(session.draft)) actions.push(button(ui(session, "review:remove"), "Retirer", 4));
    if (list.length && !section.readOnly) actions.push(button(ui(session, "review:save"), section.saveLabel || "Enregistrer", 3));
    components.push(row(...actions));
    const content = [status, `## ${section.emoji} ${section.title}`, section.note, total > 1 ? `Page ${page + 1}/${total}` : "",
      section.readOnly ? session.draft.links.join("\n") || "Aucun panneau publié." : "",
      session.section === "message" && session.file ? `Pièce jointe · ${cut(session.file.name, 100)}` : "",
      list.length ? "Choisis un réglage dans la liste, puis enregistre." : ""].filter(Boolean).join("\n");
    return update(interaction, cut(content, 1800), components);
  }

  function startField(interaction, session, index, field) {
    const value = readField(session.draft, field);
    if (["text", "number"].includes(field.type)) {
      const input = new TextInputBuilder().setCustomId("value").setLabel(cut(field.label, 45))
        .setStyle(field.type === "number" ? TextInputStyle.Short : TextInputStyle.Paragraph)
        .setRequired(Boolean(field.required)).setMaxLength(field.max && field.type === "text" ? field.max : 12);
      if (value !== "" && value != null) input.setValue(cut(value, field.type === "text" ? field.max : 12));
      const modal = new ModalBuilder().setCustomId(ui(session, `value:${index}:${session.revision}`)).setTitle(cut(field.label, 45))
        .addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    return interaction.deferUpdate().then(() => picker(interaction, session, index, field, value));
  }

  function picker(interaction, session, index, field, value, append = false) {
    const id = ui(session, `${append ? "append" : "value"}:${index}`);
    let component;
    if (field.type === "select" || field.type === "bool") {
      component = menu(id, "Choisir une valeur", field.type === "bool"
        ? [{label: "Activer", value: "yes"}, {label: "Désactiver", value: "no"}] : field.options);
    } else {
      const max = Math.min(field.max || 1, 25);
      const selected = append ? [] : (field.multiple ? value || [] : value ? [value] : []).slice(0, max);
      component = row({type: selectTypes[field.type], custom_id: id, placeholder: cut(field.label, 150),
        min_values: 0, max_values: max, default_values: selected.map(id => ({id, type: field.type})),
        ...(field.types?.length ? {channel_types: field.types} : {})});
    }
    const back = [button(ui(session, "editor"), "Retour")];
    if (selectTypes[field.type]) back.push(button(ui(session, `reset:${index}`), "Vider la sélection"));
    if (field.multiple && field.max > 25 && !append) back.push(button(ui(session, `more:${index}`), "Ajouter d’autres"));
    return update(interaction, `**${field.label}**\nValeur actuelle · ${summary(field, value)}`, [component, row(...back)]);
  }

  async function saveDraft(interaction, session, remove) {
    const lock = `${session.guild}:${session.section}`;
    if (locks.has(lock)) throw note("Une modification est déjà en cours. Réessaie dans un instant.");
    locks.set(lock, session.id);
    try {
      const member = await interaction.guild.members.fetch({user: session.actor, force: true});
      if (!canUse(interaction, member)) throw note("Cette commande est réservée aux membres autorisés.");
      if (session.section === "message") return await home(session, interaction, await publishMessage(client, session, interaction, canUse));
      const section = spec(session);
      const current = await bridge(socket, session.guild);
      if (JSON.stringify(section.load(current, session.entity)) !== session.original) {
        session.state = current;
        return await home(session, interaction, "Ces réglages ont changé depuis l’ouverture. Rouvre la section pour charger la version actuelle.");
      }
      const payload = remove ? section.remove?.(session.draft) : section.payload?.(session.draft) || session.draft;
      if (!payload) throw note("Aucun élément à retirer.");
      await bridge(socket, session.guild, section.api || session.section, payload);
      if (remove || section.saveLabel || section.entities) {
        return await home(session, interaction, remove ? "Élément retiré." : "Action enregistrée.");
      }
      session.state = await bridge(socket, session.guild);
      session.draft = section.load(session.state, session.entity);
      session.original = JSON.stringify(session.draft);
      return await home(session, interaction, "Réglages enregistrés.");
    } finally {
      locks.delete(lock);
    }
  }

  async function interact(interaction) {
    const [id, action, argument, revision] = interaction.customId.slice(tag.length).split(":");
    const session = sessions.get(id);
    if (!session || session.expires < Date.now() || session.guild !== interaction.guildId || session.actor !== interaction.user.id
        || !canUse(interaction)) {
      return await interaction.reply({content: "Ce menu a expiré ou tu ne peux pas modifier ce serveur. Relance /configurer.", flags: MessageFlags.Ephemeral});
    }
    if (session.busy) return await interaction.reply({content: "Un réglage est déjà en cours.", flags: MessageFlags.Ephemeral});
    session.expires = Date.now() + lifetime;
    session.busy = true;
    try {
      if (action === "field" && session.draft && fields(session)[Number(interaction.values?.[0])]) {
        const index = Number(interaction.values[0]);
        return await startField(interaction, session, index, fields(session)[index]);
      }
      await interaction.deferUpdate();
      if (action === "home") return await home(session, interaction);
      if (action === "section") {
        const key = interaction.values?.[0];
        if (!Object.hasOwn(sections, key)) throw note("Choisis une fonction dans le menu.");
        session.state = await bridge(socket, session.guild);
        session.section = key;
        session.draft = null;
        return await (spec(session).entities ? entityPage(session, interaction, 0) : openDraft(session, interaction));
      }
      if (!session.section) return await home(session, interaction);
      if (action === "entities" && spec(session).entities) return await entityPage(session, interaction, Number(argument));
      if (action === "entity" && spec(session).entities) {
        const id = interaction.values?.[0];
        if (id !== "new" && !spec(session).entities(session.state).some(item => item.value === id)) throw note("Élément introuvable.");
        return await openDraft(session, interaction, id === "new" ? undefined : id);
      }
      if (!session.draft) return await home(session, interaction);
      if (action === "page") session.page = Number(argument);
      if (action === "review") {
        const remove = argument === "remove";
        if (remove ? !spec(session).remove?.(session.draft) : spec(session).readOnly || !fields(session).length) return await editor(session, interaction);
        const channels = session.section === "message" ? (await prepareTargets(client, session, interaction, canUse)).map(channel => `#${channel.name} (${channel.guild.name})`).join(", ")
          : session.draft.channel ? `<#${session.draft.channel}>` : "";
        session.confirm = argument;
        return await update(interaction, cut([`**${spec(session).title}**`, remove ? "Confirmer le retrait ?" : "Appliquer ces réglages ?", channels,
          session.section === "message" && session.draft.content ? `Texte · ${cut(session.draft.content, 350)}` : ""].filter(Boolean).join("\n"), 1700),
          [row(button(ui(session, `save:${argument}`), remove ? "Confirmer le retrait" : "Confirmer", remove ? 4 : 3), button(ui(session, "editor"), "Revenir aux réglages"))]);
      }
      if (action === "save" && session.confirm === argument) {
        session.confirm = null;
        return await saveDraft(interaction, session, argument === "remove");
      }
      session.confirm = null;
      const field = fields(session)[Number(argument)];
      if (field && ["value", "reset", "append", "more"].includes(action)) {
        const previous = readField(session.draft, field);
        if (action === "more") return await picker(interaction, session, Number(argument), field, previous, true);
        let value;
        if (action === "reset") value = field.multiple ? [] : "";
        else if (interaction.isModalSubmit()) {
          if (revision !== session.revision) return await editor(session, interaction, "Ce formulaire a expiré. Ouvre de nouveau le réglage.");
          const input = interaction.fields.getTextInputValue("value");
          value = field.type === "number" ? Number(input.trim()) : input;
          if (field.type === "number" && (!Number.isInteger(value) || value < field.min || value > field.max)) {
            return await editor(session, interaction, `Choisis un entier entre ${field.min} et ${field.max}.`);
          }
        } else if (field.type === "bool") value = interaction.values[0] === "yes";
        else if (!field.multiple) value = interaction.values[0] || "";
        else {
          const tail = action === "append" ? previous || [] : (previous || []).slice(25);
          value = [...new Set([...interaction.values, ...tail])].slice(0, field.max);
        }
        writeField(session.draft, field, value);
      }
      return await editor(session, interaction);
    } catch (error) {
      const message = error.publicMessage || "MXRP n’a pas pu appliquer ce réglage.";
      if (!error.publicMessage) console.warn("Réglages Discord MXRP", session.guild, error.code || error.name);
      if (!interaction.deferred && !interaction.replied) return await interaction.reply({content: message, flags: MessageFlags.Ephemeral}).catch(() => {});
      if (session.section && session.draft) return await editor(session, interaction, message).catch(() => {});
      return await home(session, interaction, message).catch(() => {});
    } finally {
      session.busy = false;
    }
  }

  client.on(Events.InteractionCreate, async interaction => {
    try {
      const fromCommand = interaction.isChatInputCommand() && interaction.commandName === "configurer";
      const fromPanel = interaction.isButton() && interaction.customId === "mxrp-staff-settings";
      if (fromCommand || fromPanel) {
        if (!interaction.inGuild() || !canUse(interaction)) {
          return await interaction.reply({content: "Cette commande est réservée aux membres autorisés.", flags: MessageFlags.Ephemeral});
        }
        const now = Date.now();
        for (const [id, session] of sessions) if (session.expires < now) sessions.delete(id);
        if (sessions.size >= 300) sessions.delete(sessions.keys().next().value);
        const session = {id: randomBytes(9).toString("hex"), guild: interaction.guildId, actor: interaction.user.id,
          expires: now + lifetime, file: fromCommand ? interaction.options.getAttachment("image") : null};
        sessions.set(session.id, session);
        await interaction.deferReply({flags: MessageFlags.Ephemeral});
        await home(session, interaction);
      } else if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && interaction.customId.startsWith(tag)) {
        await interact(interaction);
      }
    } catch (error) {
      console.warn("Menu Discord MXRP", error.code || error.name);
    }
  });
  return command.toJSON();
}

module.exports = {registerDiscordSettings};
