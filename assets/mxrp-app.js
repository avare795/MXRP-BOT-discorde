const byId = id => document.getElementById(id);
const login = byId("login");
const dashboard = byId("dashboard");
const serverContext = byId("configuration-guild");
let activeLog = null;
let busy = false;
let section = sessionStorage.getItem("mxrp:after-bot-switch") || "home";
sessionStorage.removeItem("mxrp:after-bot-switch");
let serverList = [];
let serverListRequest;
let powerRequest;
const botProfileKey = "mxrp:active-bot";
const chosenBot = sessionStorage.getItem(botProfileKey) || "main";
const botProfileHeaders = {"X-MXRP-Bot": chosenBot};
const serverChoiceKey = "mxrp:selected-guild:" + chosenBot;
const botProfiles = byId("bot-profiles");
function switchBot(id, stayInSettings = false) {
  if (!id || id === chosenBot) return;
  if (stayInSettings) sessionStorage.setItem("mxrp:after-bot-switch", "host-settings");
  sessionStorage.setItem(botProfileKey, id);
  location.reload();
}
botProfiles.onchange = () => {
  const selected = botProfiles.value;
  if (!unsaved.size) return switchBot(selected);
  botProfiles.value = chosenBot;
  void confirmLeaving(() => switchBot(selected));
};

function showBotSettings(mode) {
  const cancelReplacement = byId("cancel-token-replacement");
  if (mode !== "bots" && !cancelReplacement.hidden) cancelReplacement.click();
  const guide = mode === "guide";
  const connections = mode === "connections";
  const adding = mode === "add";
  byId("settings-bots").hidden = guide || connections;
  byId("connections-view").hidden = !connections;
  byId("connections-tab").setAttribute("aria-pressed", String(connections));
  byId("setup-guide").hidden = !guide;
  byId("settings-bots-tab").setAttribute("aria-pressed", String(!guide && !connections));
  byId("settings-guide-tab").setAttribute("aria-pressed", String(guide));
  byId("active-bot-settings").hidden = adding;
  byId("add-bot-settings").hidden = !adding;
  byId("open-add-bot").setAttribute("aria-expanded", String(adding));
  if (!adding) {
    byId("add-bot-form").reset();
    byId("add-bot-feedback").textContent = "";
  }
}
async function loadBotProfiles() {
  const profiles = await request("/api/bot-profiles");
  const current = profiles.find(profile => profile.id === chosenBot);
  if (!current) {
    switchBot("main");
    return false;
  }
  botProfiles.replaceChildren(...profiles.map(profile => new Option(profile.name, profile.id)));
  botProfiles.value = chosenBot;
  renderHomeBots(profiles, current);
  renderContextIcon(byId("header-bot-icon"), current);
  renderContextIcon(byId("preview-bot-icon"), current);
  byId("preview-bot-name").textContent = current.name;
  byId("bot-profile-picker").hidden = false;
  byId("active-bot-name").textContent = current.name;
  renderContextIcon(byId("settings-bot-icon"), current);
  byId("bot-count").textContent = String(profiles.length);
  byId("managed-bots").replaceChildren(...profiles.map(profile => {
    const active = profile.id === chosenBot;
    const row = element("li", "");
    const button = element("button", "", "bot-profile-row");
    button.type = "button";
    button.setAttribute("aria-current", String(active));
    const icon = element("span", "", "context-icon");
    icon.setAttribute("aria-hidden", "true");
    renderContextIcon(icon, profile);
    const label = element("span", "", "bot-profile-label");
    label.append(element("strong", profile.name), element("small",
      [profile.id === "main" && "Principal", active && "Actif dans le panneau",
        profile.configured === false && "Jeton à renseigner"].filter(Boolean).join(" · ") || "Sélectionner"));
    button.append(icon, label);
    button.onclick = () => active ? showBotSettings("bots") : switchBot(profile.id, true);
    row.append(button);
    return row;
  }));
  return true;
}
const headerGuild = byId("header-guild");
function renderContextIcon(target, entry) {
  target.hidden = !entry;
  if (!entry) return;
  target.textContent = Array.from(entry.name.trim())[0]?.toUpperCase() || "?";
  if (!/^https:\/\/cdn\.discordapp\.com\/(avatars|icons)\/\d+\/(a_)?[a-fA-F0-9]{32}\.png\?size=64$/.test(entry.icon || "")) return;
  const image = new Image(26, 26);
  image.alt = "";
  image.hidden = true;
  image.onload = () => {
    if (image.parentElement !== target) return;
    image.hidden = false;
    target.replaceChildren(image);
  };
  image.onerror = () => image.remove();
  target.append(image);
  image.src = entry.icon;
}
function contextName(entry, tag = "strong") {
  const name = element(tag, "", "context-name");
  const icon = element("span", "", "context-icon");
  renderContextIcon(icon, entry);
  name.append(icon, document.createTextNode(entry.name));
  return name;
}
headerGuild.onchange = () => {
  const select = () => {
    serverContext.value = selected;
    serverContext.dispatchEvent(new Event("change"));
  };
  const selected = headerGuild.value;
  if (!unsaved.size) return select();
  headerGuild.value = serverContext.value;
  void confirmLeaving(select);
};
byId("header-refresh").onclick = () => {
  const refresh = () => byId("configuration-refresh").click();
  if (unsaved.size) void confirmLeaving(refresh);
  else refresh();
};
serverContext.addEventListener("change", () => {
  headerGuild.value = serverContext.value;
  renderContextIcon(byId("header-guild-icon"), serverList.find(guild => guild.id === serverContext.value));
});

function renderHomeBots(profiles, current) {
  byId("home-bots-list").replaceChildren(...profiles.map(profile => {
    const active = profile.id === chosenBot;
    const item = element("li", "");
    const button = element("button", "", "home-list-row");
    button.type = "button";
    button.setAttribute("aria-current", String(active));
    button.append(contextName(profile), element("small", uiText(active ? "Bot actif" : "Sélectionner")));
    button.onclick = () => switchBot(profile.id);
    item.append(button);
    return item;
  }));
}

function renderHomeServers() {
  byId("home-server-empty").hidden = serverList.length > 0;
  byId("home-servers-list").replaceChildren(...serverList.map(guild => {
    const item = element("li", "");
    const button = element("button", "", "home-list-row");
    button.type = "button";
    button.append(contextName(guild), element("small", uiText("Gérer")));
    button.onclick = () => {
      serverContext.value = guild.id;
      byId("moderation-tab").click();
      serverContext.dispatchEvent(new Event("change"));
    };
    item.append(button);
    return item;
  }));
}

function goHome() {
  section = "home";
  notice();
  showSection(login.hidden ? section : null);
  window.scrollTo(0, 0);
  (login.hidden ? byId("home-title") : byId("password")).focus({preventScroll: true});
}
byId("brand-home").addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  goHome();
});
const hostDirectoryKey = "mxrp.dashboard.hosts";
let savedHosts = [];
try {
  const storedHosts = JSON.parse(localStorage.getItem(hostDirectoryKey) || "[]");
  if (Array.isArray(storedHosts)) savedHosts = storedHosts;
} catch {
  // The dashboard still opens when browser storage is unavailable.
}

function localHostOrigin(value) {
  const match = /^(?:https:\/\/)?((?:\d{1,3}\.){3}\d{1,3})(?::8765)?\/?$/i.exec(value.trim());
  if (!match) return "";
  const parts = match[1].split(".").map(Number);
  const [first, second] = parts;
  const privateNetwork = first === 10 || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
  return privateNetwork && parts.every(part => part <= 255)
    ? `https://${parts.join(".")}:8765` : "";
}

function renderHostDirectory() {
  byId("home-host-current").textContent = location.origin;
  const rows = savedHosts.flatMap(host => {
    if (typeof host?.name !== "string" || typeof host.origin !== "string"
      || localHostOrigin(host.origin) !== host.origin) return [];
    const row = element("li", "", "home-host-row");
    const link = element("a", "", "home-host-link");
    link.append(element("strong", host.name), element("small", host.origin.replace("https://", "")));
    link.href = host.origin;
    const remove = element("button", "Retirer", "quiet");
    remove.type = "button";
    remove.setAttribute("aria-label", `Retirer ${host.name}`);
    remove.onclick = () => storeHostDirectory(savedHosts.filter(item => item !== host));
    row.append(link, remove);
    return [row];
  });
  byId("home-host-list").replaceChildren(...rows);
}

function hostFeedback(message) {
  const feedback = byId("home-host-feedback");
  feedback.textContent = message;
  feedback.hidden = !message;
}

function storeHostDirectory(hosts) {
  try {
    localStorage.setItem(hostDirectoryKey, JSON.stringify(hosts));
  } catch {
    hostFeedback("Le navigateur ne permet pas d’enregistrer ce raccourci.");
    return false;
  }
  savedHosts = hosts;
  hostFeedback("");
  renderHostDirectory();
  return true;
}

byId("home-host-form").onsubmit = event => {
  event.preventDefault();
  const name = byId("home-host-name").value.trim();
  const origin = localHostOrigin(byId("home-host-address").value);
  if (!name || !origin) {
    hostFeedback("Saisis un nom et une adresse IPv4 locale avec le port 8765.");
    return;
  }
  if (origin === location.origin || savedHosts.some(host => host?.origin === origin)) {
    hostFeedback("Cette adresse est déjà présente.");
    return;
  }
  if (storeHostDirectory([...savedHosts, {name, origin}])) event.currentTarget.reset();
};
renderHostDirectory();

byId("home-tab").onclick = goHome;
document.querySelectorAll("[data-open-module]").forEach(button => {
  button.onclick = () => byId(button.dataset.openModule).click();
});
byId("home-manage-bots").onclick = () => byId("host-settings-tab").click();
byId("home-connections").onclick = () => {
  byId("host-settings-tab").click();
  byId("connections-tab").click();
};
byId("home-refresh-servers").onclick = () => perform(() => loadServerList(true));

byId("settings-bots-tab").onclick = () => showBotSettings("bots");
byId("settings-guide-tab").onclick = () => showBotSettings("guide");
byId("open-add-bot").onclick = () => {
  showBotSettings("add");
  byId("new-bot-token").focus();
};
byId("cancel-add-bot").onclick = () => {
  showBotSettings("bots");
  byId("open-add-bot").focus();
};
byId("add-bot-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = byId("add-bot-feedback");
  void perform(async () => {
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    byId("cancel-add-bot").disabled = true;
    feedback.textContent = "Vérification auprès de Discord…";
    try {
      const result = await request("/api/bot-profiles", {token: form.elements.token.value});
      form.reset();
      switchBot(result.id, true);
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      submit.disabled = false;
      byId("cancel-add-bot").disabled = false;
    }
  });
});
serverContext.addEventListener("change", () => sessionStorage.setItem(serverChoiceKey, serverContext.value));
let localDashboard = false;

let noticeTimer;
function notice(message = "", kind = "info") {
  clearTimeout(noticeTimer);
  const box = byId("notice");
  byId("notice-text").textContent = message && uiText(message);
  box.dataset.kind = kind;
  box.hidden = !message;
  if (message && !["error", "busy"].includes(kind)) noticeTimer = setTimeout(notice, 7000);
}
byId("notice-close").onclick = () => notice();

const askDialog = byId("ask-dialog");
function ask(message, {accept = "Confirmer", danger = false, input = false} = {}) {
  notice();
  const field = byId("ask-input");
  byId("ask-message").textContent = uiText(message);
  byId("ask-accept").textContent = uiText(accept);
  byId("ask-accept").className = danger ? "danger-solid" : "primary";
  field.hidden = field.disabled = !input;
  field.value = input ? "https://" : "";
  askDialog.returnValue = "";
  askDialog.showModal();
  (input ? field : byId(danger ? "ask-cancel" : "ask-accept")).focus();
  return new Promise(resolve => askDialog.addEventListener("close", () => {
    const accepted = askDialog.returnValue === "yes";
    resolve(input ? accepted && field.value.trim() : accepted);
  }, {once: true}));
}

async function request(path, body) {
  const options = body ? {
    method: "POST",
    headers: {...botProfileHeaders, "Content-Type": "application/json; charset=utf-8", "X-Bot-Panel": "1"},
    body: JSON.stringify(body),
  } : {headers: botProfileHeaders};
  let response;
  let data;
  try {
    response = await fetch(path, options);
    data = await response.json();
  } catch {
    throw new Error(uiText("Le téléphone MXRP ne répond pas. Vérifie qu’il est allumé, que l’hébergement est actif et que tu es sur le même Wi-Fi."));
  }
  if (!response.ok) {
    const error = new Error(data.error || "MXRP Host ne répond pas.");
    error.status = response.status;
    if (response.status === 401 && !path.endsWith("/login")) {
      byId("dashboard-shell").hidden = byId("logout").hidden = byId("account-controls").hidden = byId("bot-overview").hidden = byId("device-power").hidden = true;
      login.hidden = false;
    }
    throw error;
  }
  if (body && /\/configuration\/\d+\//.test(path)) unsaved.delete(lastSubmitted);
  return data;
}

// Settings changed on screen but not sent to the phone yet.
const unsaved = new Set();
let lastSubmitted;
const trackedForms = ["configuration-tickets", "configuration-members", "configuration-logs", "configuration-social",
  "self-roles-form", "honeypot-form", "automod-form", "stats-form", "temp-voice-form", "captcha-settings"];
for (const id of trackedForms) {
  const form = byId(id);
  const mark = event => {
    if (event.target.type !== "search" && event.target.name !== "panel") unsaved.add(form);
  };
  form.addEventListener("input", mark);
  form.addEventListener("change", mark);
  form.addEventListener("submit", () => { lastSubmitted = form; }, true);
}
byId("automod-dialog").addEventListener("input", event => { if (event.target.type !== "search") unsaved.add(byId("automod-form")); });
addEventListener("beforeunload", event => { if (unsaved.size) event.preventDefault(); });
let leavingConfirmed = false;
async function confirmLeaving(retry) {
  if (!await ask("Des modifications ne sont pas enregistrées. Les abandonner ?", {accept: "Abandonner", danger: true})) return;
  unsaved.clear();
  leavingConfirmed = true;
  try { retry(); } finally { leavingConfirmed = false; }
}
for (const area of [byId("navigation"), byId("brand-home")]) {
  area.addEventListener("click", event => {
    const target = event.target.closest("button, a");
    if (!target || !unsaved.size || leavingConfirmed) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void confirmLeaving(() => target.click());
  }, true);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function showLog(name) {
  activeLog = name;
  byId("journal-title").textContent = `Journal · ${name}`;
  byId("journal").hidden = false;
  const {log} = await request(`/mxrp/api/logs/${name}`);
  if (activeLog === name) byId("log").textContent = log || "Aucune entrée.";
}

function destinationForm(channel = null) {
  const settings = element("details", "");
  const mentionNames = {none: "Sans mention", everyone: "@everyone", role: "Rôle Discord"};
  settings.append(element("summary", channel ? `${channel.label} · ${mentionNames[channel.mention]}` : "Ajouter un salon Discord"));
  const form = element("form", "");
  function field(caption, type, value = "") {
    const label = element("label", caption);
    const input = element("input", "");
    input.type = type;
    input.value = value;
    label.append(input);
    form.append(label);
    return {label, input};
  }
  const name = field("Nom du serveur ou du salon", "text", channel?.label).input;
  name.required = true;
  name.maxLength = 80;
  const webhook = field(channel ? "Nouvelle URL du webhook (facultatif)" : "URL du webhook Discord", "password").input;
  webhook.required = !channel;
  webhook.autocomplete = "off";
  webhook.spellcheck = false;
  const mentionLabel = element("label", "Mention à la publication");
  const mention = element("select", "");
  for (const [value, title] of Object.entries(mentionNames)) {
    const option = element("option", title);
    option.value = value;
    mention.append(option);
  }
  mention.value = channel?.mention || "none";
  mentionLabel.append(mention);
  form.append(mentionLabel);
  const role = field("Identifiant du rôle Discord", "text", channel?.role);
  role.input.inputMode = "numeric";
  role.input.pattern = "[0-9]{16,22}";
  function displayRole() {
    role.input.required = mention.value === "role";
    role.label.hidden = !role.input.required;
    role.input.disabled = role.label.hidden;
  }
  mention.addEventListener("change", displayRole);
  displayRole();
  const buttons = element("div", "", "actions");
  buttons.append(element("button", "Enregistrer", "primary"));
  if (channel) {
    const remove = element("button", "Retirer le salon");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!await ask(`Retirer « ${channel.label} » des annonces ?`, {accept: "Retirer", danger: true})) return;
      perform(async () => {
        await request("/mxrp/api/mxrp-webhook", {id: channel.id, action: "remove"});
        await refresh();
        notice("Salon retiré.", "success");
      });
    });
    buttons.append(remove);
  }
  form.append(buttons);
  form.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      await request("/mxrp/api/mxrp-webhook", {
        id: channel?.id, label: name.value, url: webhook.value.trim(),
        mention: mention.value, role: role.input.value.trim(),
      });
      webhook.value = "";
      await refresh();
      notice("Salon enregistré.", "success");
    });
  });
  settings.append(form);
  return settings;
}

function botCard(bot) {
  const card = element("article", "", "panel service-card");
  const state = {running: "En cours", stopped: "Arrêté", unknown: "Indisponible"}[bot.state];
  const titles = {
    "mxrp-application": ["Application Discord", "Connexion et modules du bot"],
  };
  const [title, description] = titles[bot.name] || [bot.name, ""];
  const heading = element("div", "", "service-heading");
  const name = element("div", "", "service-name");
  name.append(element("h3", title));
  if (description) name.append(element("p", description));
  heading.append(name, element("span", state, `status ${bot.state}`));
  card.append(heading, element("p", bot.boot ? "Démarrage automatique activé" : "Démarrage automatique désactivé", "boot-state"));
  const buttons = element("div", "", "actions");
  for (const [action, label] of [
    ["start", "Démarrer"], ["stop", "Arrêter"], ["restart", "Relancer"], ["logs", "Journal"],
  ]) {
    const button = element("button", label, action === "start" ? "primary" : action === "logs" ? "quiet" : "");
    button.type = "button";
    button.disabled = (action === "start" && bot.state === "running") || (action === "stop" && bot.state === "stopped");
    button.addEventListener("click", () => perform(async () => {
      if (action === "logs") return showLog(bot.name);
      button.disabled = true;
      try {
        await request("/mxrp/api/bots", {name: bot.name, action});
        await refresh();
      } finally {
        button.disabled = (action === "start" && bot.state === "running") || (action === "stop" && bot.state === "stopped");
      }
    }));
    buttons.append(button);
  }
  card.append(buttons);
  if (bot.discordInvite) {
      const invite = element("a", "Inviter le bot sur Discord");
      invite.href = bot.discordInvite;
      invite.target = "_blank";
      invite.rel = "noopener noreferrer";
      invite.className = "invite";
      card.append(invite);
  }
  if (typeof bot.tokenConfigured === "boolean") {
    const credentials = element("details", "", "settings");
    credentials.append(element("summary", bot.tokenConfigured ? "Remplacer le jeton du bot Discord" : "Enregistrer le jeton du bot Discord"));
    const configure = element("button", "Ouvrir Connexion du bot", "primary");
    configure.type = "button";
    configure.onclick = () => byId("host-settings-tab").click();
    credentials.append(configure);
    card.append(credentials);
  }
  if (Array.isArray(bot.destinations)) {
    const settings = element("details", "", "settings");
    settings.append(element("summary", `Salons Discord (${bot.destinations.length})`));
    settings.append(...bot.destinations.map(destinationForm), destinationForm());
    card.append(settings);
  }
  return card;
}

function renderBotOverview(info) {
  byId("bot-overview-title").textContent = info.bot ? "Bot Discord · " + info.bot : "Connexion Discord";
  byId("bot-overview-state").textContent = !info.configured ? "Aucun jeton enregistré." :
    info.connected ? "Jeton enregistré • Bot connecté à Discord." :
      "Jeton enregistré • " + (info.discord?.replace(/^Discord • /, "") || "connexion en cours.");
  botConnected = Boolean(info.configured && info.connected);
  const dot = byId("header-bot-state");
  dot.dataset.state = botConnected ? "ok" : info.configured ? "warn" : "off";
  dot.title = byId("bot-overview-state").textContent;
  byId("bot-overview").dataset.state = dot.dataset.state;
  updateBotOverview();
  byId("bot-overview-configure").hidden = info.configured;
  const link = byId("bot-overview-invite");
  let invite;
  try { invite = info.invite && new URL(info.invite); } catch {}
  link.hidden = !invite || invite.origin !== "https://discord.com" || invite.pathname !== "/oauth2/authorize";
  if (link.hidden) link.removeAttribute("href");
  else link.href = invite.href;
}

let botConnected = null;
function updateBotOverview(current = section) {
  // The header dot always shows the state. The banner appears on the home page or when something needs attention.
  byId("bot-overview").hidden = login.hidden === false || !current || ["host-settings", "services"].includes(current)
    || (current !== "home" && botConnected !== false);
}
let botOverviewRequest;
function refreshBotOverview() {
  if (!botOverviewRequest) botOverviewRequest = request("/api/status").then(renderBotOverview)
    .catch(error => {
      if (error.status !== 401) byId("bot-overview-state").textContent = "Impossible de lire l’état du bot. Actualisation automatique en cours.";
    }).finally(() => { botOverviewRequest = null; });
  return botOverviewRequest;
}

setInterval(() => {
  if (!document.hidden && !byId("dashboard-shell").hidden) void refreshBotOverview();
}, 8000);

async function refresh() {
  const {bots: services} = await request("/mxrp/api/bots");
  const bots = services.filter(bot => bot.name === "mxrp-application");
  bots.sort((first, second) => {
    if (first.name === "mxrp-application") return -1;
    if (second.name === "mxrp-application") return 1;
    return first.name.localeCompare(second.name);
  });
  const running = bots.filter(bot => bot.state === "running").length;
  byId("service-count").textContent = bots.length ? `${running} sur ${bots.length} en cours` : "";
  byId("bots").replaceChildren(...(bots.length ? bots.map(botCard) : [
    element("p", "Aucun service Discord disponible.", "panel"),
  ]));
  if (activeLog) await showLog(activeLog);
}

async function load() {
  const state = await request("/mxrp/api/session");
  localDashboard = state.local;
  byId("device-power").hidden = !state.authenticated;
  byId("dashboard-shell").hidden = byId("logout").hidden = byId("account-controls").hidden = !state.authenticated;
  if (!state.authenticated) byId("dashboard").hidden = true;
  login.hidden = state.authenticated;
  showSection(state.authenticated ? section : null);
  login.querySelector("form").hidden = state.setup && !state.local;
  byId("password").autocomplete = state.setup ? "new-password" : "current-password";
  byId("login-title").textContent = state.setup ? "Première connexion" : "Connexion";
  byId("login-button").textContent = state.setup ? "Créer le mot de passe" : "Se connecter";
  byId("login-help").textContent = state.setup
    ? "Enregistre le mot de passe dans l’application MXRP Host."
    : "";
  if (state.authenticated) {
    if (!(await loadBotProfiles())) return;
    void refreshBotOverview();
    await loadServerList();
    document.dispatchEvent(new Event("host:authenticated"));
    if (!localStorage.getItem("mxrp:setup-guide-seen") && !byId("first-run-guide").open) {
      byId("first-run-guide").showModal();
    }
  }
}

async function perform(action) {
  if (busy) return;
  busy = true;
  document.body.classList.add("is-busy");
  notice();
  try {
    await action();
  } catch (error) {
    notice(error.message, "error");
  } finally {
    busy = false;
    document.body.classList.remove("is-busy");
  }
}
// Opening a page never waits for another action to finish.
async function openSection(name, load = async () => {}) {
  notice();
  section = name;
  showSection(section);
  window.scrollTo(0, 0);
  try { await load(); }
  catch (error) { notice(error.message, "error"); }
}

login.querySelector("form").addEventListener("submit", event => {
  event.preventDefault();
  perform(async () => {
    await request("/mxrp/api/login", {password: byId("password").value});
    byId("password").value = "";
    await load();
  });
});
byId("logout").addEventListener("click", () => perform(async () => {
  await request("/mxrp/api/logout", {});
  activeLog = null;
  byId("journal").hidden = true;
  byId("log").textContent = "";
  section = "home";
  serverList = [];
  serverContext.value = "";
  await load();
}));
byId("refresh").addEventListener("click", () => perform(refresh));
byId("close-log").addEventListener("click", () => {
  activeLog = null;
  byId("journal").hidden = true;
});

const guildSelect = byId("announcement-guild");
const channelSelect = byId("announcement-channel");
const extraGuild = byId("extra-guild");
const extraChannel = byId("extra-channel");
const extraAdd = byId("extra-add");
const destinations = new Map();
const deliveries = new Map();
const nonces = new Map();
const textInput = byId("announcement-text");
const fileInput = byId("announcement-file");
const preview = byId("announcement-preview");
const mentionBox = byId("announcement-mentions");
const mentionEveryone = byId("mention-everyone");
const mentionUsers = byId("mention-users");
const roleSelect = byId("mention-role");
const roleAdd = byId("mention-add-role");
const selectedRoles = new Map();
const selectedUsers = new Set();
let everyoneInserted = false;
let previewUrl;
let channelRequest = 0;
let roleRequest = 0;
let extraRequest = 0;

function showSection(current) {
  byId("home-view").hidden = current !== "home";
  byId("home-tab").setAttribute("aria-pressed", String(current === "home"));
  if (current === "home") void refreshDevicePower();
  byId("giveaways-view").hidden = current !== "giveaways";
  byId("giveaways-tab").setAttribute("aria-pressed", String(current === "giveaways"));
  updateBotOverview(current);
  byId("announcement").hidden = current !== "announcement";
  byId("tickets-view").hidden = current !== "tickets";
  byId("members-view").hidden = current !== "members";
  byId("logs-view").hidden = current !== "logs";
  byId("social-view").hidden = current !== "social";
  byId("self-roles-view").hidden = current !== "self-roles";
  byId("honeypot-view").hidden = current !== "honeypot";
  byId("stats-view").hidden = current !== "stats";
  byId("temp-voice-view").hidden = current !== "temp-voice";
  byId("commands-view").hidden = current !== "commands";
  dashboard.hidden = current !== "services";
  byId("services-tab").setAttribute("aria-expanded", String(current === "services"));
  for (const [tab, view] of [["models", "models-view"], ["moderation", "moderation-view"], ["host-settings", "host-settings-view"]]) {
    const active = current === tab;
    byId(view).hidden = !active;
    byId(tab + "-tab").setAttribute("aria-pressed", String(active));
  }
  const serverPicker = byId("server-context");
  const serverSlot = byId(current === "models" ? "template-server-slot" : "server-context-home");
  if (serverPicker.parentElement !== serverSlot) serverSlot.append(serverPicker);
  serverPicker.hidden = current !== "models";
  document.dispatchEvent(new CustomEvent("host:section", {detail: current}));
  byId("announcement-tab").setAttribute("aria-pressed", String(current === "announcement"));
  byId("tickets-tab").setAttribute("aria-pressed", String(current === "tickets"));
  byId("members-tab").setAttribute("aria-pressed", String(current === "members"));
  byId("logs-tab").setAttribute("aria-pressed", String(current === "logs"));
  byId("social-tab").setAttribute("aria-pressed", String(current === "social"));
  byId("self-roles-tab").setAttribute("aria-pressed", String(current === "self-roles"));
  byId("honeypot-tab").setAttribute("aria-pressed", String(current === "honeypot"));
  byId("stats-tab").setAttribute("aria-pressed", String(current === "stats"));
  byId("temp-voice-tab").setAttribute("aria-pressed", String(current === "temp-voice"));
  byId("commands-tab").setAttribute("aria-pressed", String(current === "commands"));
  const navigation = byId("navigation");
  const selected = navigation.querySelector('button[aria-pressed="true"]');
  byId("dashboard-menu-label").textContent = selected?.textContent.trim() || uiText(({services: "Services du bot"})[current] || "Menu");
  const toggle = byId("dashboard-menu-toggle");
  const restoreFocus = navigation.contains(document.activeElement) && toggle.getAttribute("aria-expanded") === "true";
  toggle.setAttribute("aria-expanded", "false");
  if (restoreFocus) toggle.focus();
}

for (const tab of ["models", "moderation", "host-settings"]) {
  byId(tab + "-tab").onclick = () => {
    if (tab === "host-settings") showBotSettings("bots");
    void openSection(tab);
  };
}
byId("bot-overview-configure").onclick = () => byId("host-settings-tab").click();

function messageMode(editing) {
  byId("announcement-edit").hidden = !editing;
  byId("announcement-form").hidden = editing;
  byId("announcement-compose-tab").setAttribute("aria-pressed", String(!editing));
  byId("announcement-edit-tab").setAttribute("aria-pressed", String(editing));
}
byId("announcement-compose-tab").onclick = () => messageMode(false);
byId("announcement-edit-tab").onclick = () => messageMode(true);

byId("dashboard-menu-toggle").addEventListener("click", event => {
  const toggle = event.currentTarget;
  toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
});
byId("commands-tab").addEventListener("click", () => void openSection("commands"));

const connectionLabels = {
  start: "Processus MXRP démarré", stop: "Signal d’arrêt reçu", exit: "Processus terminé",
  fatal: "Erreur du processus", connected: "Connecté à Discord", disconnect: "Connexion Discord perdue",
  reconnecting: "Reconnexion en cours", gateway_error: "Erreur de connexion", login_error: "Connexion initiale en échec",
  command_error: "Enregistrement d’une commande en échec",
};
const connectionReasons = {
  ENOTFOUND: "Nom de serveur introuvable (DNS)", EAI_AGAIN: "DNS temporairement indisponible",
  ETIMEDOUT: "Délai de connexion dépassé", UND_ERR_CONNECT_TIMEOUT: "Délai de connexion dépassé",
  ECONNRESET: "Connexion interrompue", ENETUNREACH: "Réseau inaccessible",
  1006: "Connexion fermée sans motif transmis", 4000: "Erreur non précisée par Discord",
  4007: "Session Discord à rouvrir", 4009: "Session Discord expirée",
};
const connectionTime = new Intl.DateTimeFormat("fr-FR", {dateStyle: "short", timeStyle: "medium", timeZone: "Europe/Paris"});
let refreshingConnections = false;
async function refreshConnections() {
  if (refreshingConnections) return;
  refreshingConnections = true;
  const status = byId("connections-status");
  const list = byId("connections-list");
  try {
    const {events, pid} = await request("/mxrp/api/connexions");
    if (section !== "host-settings" || byId("connections-view").hidden) return;
    const latest = events.findLast(item => item.pid === pid && ["connected", "disconnect", "reconnecting", "login_error", "start", "stop", "exit", "fatal"].includes(item.event));
    status.textContent = !pid ? "Processus MXRP non détecté." : latest?.event === "connected"
      ? "MXRP est connecté à Discord." : latest ? connectionLabels[latest.event] : "Processus MXRP actif. Connexion Discord à confirmer.";
    list.replaceChildren(...events.toReversed().map(item => {
      const row = element("li", "");
      const details = [item.code == null ? (item.event === "disconnect" ? "Cause non communiquée" : "")
        : [item.code, connectionReasons[item.code]].filter(value => value != null).join(" · "),
      typeof item.duration === "number" ? `Coupure de ${Math.round(item.duration / 1000)} s` : "",
      item.command ? "/" + item.command : "", `PID ${item.pid}`];
      row.append(element("time", connectionTime.format(item.at)), element("strong", connectionLabels[item.event] || item.event),
        element("span", details.filter(Boolean).join(" · "), "context"));
      return row;
    }));
    if (!events.length) list.append(element("li", "Les événements apparaîtront ici après le démarrage du journal.", "context"));
  } catch (error) {
    if (section === "host-settings" && !byId("connections-view").hidden) status.textContent = error.message;
  } finally {
    refreshingConnections = false;
  }
}
byId("connections-tab").addEventListener("click", () => {
  notice();
  showBotSettings("connections");
  void refreshConnections();
});
byId("connections-refresh").addEventListener("click", refreshConnections);
setInterval(() => {
  if (section === "host-settings" && !byId("connections-view").hidden && !document.hidden && !byId("dashboard-shell").hidden) void refreshConnections();
}, 15_000);

function options(select, prompt, entries, label) {
  const placeholder = element("option", prompt);
  placeholder.value = "";
  select.replaceChildren(placeholder);
  for (const entry of entries) {
    const option = element("option", label(entry));
    option.value = entry.id;
    select.append(option);
  }
}

function populateGuilds(select, initial = select.value) {
  options(select, serverList.length ? "Choisir un serveur" : "Aucun serveur disponible", serverList, entry => entry.name);
  if (serverList.some(entry => entry.id === initial)) select.value = initial;
}

async function loadServerList(force = false) {
  if (serverListRequest) return serverListRequest;
  if (serverList.length && !force) return;
  serverListRequest = (async () => {
    const current = serverContext.value || sessionStorage.getItem(serverChoiceKey);
    try {
      serverList = await request("/mxrp/api/annonces/serveurs");
    } catch (error) {
      if (error.status === 401) throw error;
      serverList = [];
      notice(error.message, "error");
    }
    byId("announcement-setup").hidden = serverList.length > 0;
    byId("announcement-setup-text").textContent =
      "Choisis un serveur après avoir invité le bot. Actualise ensuite les salons.";
    const preferred = serverList.some(entry => entry.id === current) ? current : serverList.length === 1 ? serverList[0].id : "";
    populateGuilds(serverContext, preferred);
    populateGuilds(headerGuild, preferred);
    renderHomeServers();
    populateGuilds(guildSelect, guildSelect.value || serverContext.value);
    populateGuilds(extraGuild);
    byId("announcement-send").disabled = !guildSelect.value || !channelSelect.value;
    serverContext.dispatchEvent(new Event("change"));
    if (section === "announcement" && guildSelect.value) await loadChannels();
  })();
  try { await serverListRequest; } finally { serverListRequest = null; }
}

function changeDraft() {
  nonces.clear();
  deliveries.clear();
  byId("announcement-result").hidden = true;
}

function displayFile() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const file = fileInput.files[0];
  previewUrl = file ? URL.createObjectURL(file) : null;
  if (previewUrl) preview.src = previewUrl;
  else preview.removeAttribute("src");
  preview.hidden = byId("announcement-clear").hidden = !file;
}

function showLength() {
  byId("announcement-count").textContent = `${textInput.value.length} / 2 000`;
  byId("announcement-count").classList.toggle("near-limit", textInput.value.length > 1800);
}

function renderSelectedRoles() {
  textInput.dataset.roleMentions = JSON.stringify(Object.fromEntries(selectedRoles));
  const entries = Array.from(selectedRoles, ([id, name]) => {
    const button = element("button", `@${name} ×`);
    button.type = "button";
    button.setAttribute("aria-label", `Retirer le rôle ${name}`);
    button.addEventListener("click", () => {
      selectedRoles.delete(id);
      renderSelectedRoles();
      textInput.value = textInput.value.replaceAll(`<@&${id}>`, "");
      textInput.dispatchEvent(new Event("input", {bubbles: true}));
    });
    return button;
  });
  byId("mention-role-list").replaceChildren(...entries);
}

function resetMentions() {
  for (const id of selectedRoles.keys()) textInput.value = textInput.value.replaceAll(`<@&${id}>`, "");
  for (const id of selectedUsers) textInput.value = textInput.value.replaceAll(`<@${id}>`, "");
  if (everyoneInserted) textInput.value = textInput.value.replace(/(?<!\w)@everyone\b/g, "");
  selectedRoles.clear();
  selectedUsers.clear();
  everyoneInserted = false;
  mentionUsers.value = "";
  renderSelectedRoles();
  textInput.dispatchEvent(new Event("input", {bubbles: true}));
}

function insertMention(text) {
  const {value, selectionStart: start, selectionEnd: end, maxLength} = textInput;
  const before = start > 0 && !/\s/.test(value[start - 1]) ? " " : "";
  const after = end === value.length || /[\p{L}\p{N}<@]/u.test(value[end]) ? " " : "";
  const insertion = before + text + after;
  if (value.length + insertion.length - (end - start) > maxLength) {
    notice("Le message et ses mentions sont limités à 2 000 caractères.", "error");
    return false;
  }
  textInput.setRangeText(insertion, start, end, "end");
  textInput.focus();
  return true;
}

async function loadRoles() {
  const guild = guildSelect.value;
  const current = ++roleRequest;
  roleSelect.disabled = roleAdd.disabled = true;
  options(roleSelect, guild ? "Chargement…" : "Choisis d’abord un serveur", [], entry => entry.name);
  if (!guild) return;
  try {
    const roles = await request(`/mxrp/api/annonces/roles/${guild}`);
    if (current !== roleRequest) return;
    options(roleSelect, roles.length ? "Choisir un rôle" : "Aucun rôle disponible", roles, entry => entry.name);
    roleSelect.disabled = !roles.length;
  } catch (error) {
    if (current !== roleRequest) return;
    options(roleSelect, "Rôles indisponibles", [], entry => entry.name);
    notice(error.message, "error");
  }
}

mentionBox.addEventListener("toggle", () => {
  if (mentionBox.open) void loadRoles();
});
roleSelect.addEventListener("change", () => { roleAdd.disabled = !roleSelect.value; });
roleAdd.addEventListener("click", () => {
  if (!roleSelect.value) return;
  if (selectedRoles.size >= 25 && !selectedRoles.has(roleSelect.value)) {
    notice("Tu peux sélectionner jusqu’à 25 rôles.", "error");
    return;
  }
  const id = roleSelect.value;
  if (!insertMention(`<@&${id}>`)) return;
  selectedRoles.set(id, roleSelect.selectedOptions[0].textContent);
  roleSelect.selectedIndex = 0;
  roleAdd.disabled = true;
  renderSelectedRoles();
  textInput.dispatchEvent(new Event("input", {bubbles: true}));
});
mentionEveryone.addEventListener("click", () => {
  if (!insertMention("@everyone")) return;
  everyoneInserted = true;
  textInput.dispatchEvent(new Event("input", {bubbles: true}));
});
byId("mention-add-users").addEventListener("click", () => {
  const ids = [...new Set(mentionUsers.value.trim().split(/[\s,;]+/).filter(Boolean))];
  const current = [...selectedUsers].filter(id => textInput.value.includes(`<@${id}>`));
  if (!ids.length || new Set([...ids, ...current]).size > 25 || ids.some(id => !/^\d{16,22}$/.test(id))) {
    notice("Saisis jusqu’à 25 identifiants Discord valides, séparés par des espaces ou des virgules.", "error");
    return;
  }
  if (!insertMention(ids.map(id => `<@${id}>`).join(" "))) return;
  selectedUsers.clear();
  for (const id of [...current, ...ids]) selectedUsers.add(id);
  mentionUsers.value = "";
  textInput.dispatchEvent(new Event("input", {bubbles: true}));
});

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(new Error("Impossible de lire le fichier sélectionné."));
    reader.readAsDataURL(file);
  });
}

byId("services-tab").addEventListener("click", () => {
  void openSection("services", refresh);
});
byId("services-back").onclick = () => byId("host-settings-tab").click();
byId("announcement-tab").addEventListener("click", () => void openSection("announcement", async () => {
  await loadServerList();
  if (!guildSelect.value && serverContext.value) populateGuilds(guildSelect, serverContext.value);
  if (channelSelect.options.length <= 1) await loadChannels();
}));
serverContext.addEventListener("change", () => {
  if (textInput.value || fileInput.files.length || destinations.size || guildSelect.value === serverContext.value) return;
  guildSelect.value = serverContext.value;
  guildSelect.dispatchEvent(new Event("change"));
});
async function loadChannels() {
  byId("announcement-send").disabled = true;
  const guild = guildSelect.value;
  const previous = channelSelect.value;
  const current = ++channelRequest;
  const refreshChannels = byId("announcement-refresh");
  refreshChannels.disabled = true;
  channelSelect.disabled = true;
  options(channelSelect, guild ? "Chargement…" : "Choisir d’abord un serveur", [], entry => entry.name);
  if (!guild) {
    refreshChannels.disabled = false;
    return;
  }
  notice();
  try {
    const channels = await request(`/mxrp/api/annonces/salons/${guild}`);
    if (current !== channelRequest) return;
    options(channelSelect, channels.length ? "Choisir un salon" : "Aucun salon accessible", channels,
      channelLabel);
    if (channels.some(entry => entry.id === previous)) channelSelect.value = previous;
    channelSelect.disabled = !channels.length;
  } catch (error) {
    if (current !== channelRequest) return;
    options(channelSelect, "Salons indisponibles", [], entry => entry.name);
    notice(error.message, "error");
  } finally {
    updatePublishButton();
    if (current === channelRequest) refreshChannels.disabled = false;
  }
}
function channelLabel(entry) {
  const name = entry.thread ? `Fil · ${entry.name}` : `#${entry.name}`;
  return entry.category ? `${entry.category} / ${name}` : name;
}

function targetFrom(guild, channel) {
  if (!guild.value || !channel.value) return null;
  return {guild: guild.value, channel: channel.value, label: `${guild.selectedOptions[0].textContent} · ${channel.selectedOptions[0].textContent}`};
}

function targetKey(target) {
  return `${target.guild}/${target.channel}`;
}

function renderDestinations() {
  byId("extra-count").textContent = destinations.size ? `(${destinations.size})` : "";
  byId("extra-list").replaceChildren(...Array.from(destinations, ([key, target]) => {
    const item = element("li", "");
    const remove = element("button", "Retirer", "quiet");
    remove.type = "button";
    remove.setAttribute("aria-label", `Retirer ${target.label}`);
    remove.addEventListener("click", () => {
      destinations.delete(key);
      renderDestinations();
    });
    item.append(element("span", target.label), remove);
    return item;
  }));
}

function showDeliveries(targets, failures = new Map()) {
  const rows = [];
  for (const target of targets) {
    const key = targetKey(target);
    const sent = deliveries.get(key);
    if (!sent && !failures.has(key)) continue;
    const item = element("li", "");
    const details = element("div", "");
    details.append(element("strong", target.label));
    if (failures.has(key)) details.append(element("p", failures.get(key), "context"));
    if (sent?.warning) details.append(element("p", sent.warning, "context"));
    item.append(details);
    if (sent) {
      const link = element("a", "Voir sur Discord", "invite");
      link.href = sent.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const modify = element("button", "Modifier", "quiet");
      modify.type = "button";
      modify.addEventListener("click", () => {
        messageMode(true);
        byId("announcement-edit").open = true;
        byId("announcement-edit-url").value = sent.url;
        void loadPublishedMessage();
      });
      item.append(link, modify);
    }
    rows.push(item);
  }
  byId("announcement-results").replaceChildren(...rows);
  byId("announcement-result").hidden = !rows.length;
}

extraGuild.addEventListener("change", async () => {
  const guild = extraGuild.value;
  const current = ++extraRequest;
  extraChannel.disabled = extraAdd.disabled = true;
  options(extraChannel, guild ? "Chargement…" : "Choisir d’abord un serveur", [], channelLabel);
  if (!guild) return;
  try {
    const channels = await request(`/mxrp/api/annonces/salons/${guild}`);
    if (current !== extraRequest) return;
    options(extraChannel, channels.length ? "Choisir un salon" : "Aucun salon accessible", channels, channelLabel);
    extraChannel.disabled = !channels.length;
  } catch (error) {
    if (current === extraRequest) {
      options(extraChannel, "Salons indisponibles", [], channelLabel);
      notice(error.message, "error");
    }
  }
});
extraChannel.addEventListener("change", () => { extraAdd.disabled = !extraChannel.value; });
extraAdd.addEventListener("click", () => {
  const target = targetFrom(extraGuild, extraChannel);
  if (!target) return;
  const primary = targetFrom(guildSelect, channelSelect);
  const key = targetKey(target);
  if (destinations.has(key) || (primary && targetKey(primary) === key)) {
    notice("Ce salon est déjà sélectionné.", "error");
    return;
  }
  destinations.set(key, target);
  extraChannel.value = "";
  extraAdd.disabled = true;
  renderDestinations();
  notice();
});
guildSelect.addEventListener("change", () => {
  changeDraft();
  resetMentions();
  if (mentionBox.open) void loadRoles();
  void loadChannels();
});
byId("announcement-refresh").addEventListener("click", () => perform(() => loadServerList(true)));
channelSelect.addEventListener("change", updatePublishButton);
function updatePublishButton() {
  byId("announcement-send").disabled = !guildSelect.value || !channelSelect.value || channelSelect.disabled;
}
channelSelect.addEventListener("change", () => {
  const primary = targetFrom(guildSelect, channelSelect);
  if (primary && destinations.delete(targetKey(primary))) renderDestinations();
});
textInput.addEventListener("input", () => {
  changeDraft();
  showLength();
});
fileInput.addEventListener("change", () => {
  changeDraft();
  if (fileInput.files[0]?.size > 8 * 1024 * 1024) {
    fileInput.value = "";
    notice("L’image est limitée à 8 Mo.", "error");
  } else {
    notice();
  }
  displayFile();
});
byId("announcement-clear").addEventListener("click", () => {
  fileInput.value = "";
  changeDraft();
  displayFile();
});
let loadedMessage = "";
async function loadPublishedMessage() {
  const input = byId("announcement-edit-url");
  const status = byId("announcement-edit-status");
  const url = input.value.trim();
  loadedMessage = "";
  byId("announcement-edit-content").hidden = true;
  try {
    const result = await request("/mxrp/api/annonces/modifier", {url});
    if (input.value.trim() !== url) return;
    loadedMessage = url;
    byId("announcement-edit-text").value = result.message;
    byId("announcement-edit-text").dispatchEvent(new Event("editor:refresh"));
    byId("announcement-edit-content").hidden = false;
    byId("announcement-edit-text").focus();
    status.textContent = "";
  } catch (error) {
    status.textContent = error.message;
  }
}
byId("announcement-edit-load").addEventListener("click", loadPublishedMessage);
byId("announcement-edit-url").addEventListener("input", () => {
  loadedMessage = "";
  byId("announcement-edit-content").hidden = true;
});
byId("announcement-edit-form").addEventListener("submit", async event => {
  event.preventDefault();
  const url = loadedMessage;
  if (!url) return;
  const status = byId("announcement-edit-status");
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await request("/mxrp/api/annonces/modifier", {url, message: byId("announcement-edit-text").value});
    status.textContent = "Message mis à jour dans Discord.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    if (button) button.disabled = false;
  }
});

byId("announcement-form").addEventListener("submit", event => {
  event.preventDefault();
  perform(async () => {
    const primary = targetFrom(guildSelect, channelSelect);
    const message = textInput.value.trim();
    const file = fileInput.files[0];
    if (!primary) throw new Error("Choisis le serveur et le salon principaux.");
    if (!message && !file) throw new Error("Écris un message ou ajoute une image.");
    if (mentionUsers.value.trim()) throw new Error("Clique sur « Insérer les personnes » pour les ajouter au message.");
    const users = [...selectedUsers].filter(id => message.includes(`<@${id}>`));
    const roles = [...selectedRoles.keys()].filter(id => message.includes(`<@&${id}>`));
    const mentions = {everyone: everyoneInserted && /(?<!\w)@everyone\b/.test(message), roles, users};
    const labels = [
      ...(mentions.everyone ? ["@everyone"] : []),
      ...roles.map(id => `@${selectedRoles.get(id)}`),
      ...(users.length ? [`${users.length} personne${users.length > 1 ? "s" : ""}`] : []),
    ];
    const targets = [...new Map([[targetKey(primary), primary], ...destinations]).values()];
    const pending = targets.filter(target => !deliveries.has(targetKey(target)));
    if (!pending.length) return;
    const summary = pending.slice(0, 12).map(target => `• ${target.label}`).join("\n")
      + (pending.length > 12 ? `\n• ${pending.length - 12} autre(s) salon(s) sélectionné(s)` : "");
    const confirmation = `Publier ce message dans ${pending.length} salon(s) ?\n\n${summary}\n\nMentions : ${labels.join(", ") || "aucune"}.${targets.some(target => target.guild !== primary.guild) && (users.length || roles.length) ? "\nLes rôles et personnes seront mentionnés uniquement dans le serveur principal." : ""}`;
    if (!await ask(confirmation, {accept: "Publier"})) return;
    const send = byId("announcement-send");
    const fields = [send, guildSelect, channelSelect, textInput, fileInput, extraGuild, extraChannel, extraAdd,
      byId("announcement-clear"), byId("announcement-refresh"), byId("mention-fields"), ...byId("extra-list").querySelectorAll("button")];
    const previous = fields.map(field => field.disabled);
    fields.forEach(field => { field.disabled = true; });
    send.textContent = `Publication 0 / ${pending.length}`;
    try {
      const image = file ? await readFile(file) : undefined;
      const failures = new Map();
      for (const [index, target] of pending.entries()) {
        const key = targetKey(target);
        if (!nonces.has(key)) nonces.set(key, Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, "0")).join(""));
        const differentGuild = target.guild !== primary.guild;
        let content = message;
        if (differentGuild) {
          for (const role of roles) content = content.replaceAll(`<@&${role}>`, "");
          for (const user of users) content = content.replaceAll(`<@${user}>`, "");
        }
        try {
          const result = await request("/mxrp/api/annonces/publier", {
            guild: target.guild, channel: target.channel, message: content, image, nonce: nonces.get(key),
            mentions: differentGuild ? {everyone: mentions.everyone} : mentions,
          });
          deliveries.set(key, result);
        } catch (error) {
          failures.set(key, error.message);
        }
        send.textContent = `Publication ${index + 1} / ${pending.length}`;
      }
      if (failures.size) {
        showDeliveries(targets, failures);
        notice(`${targets.length - failures.size} sur ${targets.length} envoyé(s). Relance la publication pour réessayer les salons en échec.`, "error");
      } else {
        const results = new Map(deliveries);
        textInput.value = fileInput.value = "";
        displayFile();
        resetMentions();
        destinations.clear();
        renderDestinations();
        for (const [key, result] of results) deliveries.set(key, result);
        showDeliveries(targets);
        notice(`Message publié dans ${targets.length} salon(s).`, "success");
      }
    } finally {
      fields.forEach((field, index) => { field.disabled = previous[index]; });
      send.textContent = "Publier sur Discord";
    }
  });
});
perform(load);


byId("first-run-guide").addEventListener("close", event => {
  localStorage.setItem("mxrp:setup-guide-seen", "1");
  if (event.currentTarget.returnValue === "guide") {
    byId("host-settings-tab").click();
    showBotSettings("guide");
  }
});

for (const button of byId("first-run-guide").querySelectorAll("button")) {
  button.onclick = () => byId("first-run-guide").close(button.value);
}

const giveawayForm = byId("giveaway-form");
const giveawayStatus = byId("giveaway-status");
let giveawayLoad = 0;
let editedGiveaway = "";
const giveawayDate = giveawayForm.elements.until;
const localTime = value => {
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
function setGiveawayEditor(entry) {
  editedGiveaway = entry?.id || "";
  const editing = Boolean(entry);
  byId("giveaway-form-title").textContent = uiText(editing ? "Modifier le lot et les messages" : "Créer un giveaway");
  byId("giveaway-submit").textContent = uiText(editing ? "Enregistrer" : "Publier le giveaway");
  byId("giveaway-cancel-edit").hidden = !editing;
  byId("giveaway-creation-fields").hidden = byId("giveaway-creation-fields").disabled = editing;
  for (const name of ["prize", "publicMessage", "privateMessage"]) {
    const input = giveawayForm.elements[name];
    input.value = entry?.[name] || input.defaultValue;
    input.dispatchEvent(new Event("editor:refresh"));
  }
  byId("giveaway-public-editor").open = byId("giveaway-private-editor").open = editing;
}
byId("giveaway-cancel-edit").onclick = () => setGiveawayEditor();
giveawayForm.addEventListener("invalid", event => {
  const editor = event.target.closest("details");
  if (editor) editor.open = true;
}, true);
const giveawayPath = guild => `/mxrp/api/configuration/${guild}/giveaways`;

function renderGiveaways(entries) {
  byId("giveaway-list").replaceChildren(...entries.map(entry => {
    const row = element("li", "", "panel");
    row.append(element("strong", entry.prize.split(/\r?\n/, 1)[0], "giveaway-prize-name"), element("p",
      `${entry.participantCount} · ${uiText("Participants")} · ${new Date(entry.until).toLocaleString(document.documentElement.lang)}`,
      "context"));
    const link = element("a", uiText("Voir sur Discord"));
    link.href = `https://discord.com/channels/${entry.guild}/${entry.channel}/${entry.message}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const controls = element("div", "", "actions");
    controls.append(link);
    if (entry.state === "open") {
      const edit = element("button", uiText("Modifier le lot et les messages"), "quiet");
      edit.onclick = () => {
        setGiveawayEditor(entry);
        byId("giveaway-prize").focus();
      };
      controls.append(edit);
      for (const [action, label] of [["draw", "Tirer maintenant"], ["cancel", "Annuler le giveaway"]]) {
        const button = element("button", uiText(label), "quiet");
        button.onclick = async () => {
          if (await ask(uiText(label) + " ?", {accept: label, danger: action === "cancel"})) void changeGiveaway({action, id: entry.id});
        };
        controls.append(button);
      }
    } else {
      controls.append(element("span", uiText(entry.state === "cancelled" ? "Annulé" : "Terminé"), "context"));
      if (entry.delivery?.public === "unavailable") controls.append(element("span", uiText("Annonce indisponible"), "context"));
      const missed = Object.values(entry.delivery?.private || {}).filter(value => value === "unavailable").length;
      if (missed) controls.append(element("span", missed + " · " + uiText("Messages privés non remis"), "context"));
    }
    const remove = element("button", uiText("Supprimer le giveaway"), "quiet danger");
    remove.onclick = async () => {
      if (await ask("Supprimer le giveaway et son message Discord ?", {accept: "Supprimer", danger: true}))
        void changeGiveaway({action:"delete", id:entry.id});
    };
    controls.append(remove);
    row.append(controls);
    return row;
  }));
}

async function loadGiveaways() {
  const guild = serverContext.value;
  const load = ++giveawayLoad;
  const current = () => load === giveawayLoad && guild === serverContext.value && section === "giveaways";
  giveawayForm.hidden = true;
  if (editedGiveaway) setGiveawayEditor();
  giveawayDate.min = localTime(Date.now());
  if (!giveawayDate.value || giveawayDate.value <= giveawayDate.min) giveawayDate.value = localTime(Date.now() + 3600000);
  byId("giveaway-timezone").textContent = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  renderGiveaways([]);
  giveawayStatus.textContent = uiText(guild ? "Chargement…" : "Choisis un serveur Discord.");
  if (!guild) return;
  try {
    const [entries, rooms] = await Promise.all([request(giveawayPath(guild)),
      request(`/mxrp/api/annonces/salons/${guild}`)]);
    if (!current()) return;
    options(giveawayForm.elements.channel, uiText("Choisir un salon"), rooms.filter(room => room.type === 0), room => room.name);
    renderGiveaways(entries);
    giveawayStatus.textContent = entries.length ? "" : uiText("Aucun giveaway sur ce serveur.");
    giveawayForm.hidden = false;
  } catch (error) {
    if (current()) giveawayStatus.textContent = error.message;
  }
}
function changeGiveaway(body) {
  const guild = serverContext.value;
  if (!guild) return;
  return perform(async () => {
    const entries = await request(giveawayPath(guild), body);
    if (section !== "giveaways" || guild !== serverContext.value) return;
    if (body.action === "create") {
      giveawayForm.elements.prize.value = "";
      giveawayForm.elements.prize.dispatchEvent(new Event("editor:refresh"));
    }
    if (body.action === "edit" || (body.action === "delete" && editedGiveaway === body.id)) setGiveawayEditor();
    renderGiveaways(entries);
    giveawayStatus.textContent = uiText(body.action === "delete" ? "Giveaway supprimé." : "Giveaway mis à jour.");
  });
}
byId("giveaways-tab").onclick = () => {
  void openSection("giveaways", loadGiveaways);
};
byId("giveaway-refresh").onclick = loadGiveaways;
serverContext.addEventListener("change", () => { if (section === "giveaways") void loadGiveaways(); });
giveawayForm.onsubmit = event => {
  event.preventDefault();
  const {channel, prize, until, winners, publicMessage, privateMessage} = giveawayForm.elements;
  const editable = {prize:prize.value, publicMessage:publicMessage.value, privateMessage:privateMessage.value};
  void changeGiveaway(editedGiveaway ? {action:"edit", id:editedGiveaway, ...editable}
    : {action:"create", channel:channel.value, until:new Date(until.value).getTime(),
      winners:winners.valueAsNumber, ...editable});
};

async function refreshDevicePower() {
  if (document.hidden || byId("home-view").hidden || byId("device-power").hidden || powerRequest) return;
  powerRequest = request("/api/device-power");
  try {
    const data = await powerRequest;
    const format = new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits: 1});
    byId("device-level").textContent = Number.isFinite(data.level) ? format.format(data.level) + " %" : "—";
    byId("device-temperature").textContent = Number.isFinite(data.temperature) ? format.format(data.temperature) + " °C" : "—";
    byId("device-charge").textContent = uiText(({2:"En charge",3:"Sur batterie",4:"Recharge en pause",5:"Charge complète"})[data.charge] || "—");
    byId("device-thermal").textContent = uiText(["Normal","Léger","Modéré","Élevé","Critique","Urgence","Arrêt imminent"][data.thermal] || "—");
  } catch {
    for (const id of ["device-level","device-temperature","device-charge","device-thermal"]) byId(id).textContent = "—";
  } finally { powerRequest = null; }
}
setInterval(refreshDevicePower, 30000);
document.addEventListener("visibilitychange", refreshDevicePower);
