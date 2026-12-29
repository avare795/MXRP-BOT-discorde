'use strict';
(() => {
const aliases = { server: 'configuration-guild', journal: 'moderation-journal', commands: 'publish-native-commands', status: 'host-state', invite: 'host-invite' };
const byId = id => document.getElementById(aliases[id] || id);
let models = {};
let details = null;
let pending = false;
let selection = 0;
let deployment = null;
let targetRequest = 0;
let editorColors = {};
const publicationFields = ['staff','moderationCategory','moderationChannel','ticketCategory','ticketArchive','ticketPanel','rolePanel','rulesChannel','motives','selfRoles','ticketMessage','rulesMessage','entryRole','staffCommands','staffMessage'];
const guild = () => byId('server').value;
const notify = (text, error = false) => notice(text, error ? 'error' : 'success');
const lines = value => value.split(/\r?\n/).map(entry => entry.trim()).filter(Boolean);
const names = { avertir: 'Avertissement', timeout: 'Timeout', 'lever-timeout': 'Fin du timeout', expulser: 'Expulsion', bannir: 'Bannissement', debannir: 'Débannissement', nettoyer: 'Nettoyage' };

const api = (path, body) => request('/api/' + path, body);

function controls() {
  document.querySelectorAll('.requires-server').forEach(button => { button.disabled = pending || !guild(); });
  document.querySelectorAll('.requires-details').forEach(button => { button.disabled = pending || !details || !Array.isArray(details.rules); });
  for (const id of ['options', 'alert-routing', 'purge']) byId(id).querySelector('button').disabled = pending || !details;
  byId('templates').disabled = pending;
  byId('editor').querySelectorAll('button').forEach(button => { button.disabled = pending; });
  byId('template-save').disabled = pending;
  byId('delete-template').disabled = pending;
  byId('bot-token-save').disabled = pending;
  byId('cancel-token-replacement').disabled = pending;
  byId('template-confirm').disabled = pending || !deployment;
  const model = models[byId('templates').value];
  byId('apply').disabled = pending || !model || Boolean(guild() && model.setup && byId('template-moderation').disabled);
  byId('template-update').disabled = pending || !model || !guild();
  byId('template-recruitment').disabled = pending || !guild();
  byId('template-cards').querySelectorAll('button').forEach(button => { button.disabled = pending; });
  byId('duplicate').disabled = pending || !model;
  const note = byId('template-deploy-note');
  if (pending) note.textContent = 'Chargement en cours…';
  else if (!guild()) note.textContent = 'Sélectionne le serveur Discord. S’il manque dans la liste, invite le bot puis actualise.';
  else if (model?.setup && byId('template-moderation').disabled) note.textContent = 'Recherche des salons de modération…';
  else note.textContent = 'Le bouton ouvre un aperçu à confirmer avant de modifier le serveur.';
}

let queued = null;
async function run(task, background = false) {
  if (pending) {
    if (background) queued = task;
    return;
  }
  pending = true;
  controls();
  if (!background) notice('Opération en cours…', 'busy');
  try {
    const message = await task();
    if (message || !background) notify(message || '');
  } catch (error) { notify(error.message, true); }
  finally {
    pending = false;
    controls();
    const next = queued;
    queued = null;
    if (next) void run(next, true);
  }
}

function options(id, values, placeholder, preferred = byId(id).value) {
  const field = byId(id);
  field.replaceChildren();
  if (placeholder) field.add(new Option(placeholder, ''));
  for (const [value, name] of values) field.add(new Option(name, value));
  if (Array.from(field.options).some(option => option.value === preferred)) field.value = preferred;
}

let configuredToken = null;
let replacingToken = false;
function showTokenReplacement(open) {
  replacingToken = open;
  byId("bot-token").hidden = configuredToken && !open;
  byId("open-token-replacement").hidden = !configuredToken || open;
  byId("cancel-token-replacement").hidden = !open;
  byId("bot-token-title").textContent = uiText(configuredToken ? "Remplacer le jeton" : "Enregistrer un jeton");
  if (!open) byId("bot-secret").value = "";
}
byId("open-token-replacement").onclick = () => {
  byId("bot-token-result").textContent = "";
  showTokenReplacement(true);
  byId("bot-secret").focus();
};
byId("cancel-token-replacement").onclick = () => {
  showTokenReplacement(false);
  byId("bot-token-result").textContent = "";
  byId("open-token-replacement").focus();
};

async function state() {
  const info = await api('status');
  byId('status').textContent = info.discord;
  if (info.bot) byId('active-bot-name').textContent = info.bot;
  if (configuredToken !== Boolean(info.configured)) {
    configuredToken = Boolean(info.configured);
    showTokenReplacement(false);
  }
  return info;
}

async function connect() {
  const info = await state();
  if (nativeView === 'models') await loadTemplates();
  if (nativeView === 'host-settings') {
    void loadDeviceUpdate();
    byId('invite').hidden = !info.invite;
    if (info.invite) byId('invite').href = info.invite;
    else byId('invite').removeAttribute('href');
    return;
  }
  if (!info.configured) {
    byId('invite').hidden = true;
    renderDetails(null);
    return;
  }
  const result = await api('guilds');
  const invitation = info.invite;
  byId('invite').hidden = !invitation;
  if (invitation) byId('invite').href = invitation;
  else byId('invite').removeAttribute('href');
  await loadDetails();
  return result.guilds.length ? '' : 'Invite le bot sur le serveur Discord de ton choix, puis actualise.';
}

const builtInModels = new Set(["team", "boutique", "team-en", "boutique-en"]);
const templateLanguage = byId("template-language");
templateLanguage.value = preferredPanelLanguage("templateLanguage", templateLanguage);

function visibleModels() {
  return Object.entries(models).filter(([id, model]) => !builtInModels.has(id)
    || (model.language || "fr") === templateLanguage.value);
}
function showTemplateLibrary(preferred) {
  options('templates', visibleModels().map(([id, model]) => [id, model.name]), '', preferred);
  renderTemplateCards();
  preview();
}
async function loadTemplates(preferred) {
  models = await api('templates');
  showTemplateLibrary(preferred);
}
templateLanguage.addEventListener("change", () => {
  void savePanelLanguage("templateLanguage", templateLanguage.value);
  const old = byId("templates").value.replace(/-en$/, "");
  showTemplateLibrary(templateLanguage.value === "en" && builtInModels.has(old) ? old + "-en" : old);
  controls();
});
function renderTemplateCards() {
  const panel = byId('template-cards');
  panel.replaceChildren();
  for (const [key, model] of visibleModels()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'template-card';
    button.dataset.template = key;
    const name = document.createElement('strong');
    name.textContent = model.name;
    const detail = document.createElement('span');
    const channels = model.categories.reduce((total, category) => total + category.text.length + category.voice.length, 0);
    const count = (amount, label) => amount + ' ' + label + (amount === 1 ? '' : 's');
    detail.textContent = [count(model.categories.length, 'catégorie'), count(channels, 'salon'),
      count(model.roles.length, 'rôle')].join(' · ');
    button.append(name, detail);
    button.onclick = () => {
      byId('templates').value = key;
      preview();
      controls();
    };
    panel.append(button);
  }
}

function preview() {
  const container = byId('preview');
  container.replaceChildren();
  const modelKey = byId('templates').value;
  const model = models[modelKey];
  for (const button of byId('template-cards').querySelectorAll('button'))
    button.setAttribute('aria-pressed', String(button.dataset.template === modelKey));
  byId('delete-template').hidden = !model || builtInModels.has(modelKey);
  byId('template-options').hidden = !model?.setup;
  byId('template-publish-label').textContent = model?.setup?.entryRole
    ? 'Publier les panneaux de tickets et de modération'
    : 'Publier les panneaux, les rôles à choisir et le règlement';
  byId('template-publish').closest('label').hidden = builtInModels.has(modelKey);
  byId('template-required-rules').hidden = !model?.setup?.entryRole;
  invalidatePreview();
  void loadModerationTargets();
  if (!model) return;
  const roles = document.createElement('p');
  roles.className = 'template-roles';
  for (const name of model.roles) {
    const badge = document.createElement('span');
    const color = model.roleColors?.[name];
    if (Number.isInteger(color)) badge.style.borderColor = '#' + color.toString(16).padStart(6, '0');
    badge.textContent = name;
    roles.append(badge);
  }
  const list = document.createElement('ul');
  list.className = 'template-categories';
  for (const category of model.categories) {
    const item = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = category.name;
    const children = document.createElement('div');
    children.className = 'context template-category-channels';
    const parts = [...category.text.map(name => '#' + name), ...category.voice];
    for (const name of parts) {
      const channel = document.createElement('span');
      channel.textContent = name;
      children.append(channel);
    }
    item.append(heading);
    if (category.privateRole) {
      const access = document.createElement('span');
      access.className = 'context';
      access.textContent = ' · Accès ' + category.privateRole;
      item.append(access);
    }
    if (parts.length) item.append(children);
    list.append(item);
  }
  container.append(roles, list);
}

function field(title, control) {
  const label = document.createElement('label');
  label.append(title, control);
  return label;
}
function renamedEntries(value) {
  const aliases = Object.create(null);
  const names = lines(value).map(line => {
    const parts = line.split('→').map(part => part.trim());
    if (parts.length === 1) return line;
    if (parts.length !== 2 || parts.some(part => !part)) throw new Error('Utilise ancien → nouveau pour un renommage.');
    aliases[parts[1]] = parts[0];
    return parts[1];
  });
  return {names, aliases};
}
const editableNames = (names, aliases = {}) => names.map(name => aliases[name] ? aliases[name] + ' → ' + name : name).join('\n');
function showEveryonePermissions(values = {}) {
  for (const select of byId('template-everyone').querySelectorAll('select'))
    select.value = typeof values[select.name] === 'boolean' ? String(values[select.name]) : '';
}
function updateRoleChoices() {
  const list = byId('template-role-options');
  list.replaceChildren(...lines(byId('template-roles').value).map(role => role.split("→").at(-1).trim()).map(role => new Option(role, role)));
}
byId('template-roles').addEventListener('input', updateRoleChoices);

function category(values = {}) {
  const box = document.createElement('fieldset');
  const previous = document.createElement('input');
  previous.name = 'previous';
  previous.maxLength = 80;
  previous.value = values.previousName || '';
  previous.placeholder = values.name || 'Facultatif';
  const title = document.createElement('legend');
  title.className = 'sr-only';
  title.textContent = values.name || 'Nouvelle catégorie';
  const name = document.createElement('input');
  name.required = true;
  name.maxLength = 80;
  name.value = values.name || '';
  name.name = 'category';
  name.placeholder = 'Ex. Paddock';
  const role = document.createElement('input');
  role.maxLength = 80;
  role.value = values.privateRole || '';
  role.name = 'privateRole';
  role.setAttribute('list', 'template-role-options');
  role.placeholder = '@everyone';
  const syncAccess = document.createElement('input');
  syncAccess.type = 'checkbox';
  syncAccess.name = 'syncAccess';
  syncAccess.checked = values.syncAccess === true;
  const text = document.createElement('textarea');
  text.rows = 3;
  text.value = editableNames(values.text || [], values.textAliases);
  text.name = 'text';
  text.placeholder = 'discussion\nannonces';
  const voice = document.createElement('textarea');
  voice.rows = 3;
  voice.value = editableNames(values.voice || [], values.voiceAliases);
  voice.name = 'voice';
  voice.placeholder = 'Paddock';
  const row = document.createElement('div');
  row.className = 'template-input-grid';
  row.append(field('Nom de la catégorie', name), field('Rôle autorisé', role), field('Ancien nom pour réutiliser la catégorie', previous), field('Remplacer les permissions des salons existants', syncAccess));
  const channels = document.createElement('div');
  channels.className = 'template-input-grid template-channel-grid';
  channels.append(field('Salons textuels · un par ligne', text), field('Salons vocaux · un par ligne', voice));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'quiet';
  remove.textContent = 'Retirer';
  const heading = document.createElement('h4');
  const updateHeading = () => {
    heading.textContent = name.value.trim() || 'Nouvelle catégorie';
    title.textContent = heading.textContent;
    remove.setAttribute('aria-label', 'Retirer la catégorie ' + heading.textContent);
  };
  name.addEventListener('input', updateHeading);
  updateHeading();
  remove.onclick = () => {
    box.remove();
    byId('add-category').focus();
  };
  const header = document.createElement('div');
  header.className = 'template-category-heading';
  header.append(heading, remove);
  box.append(title, header, row, channels);
  byId('categories').append(box);
  return name;
}

function renderDetails(value) {
  details = value;
  const channels = details?.channels || [];
  const text = channels.filter(channel => channel.type === 0).map(channel => [channel.id, '#' + channel.name]);
  options('purge-channel', text, 'Choisir un salon', '');
  options('alerts', text, 'Sans alertes', details?.alerts || '');
  options('tickets', channels.filter(channel => channel.type === 4).map(channel => [channel.id, channel.name]), 'Tickets désactivés', details?.tickets || '');
  options('staff', (details?.roles || []).filter(role => !role.managed && role.id !== guild()).map(role => [role.id, role.name]), 'Choisir un rôle', details?.staff || '');
  const list = byId('journal');
  list.replaceChildren();
  const serious = ['expulser', 'bannir'], warnings = ['avertir', 'timeout', 'nettoyer'];
  const who = id => /^\d{16,22}$/.test(id || '') ? (channels.find(channel => channel.id === id)?.name.replace(/^/, '#') || 'ID ' + id) : id;
  for (const log of details?.journal || []) {
    const item = element('li', '', 'journal-entry');
    const badge = element('span', uiText(names[log.action] || log.action), 'journal-action');
    badge.dataset.level = serious.includes(log.action) ? 'danger' : warnings.includes(log.action) ? 'warn' : 'calm';
    const text = element('div', '');
    text.append(element('strong', who(log.target)));
    if (log.reason) text.append(element('span', log.reason));
    const date = element('time', new Date(log.date).toLocaleString(document.documentElement.lang, {dateStyle: 'short', timeStyle: 'short'}));
    const meta = element('div', '', 'journal-meta');
    meta.append(date, element('span', uiText('Par') + ' ' + who(log.actor)));
    item.append(badge, text, meta);
    list.append(item);
  }
  if (!list.children.length) {
    const item = document.createElement('li');
    item.textContent = 'Aucune action enregistrée.';
    list.append(item);
  }
  const mention = details?.rules?.find(rule => rule.name === 'MXRP • Mentions' && rule.enabled);
  const words = details?.rules?.find(rule => rule.name === 'MXRP • Mots et invitations' && rule.enabled);
  const invitePatterns = ['*discord.gg/*', '*discord.com/invite/*', '*discordapp.com/invite/*'];
  const filters = words?.trigger_metadata?.keyword_filter || [];
  byId('mentions').value = mention?.trigger_metadata?.mention_total_limit || 0;
  byId('invites').checked = invitePatterns.every(pattern => filters.includes(pattern));
  byId('keywords').value = filters.filter(pattern => !byId('invites').checked || !invitePatterns.includes(pattern)).join('\n');
  byId('automod-hint').textContent = details?.automodError || 'Règles exécutées par Discord, y compris si le téléphone est hors ligne.';
}
async function loadDetails() {
  const ticket = ++selection;
  const selected = guild();
  renderDetails(null);
  if (!selected) return;
  const value = await api('details?guild=' + encodeURIComponent(selected));
  if (selection === ticket && guild() === selected) renderDetails(value);
}

function post(path, values) { return api(path, { ...values, guild: guild() }); }
function confirmation(label, accept) { return ask(label + '\n' + uiText('Serveur') + ' : ' + byId('server').selectedOptions[0]?.textContent, {accept, danger: true}); }
function form(id, handler) {
  byId(id).addEventListener('submit', event => { event.preventDefault(); run(handler); });
}

form('bot-token', async () => {
  const box = byId('bot-secret');
  const feedback = byId('bot-token-result');
  if (configuredToken && (!replacingToken || !await ask(uiText("Confirmer le remplacement du jeton de ce bot ?")
      + "\n" + byId("active-bot-name").textContent, {accept: "Remplacer"}))) return;
  feedback.textContent = 'Vérification auprès de Discord…';
  let verified;
  try {
    verified = await api('bot-token', {token: box.value, confirmReplacement: configuredToken === true && replacingToken});
  } catch (error) {
    feedback.textContent = error.message;
    return;
  }
  configuredToken = true;
  showTokenReplacement(false);
  const saved = 'Jeton accepté par Discord et enregistré pour ' + verified.bot + '.';
  feedback.textContent = saved;
  renderBotOverview({configured: true, connected: false, bot: verified.bot,
    discord: 'Discord • connexion en cours', invite: verified.invite});
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    try {
      const current = await state();
      if (current.configured && attempt > 1) {
        await loadServerList(true);
        await connect();
        break;
      }
    } catch {
      // The service briefly reloads after the token is saved.
    }
  }
  return saved;
});
form('editor', async () => {
  const modelKey = byId('template-key').value.trim();
  const categories = [...byId('categories').querySelectorAll('fieldset')].map(box => {
    const name = box.querySelector('[name=category]').value.trim();
    const previous = box.querySelector('[name=previous]');
    const text = renamedEntries(box.querySelector('[name=text]').value);
    const voice = renamedEntries(box.querySelector('[name=voice]').value);
    const role = box.querySelector('[name=privateRole]').value.trim();
    return {name, previousName: previous.value.trim() || (previous.placeholder !== name && previous.placeholder !== 'Facultatif' ? previous.placeholder : ''),
      privateRole: role, syncAccess: box.querySelector('[name=syncAccess]').checked, text: text.names, textAliases: text.aliases, voice: voice.names, voiceAliases: voice.aliases};
  });
  const {names: roles, aliases: roleAliases} = renamedEntries(byId('template-roles').value);
  const everyone = Object.fromEntries([...byId('template-everyone').querySelectorAll('select')]
    .filter(select => select.value).map(select => [select.name, select.value === 'true']));
  const template = { name: byId('template-name').value.trim(), roles, roleAliases, everyone, categories,
    roleColors: Object.fromEntries(roles.filter(role => Number.isInteger(editorColors[role])).map(role => [role, editorColors[role]]))
  };
  if (byId('template-setup-enabled').checked) {
    const editor = byId('template-setup-editor');
    template.setup = Object.fromEntries(publicationFields.map(key => {
      const value = editor.querySelector('[name=' + key + ']').value.trim();
      return [key, ['motives','selfRoles'].includes(key) ? lines(value) : value];
    }));
  }
  await api('template-save', { key: modelKey, template });
  await loadTemplates(modelKey);
  closeTemplateEditor();
  return 'Modèle enregistré.';
});
let memberMatch = null;
let memberTimer;
let memberRevision = 0;
const typedMemberId = () => {
  const value = byId('member').value.trim();
  return /^(\d{16,22})$/.exec(value)?.[1] || /^<@!?(\d{16,22})>$/.exec(value)?.[1] || '';
};

function findMember() {
  const revision = ++memberRevision;
  clearTimeout(memberTimer);
  const input = byId('member'), results = byId('member-results'), state = byId('member-feedback');
  const server = guild(), query = input.value.trim().replace(/^@/, '');
  memberMatch = null;
  results.replaceChildren();
  results.hidden = true;
  if (!server) { state.textContent = 'Choisis le serveur pour rechercher un membre.'; return; }
  if (typedMemberId()) { state.textContent = 'Identifiant Discord renseigné.'; return; }
  if (query.length < 2) { state.textContent = 'Tape au moins deux caractères du pseudo, ou colle une mention Discord.'; return; }
  state.textContent = 'Recherche en cours…';
  memberTimer = setTimeout(async () => {
    try {
      const members = await api('member-search?guild=' + encodeURIComponent(server) + '&q=' + encodeURIComponent(query));
      if (revision !== memberRevision || guild() !== server) return;
      for (const member of members) {
        const button = document.createElement('button');
        button.type = 'button';
        const display = document.createElement('strong');
        display.textContent = member.display;
        const username = document.createElement('span');
        username.textContent = '@' + member.username;
        button.append(display, username);
        button.onclick = () => {
          memberMatch = member;
          input.value = '@' + member.username;
          results.hidden = true;
          state.textContent = 'Membre sélectionné · ' + member.display;
          input.focus();
        };
        results.append(button);
      }
      results.hidden = members.length === 0;
      state.textContent = members.length ? 'Sélectionne le membre à modérer.' : 'Aucun membre trouvé sur ce serveur.';
    } catch (error) {
      if (revision === memberRevision) state.textContent = error.message;
    }
  }, 300);
}
byId('member').addEventListener('input', findMember);
byId('server').addEventListener('change', () => {
  byId('member').value = '';
  findMember();
});

form('action', async () => {
  const action = byId('action-type').value;
  const target = memberMatch?.id || typedMemberId();
  if (!target) throw new Error('Choisis un membre dans les résultats, ou colle sa mention Discord ou son identifiant.');
  if (!await confirmation(names[action] + ' · ' + (memberMatch ? memberMatch.display + ' (@' + memberMatch.username + ')' : target), names[action])) return;
  await post('moderate', { action, target, reason: byId('reason').value, minutes: +byId('minutes').value });
  await loadDetails();
  return 'Action enregistrée.';
});
form('purge', async () => {
  const count = +byId('count').value;
  if (!await confirmation('Supprimer jusqu’à ' + count + ' messages récents ?', 'Supprimer')) return;
  const result = await post('purge', { channel: byId('purge-channel').value, count });
  await loadDetails();
  return result.deleted + ' message(s) supprimé(s).';
});
form('options', async () => {
  await post('options', { staff: byId('staff').value, tickets: byId('tickets').value });
  await loadDetails();
  return 'Réglages enregistrés.';
});
form('alert-routing', async () => {
  await post('options', { alerts: byId('alerts').value });
  await loadDetails();
  return 'Destination des alertes enregistrée.';
});
form('automod', async () => {
  await post('automod', { mentions: +byId('mentions').value, invites: byId('invites').checked, keywords: byId('keywords').value });
  await loadDetails();
  return 'Règles AutoMod appliquées.';
});
let updatePoll;
const updateStatus = byId('device-update-status');
function renderDeviceUpdate(state) {
  clearTimeout(updatePoll);
  const check = byId('device-update-check');
  check.disabled = state.running;
  updateStatus.textContent = state.ready
    ? 'Version ' + state.version + ' prête. Touche la notification sur le téléphone ou ouvre MXRP → Mettre à jour MXRP.'
    : state.message || 'Recherche dans les Releases GitHub publiques.';
  if (state.running && nativeView === 'host-settings') updatePoll = setTimeout(loadDeviceUpdate, 2500);
}
async function loadDeviceUpdate() {
  try { renderDeviceUpdate(await api('device-update')); }
  catch (error) { updateStatus.textContent = error.message; }
}
async function startDeviceUpdate(body) {
  const check = byId('device-update-check');
  check.disabled = true;
  updateStatus.textContent = 'Démarrage…';
  try { renderDeviceUpdate(await api('device-update', body)); }
  catch (error) {
    check.disabled = false;
    updateStatus.textContent = error.message;
  }
}
byId('device-update-check').onclick = () => startDeviceUpdate({});
byId('commands').onclick = () => run(async () => { await post('commands', {}); return 'Commandes publiées sur ce serveur.'; });
byId('templates').onchange = preview;
const nativeViews = ['models', 'moderation', 'host-settings', 'tickets', 'honeypot', 'commands'];
let nativeView = null;
document.addEventListener('host:section', event => {
  nativeView = event.detail;
  if (replacingToken && nativeView !== 'host-settings') showTokenReplacement(false);
  if (nativeViews.includes(nativeView)) run(connect, true);
});
document.addEventListener('host:authenticated', () => {
  if (nativeViews.includes(nativeView)) run(connect, true);
});
byId('server').addEventListener('change', () => {
  if (nativeViews.includes(nativeView) && nativeView !== 'host-settings') loadDetails().then(controls).catch(error => notify(error.message, true));
});
byId('add-category').onclick = () => category().focus();
byId('duplicate').onclick = () => {
  const modelKey = byId('templates').value;
  const model = models[modelKey];
  if (!model) return;
  byId('template-key').value = builtInModels.has(modelKey) ? modelKey + '-perso' : modelKey;
  byId('template-name').value = model.name;
  byId('template-roles').value = editableNames(model.roles, model.roleAliases);
  showEveryonePermissions(model.everyone);
  byId('categories').replaceChildren();
  model.categories.forEach(category);
  editorColors = model.roleColors || {};
  byId('template-setup-enabled').checked = Boolean(model.setup);
  byId('template-setup-editor').hidden = !model.setup;
  for (const key of publicationFields) {
    const value = model.setup?.[key];
    const input = byId('template-setup-editor').querySelector('[name=' + key + ']');
    input.value = Array.isArray(value) ? value.join('\n') : value || '';
    input.dispatchEvent(new Event('editor:refresh'));
  }
  showTemplateEditor();
};
function showTemplateEditor() {
  updateRoleChoices();
  byId('template-overview').hidden = true;
  const shell = byId('template-editor-shell');
  shell.hidden = false;
  shell.scrollIntoView({block: 'start'});
  byId('template-name').focus({preventScroll: true});
}
function closeTemplateEditor() {
  byId('template-editor-shell').hidden = true;
  byId('template-overview').hidden = false;
  byId('template-new').focus();
}
byId('template-editor-back').onclick = closeTemplateEditor;
byId('template-new').onclick = () => {
  byId('editor').reset();
  byId('categories').replaceChildren();
  byId('template-setup-editor').hidden = true;
  editorColors = {};
  showEveryonePermissions();
  category();
  showTemplateEditor();
};
byId('delete-template').onclick = () => run(async () => {
  const modelKey = byId('templates').value;
  if (!await ask('Supprimer le modèle « ' + models[modelKey].name + ' » ?', {accept: 'Supprimer', danger: true})) return;
  await api('template-delete', { key: modelKey });
  await loadTemplates();
  if (byId('template-key').value === modelKey) {
    byId('editor').reset();
    byId('categories').replaceChildren();
    byId('template-setup-editor').hidden = true;
    editorColors = {};
  showEveryonePermissions();
    category();
  }
  return 'Modèle supprimé du tableau de bord.';
});
function invalidatePreview() {
  deployment = null;
  byId('template-confirmation').hidden = true;
  byId('template-confirm').disabled = true;
}
async function loadModerationTargets() {
  const version = ++targetRequest;
  const server = guild();
  const control = byId('template-moderation');
  const placeholder = 'Créer ou réutiliser le salon du modèle';
  if (!server || !models[byId('templates').value]?.setup) {
    options('template-moderation', [], placeholder, '');
    control.disabled = false;
    controls();
    return;
  }
  control.disabled = true;
  controls();
  try {
    const result = await api('template-targets?guild=' + encodeURIComponent(server));
    if (version !== targetRequest) return;
    options('template-moderation', result.channels.map(item => [item.id,
      '#' + item.name + (result.suggested === item.id ? ' · suggéré' : '')]), placeholder, result.suggested);
  } catch (error) {
    if (version === targetRequest) {
      options('template-moderation', [], placeholder, '');
      notify(error.message, true);
    }
  } finally {
    if (version === targetRequest) {
      control.disabled = false;
      controls();
    }
  }
}

byId('template-setup-enabled').onchange = event => { byId('template-setup-editor').hidden = !event.target.checked; };
byId('template-moderation').onchange = invalidatePreview;
byId('template-publish').onchange = invalidatePreview;
byId('template-cancel').onclick = () => {
  const trigger = deployment?.updateExisting ? 'template-update' : 'apply';
  invalidatePreview();
  byId(trigger).focus();
};
byId('server').addEventListener('change', () => {
  invalidatePreview();
  if (nativeView === 'models') {
    controls();
    void loadModerationTargets();
  }
});
byId('apply').onclick = () => {
  if (!guild()) {
    byId('server').focus();
    notify('Choisis le serveur Discord avant d’appliquer le modèle.', true);
    return;
  }
  return run(() => previewDeployment(false));
};

byId('template-update').onclick = () => run(() => previewDeployment(true));
byId('template-recruitment').onclick = () => run(async () => {
  const selected = guild();
  const link = byId('template-recruitment-link');
  link.hidden = true;
  const result = await api('template-recruitment', {guild: selected, english: byId('templates').value === 'team-en'});
  if (selected !== guild()) return;
  const url = new URL(result.url);
  if (url.origin !== 'https://discord.com' || !url.pathname.startsWith('/channels/')) throw new Error('Lien de publication invalide.');
  link.href = url.href;
  link.hidden = false;
  return 'Message publié dans le salon de recrutement.';
});
byId('server').addEventListener('change', () => { byId('template-recruitment-link').hidden = true; });


async function previewDeployment(updateExisting) {
  invalidatePreview();
  byId('template-result').hidden = true;
  const server = guild(), key = byId('templates').value;
  const hasSetup = Boolean(models[key]?.setup);
  const body = { guild: server, key, updateExisting, moderation: hasSetup && !updateExisting ? byId('template-moderation').value : '',
    publish: hasSetup && byId('template-publish').checked };
  const result = await api('template-preview', body);
  if (server !== guild() || key !== byId('templates').value ||
      (hasSetup && ((!updateExisting && body.moderation !== byId('template-moderation').value) || body.publish !== byId('template-publish').checked))) return;
  deployment = {...body, signature: result.signature};
  byId('template-plan-title').textContent = updateExisting ? 'Vérifier la mise à jour' : 'Vérifier le déploiement';
  byId('template-confirm').textContent = updateExisting ? 'Confirmer la mise à jour' : 'Confirmer et appliquer';
  byId('template-plan-summary').textContent = result.model + ' sur ' + result.guild + ' · ' + result.changes.length + ' éléments à vérifier' +
    (result.publicationNotice ? '. ' + result.publicationNotice +
      (models[key]?.setup?.entryRole ? ' La connexion est nécessaire pour publier le règlement obligatoire.'
        : ' Réessaie une fois disponibles ou décoche la publication dans les options.') : '');
  const list = byId('template-plan');
  list.replaceChildren();
  for (const change of result.changes) {
    const item = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = change.action + ' · ' + change.kind + ' · ' +
      (change.before && change.before !== change.name ? change.before + ' → ' + change.name : change.name);
    const detail = document.createElement('span');
    detail.className = 'context';
    detail.textContent = [change.parent, change.access ? 'Accès ' + change.access : '', change.note].filter(Boolean).join(' · ');
    item.append(title);
    if (detail.textContent) item.append(detail);
    list.append(item);
  }
  byId('template-confirmation').hidden = false;
  byId('template-confirmation').scrollIntoView({block: 'start'});
}

byId('template-confirm').onclick = () => run(async () => {
  const plan = deployment;
  if (!plan || plan.guild !== guild()) return;
  invalidatePreview();
  const result = await api('template-apply', plan);
  const details = [result.created + ' créé(s)', result.modified + ' modifié(s)', result.published.length + ' publication(s)'];
  byId('template-result-status').textContent = details.join(' · ') + '.' + [result.welcomeStatus, result.error].filter(Boolean).map(message => ' ' + message).join('');
  const links = byId('template-result-links');
  links.replaceChildren();
  for (const message of result.published) {
    const url = new URL(message.url);
    if (url.origin !== 'https://discord.com' || !url.pathname.startsWith('/channels/')) continue;
    const item = document.createElement('li'), link = document.createElement('a');
    link.textContent = message.name;
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    item.append(link);
    links.append(item);
  }
  byId('template-result').hidden = false;
  byId('template-result').scrollIntoView({block: 'start'});
});
byId('action-type').onchange = event => { byId('duration').hidden = event.target.value !== 'timeout'; };
category();
controls();
})();
