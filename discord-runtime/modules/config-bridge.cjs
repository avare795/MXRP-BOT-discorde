const {unlinkSync} = require("node:fs");
const {createServer} = require("node:http");
const {join} = require("node:path");
const {ChannelType, PermissionFlagsBits: P} = require("discord.js");
const {moduleKeys} = require("./server-logs.cjs");
const {resolveYouTubeAccount} = require("./social-notices.cjs");
const {roleRestriction} = require("./self-roles.cjs");

const idPattern = /^\d{16,22}$/;
const textTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

function error(message) {
  return Object.assign(new Error(message), {publicMessage: message});
}

function requireId(value, label) {
  if (typeof value !== "string" || !idPattern.test(value)) throw error(`Choisis ${label}.`);
  return value;
}

async function targetFor(guild, id) {
  const [channel, bot] = await Promise.all([
    guild.channels.fetch(requireId(id, "un salon"), {force: true}), guild.members.fetchMe({force: true}),
  ]);
  if (!channel || !textTypes.includes(channel.type)) throw error("Choisis un salon textuel ou d’annonces.");
  const permissions = channel.permissionsFor(bot);
  if (!permissions.has([P.ViewChannel, P.SendMessages])) {
    throw error("MXRP doit pouvoir voir ce salon et y envoyer des messages.");
  }
  return {channel, permissions};
}

async function listSettings(guild, configuration) {
  const [entries, roles, bot] = await Promise.all([guild.channels.fetch(), guild.roles.fetch(), guild.members.fetchMe()]);
  const channels = [...entries.values()].filter(Boolean);
  const option = entry => ({id: entry.id, name: entry.name});
  const order = (first, second) => first.name.localeCompare(second.name);
  return {
    name: guild.name,
    channels: channels.filter(channel => textTypes.includes(channel.type)).map(option).sort(order),
    honeypotChannels: channels.filter(channel => channel.type === ChannelType.GuildText).map(option).sort(order),
    automodChannels: channels.filter(channel => channel.isTextBased() || channel.type === ChannelType.GuildCategory
      || channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia)
      .map(channel => ({...option(channel), category: entries.get(channel.parentId)?.name || "",
        marker: channel.type === ChannelType.GuildCategory ? "▤" : "#"})).sort(order),
    sources: channels.filter(channel => [...textTypes, ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type))
      .map(channel => ({...option(channel), category: entries.get(channel.parentId)?.name || "", voice: !textTypes.includes(channel.type)}))
      .sort((first, second) => first.category.localeCompare(second.category) || order(first, second)),
    categories: channels.filter(channel => channel.type === ChannelType.GuildCategory).map(option).sort(order),
    voiceChannels: channels.filter(channel => channel.type === ChannelType.GuildVoice).map(option).sort(order),
    roles: [...roles.values()].filter(role => role.id !== guild.id)
      .map(role => ({...option(role), color: role.colors?.primaryColor ?? role.color ?? 0,
        selfRoleRestriction: roleRestriction(guild, role, bot)})).sort(order),
    ...configuration,
  };
}

async function normalizeLogs(guild, body) {
  const {enabled, defaultChannel = "", ignored = [], destinations} = body;
  if (typeof enabled !== "boolean" || !destinations || typeof destinations !== "object" || Array.isArray(destinations)) {
    throw error("Vérifie les réglages des logs.");
  }
  if (defaultChannel) requireId(defaultChannel, "un salon par défaut");
  if (!Array.isArray(ignored) || ignored.length > 500) throw error("La liste des salons ignorés est invalide.");
  const normalized = {};
  const targets = new Set(defaultChannel ? [defaultChannel] : []);
  for (const [key, value] of Object.entries(destinations)) {
    if (!moduleKeys.has(key) || typeof value?.enabled !== "boolean") throw error("Type de log invalide.");
    const channel = value.channel || "";
    if (channel) requireId(channel, "un salon de destination");
    if (enabled && value.enabled) {
      if (!channel && !defaultChannel) throw error("Choisis un salon pour chaque type activé, ou définis un salon par défaut.");
      if (channel) targets.add(channel);
    }
    normalized[key] = {enabled: value.enabled, channel};
  }
  if (enabled) {
    await Promise.all([...targets].map(id => targetFor(guild, id)));
    if (["moderation", "memberRoles"].some(key => normalized[key]?.enabled)) {
      const bot = await guild.members.fetchMe();
      if (!bot.permissions.has(P.ViewAuditLog)) throw error("MXRP doit avoir « Voir les logs du serveur » pour les logs de modération et de rôles des membres.");
    }
  }
  return {enabled, defaultChannel, ignored: [...new Set(ignored.map(id => requireId(id, "un salon à ignorer")))], destinations: normalized};
}

function startConfigBridge(client, panelDirectory, actions) {
  const socket = join(panelDirectory, "config.sock");
  try { unlinkSync(socket); } catch (cause) {
    if (cause.code !== "ENOENT") throw cause;
  }
  const server = createServer(async (request, response) => {
    const send = (status, body) => {
      const data = JSON.stringify(body);
      response.writeHead(status, {"Content-Type": "application/json", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(data)});
      response.end(data);
    };
    try {
      if (request.method === "GET" && request.url === "/health") return send(200, {ready: true});
      const route = request.url.match(/^\/guild\/(\d{16,22})(?:\/(ready|releases|roadmap|tickets|members|logs|social|self-roles|honeypot|automod|stats|temp-voice|giveaways))?$/);
      if (!route) return send(404, {error: "Configuration introuvable."});
      const [, id, section] = route;
      const guild = client.guilds.cache.get(id);
      if (!guild?.available) return send(404, {error: "MXRP est indisponible sur ce serveur."});
      if (request.method === "GET" && section === "giveaways") return send(200, actions.giveawayList(guild));
      if (request.method === "GET" && section === "ready") return send(200, {ready: true});
      if (request.method === "GET" && section === "members") return send(200, actions.memberStatus(id));
      if (request.method === "GET" && !section) return send(200, await listSettings(guild, await actions.status(id)));
      if (request.method !== "POST" || !section) return send(405, {error: "Commande invalide."});
      const bytes = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > (section === "automod" ? 160_000 : 24_576)) return send(413, {error: "Ce formulaire est trop long."});
        bytes.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(bytes).toString("utf8"));
      if (!body || typeof body !== "object" || Array.isArray(body)) throw error("Formulaire invalide.");
      const logChange = label => actions.logConfiguration(id, "configuration", label, "Depuis le tableau de bord MXRP.");
      if (section === "giveaways") return send(200, await actions.giveawayConfigure(guild, body));
      if (section === "temp-voice") {
        const settings = await actions.tempVoice(guild, body);
        logChange("Vocaux temporaires configurés");
        return send(200, settings);
      }
      if (section === "stats") {
        const stats = await actions.stats(guild, body);
        const label = {remove: "Suivi d’un compteur arrêté", edit: "Compteur de statistiques modifié",
          "repair-team": "Compteurs Team reliés", refresh: ""}[body.action] ?? "Compteur de statistiques ajouté";
        if (label) logChange(label);
        return send(200, stats);
      }
      if (section === "automod") {
        const config = actions.automod(guild, body);
        logChange("Automodération configurée");
        return send(200, config);
      }
      if (section === "honeypot") {
        const config = await actions.honeypot(guild, body);
        logChange("Protection anti-spam configurée");
        return send(200, config);
      }
      if (section === "self-roles") {
        if (body.action === "retire-template") return send(200, await actions.retireTemplate(guild, body.templateKey));
        if (body.action === "remove") {
          const panels = await actions.removeSelfRolePanel(guild, requireId(body.panel, "un panneau de rôles"), body.confirmAcceptance === true);
          logChange("Panneau de rôles supprimé");
          return send(200, panels);
        }
        const {channel} = await targetFor(guild, body.channel);
        const panels = await actions.selfRoles(guild, channel, body);
        logChange(body.panel ? "Panneau de rôles modifié" : "Panneau de rôles publié");
        return send(200, panels);
      }
      if (section === "social") {
        if (body.action !== "remove") {
          await targetFor(guild, body.channel);
          if (body.platform === "youtube") {
            const input = body.account;
            body.account = await resolveYouTubeAccount(input);
            if (!body.label?.trim() && typeof input === "string" && input.trim().length <= 80) body.label = input.trim();
          }
        }
        const result = actions.social(id, body, body.local === true);
        logChange(body.action === "remove" ? "Compte suivi retiré" : "Notification de réseau social configurée");
        return send(200, result);
      }
      if (section === "logs") {
        const result = actions.logs(id, await normalizeLogs(guild, body));
        logChange("Configuration des logs enregistrée");
        return send(200, result);
      }
      if (section === "tickets") {
        if (body.action === "remove") {
          const panels = await actions.removeTicketPanel(guild, body.panel);
          logChange("Panneau de tickets supprimé");
          return send(200, panels);
        }
        if (body.action === "availability") {
          if (typeof body.paused !== "boolean") throw error("Choisis l’état des ouvertures de tickets.");
          const result = actions.ticketAvailability(id, body.paused);
          logChange(body.paused ? "Ouvertures de tickets mises en pause" : "Ouvertures de tickets réactivées");
          return send(200, result);
        }
        for (const [key, label] of Object.entries({channel: "un salon", category: "une catégorie", archive: "les archives"})) {
          requireId(body[key], label);
        }
        const result = await actions.tickets(guild, body);
        logChange(body.panel ? "Panneau de tickets modifié" : "Panneau de tickets publié");
        return send(200, result);
      }
      if (section === "members") {
        if (body.action === "captcha") {
          if (typeof body.captcha !== "boolean") throw error("État du captcha invalide.");
          const result = actions.members(id, {captcha: body.captcha});
          logChange("Captcha du règlement configuré");
          return send(200, result);
        }
        const normalized = {};
        const welcomeOnly = body.action === "template-welcome";
        if (welcomeOnly && Array.isArray(body.reactionLocks)) {
          normalized.reactionLocks = [...new Set(body.reactionLocks.slice(0, 10).map(channel => requireId(channel, "un salon Discord")))];
        }
        const notices = welcomeOnly ? [["welcome", "d’accueil"]] : [["welcome", "d’accueil"], ["leave", "de départ"]];
        for (const [kind, label] of notices) {
          const entry = body[kind];
          if (!entry || typeof entry.enabled !== "boolean" || typeof entry.message !== "string" || entry.message.length > 1800) {
            throw error(`Vérifie le message ${label} (1 800 caractères maximum).`);
          }
          const message = entry.message.trim();
          const channel = entry.channel || "";
          if (entry.enabled) {
            if (!message) throw error(`Écris un message ${label}.`);
            await targetFor(guild, channel);
          } else if (channel) {
            requireId(channel, "un salon");
          }
          const prior = actions.memberStatus(id)[kind];
          normalized[kind] = {enabled: entry.enabled, channel, message,
            ...(kind === "welcome" && (welcomeOnly ? entry.card === true : prior?.card && prior.channel === channel) ? {card: true} : {})};
        }
        if (Object.hasOwn(body, "captcha")) {
          if (typeof body.captcha !== "boolean") throw error("État du captcha invalide.");
          normalized.captcha = body.captcha;
        }
        if (Object.hasOwn(body, "arrivalRoles")) {
          if (!Array.isArray(body.arrivalRoles) || body.arrivalRoles.length > 10) throw error("Choisis jusqu’à 10 rôles d’arrivée.");
          normalized.arrivalRoles = [...new Set(body.arrivalRoles.map(role => requireId(role, "un rôle Discord")))];
          if (normalized.arrivalRoles.length) {
            const [roles, bot] = await Promise.all([guild.roles.fetch(), guild.members.fetchMe({force: true})]);
            for (const id of normalized.arrivalRoles) {
              const role = roles.get(id);
              const restriction = roleRestriction(guild, role, bot);
              if (restriction) throw error(role ? `${role.name} — ${restriction}.` : restriction + ".");
            }
          }
        }
        if (Object.hasOwn(body, "arrivalPingChannels")) {
          if (!Array.isArray(body.arrivalPingChannels) || body.arrivalPingChannels.length > 5) {
            throw error("Choisis jusqu’à 5 salons pour les mentions éclair.");
          }
          normalized.arrivalPingChannels = [...new Set(body.arrivalPingChannels.map(channel => requireId(channel, "un salon Discord")))];
          await Promise.all(normalized.arrivalPingChannels.map(channel => targetFor(guild, channel)));
        }
        const result = actions.members(id, normalized);
        logChange("Accueil et départs configurés");
        return send(200, result);
      }
      if (body.enabled === false) {
        actions.disable(id, section);
        logChange(section === "roadmap" ? "Roadmap désactivée" : "Annonces de releases désactivées");
        return send(200, {});
      }
      const {channel, permissions} = await targetFor(guild, body.channel);
      if (section === "roadmap") {
        actions.roadmap(id, channel.id);
        logChange("Salon de roadmap configuré");
        return send(200, {});
      }
      const mention = body.mention;
      if (!["none", "everyone", "role", "both"].includes(mention)) throw error("Choisis une mention.");
      let roleIds = [];
      if (["role", "both"].includes(mention)) {
        if (!Array.isArray(body.roles) || !body.roles.length || body.roles.length > 5) {
          throw error("Choisis de un à cinq rôles.");
        }
        roleIds = [...new Set(body.roles.map(role => requireId(role, "un rôle Discord")))];
        const roles = await Promise.all(roleIds.map(role => guild.roles.fetch(role)));
        if (roles.some(role => !role || role.id === id)) throw error("Au moins un des rôles sélectionnés n’est plus disponible.");
        if (roles.some(role => !role.mentionable) && !permissions.has(P.MentionEveryone)) {
          throw error("MXRP doit avoir la permission de mentionner tous les rôles pour utiliser ces rôles.");
        }
      }
      if (["everyone", "both"].includes(mention) && !permissions.has(P.MentionEveryone)) {
        throw error("MXRP doit avoir la permission de mentionner @everyone dans ce salon.");
      }
      actions.releases(id, channel.id, mention, roleIds);
      logChange("Annonces de releases configurées");
      return send(200, {});
    } catch (cause) {
      if (cause.publicMessage) return send(400, {error: cause.publicMessage});
      if (cause instanceof SyntaxError) return send(400, {error: "Formulaire invalide."});
      console.error("Configuration web en échec", cause.code || cause.name);
      return send(502, {error: "Discord a refusé l’action ou est indisponible. Vérifie les permissions de MXRP."});
    }
  });
  server.on("error", cause => console.error("Accès au tableau de bord indisponible", cause.code || cause.name));
  server.listen(socket, () => console.log("Configuration depuis le tableau de bord disponible."));
}

module.exports = {startConfigBridge};
