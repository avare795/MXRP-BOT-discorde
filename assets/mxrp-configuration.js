(() => {
  const server = byId("configuration-guild");
  const ticketForms = byId("ticket-config-forms");
  const tickets = byId("configuration-tickets");
  const motiveList = byId("ticket-motive-list");
  const motivesField = byId("ticket-motives");
  const addMotive = byId("ticket-add-motive");
  const ticketToggle = byId("ticket-availability-toggle");
  const members = byId("configuration-members");
  const logs = byId("configuration-logs");
  const socialForm = byId("configuration-social");
  const socialSettings = byId("social-settings");
  const selfRolesSettings = byId("self-roles-settings");
  const selfRolesForm = byId("self-roles-form");
  const selfRoleChoices = byId("self-role-choices");
  const addSelfRole = byId("self-role-add");
  const honeypotForm = byId("honeypot-form");
  const automodForm = byId("automod-form");
  const statsForm = byId("stats-form");
  const statsLayout = byId("stats-settings");
  const tempVoiceForm = byId("temp-voice-form");
  const tempVoiceLayout = byId("temp-voice-layout");
  const panelLink = byId("configuration-panel-link");
  let settings = null;
  let settingsRequest = 0;
  let focusCaptcha = false;
  byId("open-captcha").onclick = () => { focusCaptcha = true; byId("honeypot-tab").click(); };

  function select(form, name) {
    return form.elements.namedItem(name);
  }

  function populate(selectField, prompt, entries, value) {
    options(selectField, prompt, entries, entry => entry.name);
    selectField.value = entries.some(entry => entry.id === value) ? value : "";
  }

  function rolePicker(container, {limit, placeholder, noun = "rôle", unavailable = () => false, onChange = () => {}}) {
    const dropdown = element("details", "", "ticket-role-picker");
    const summary = element("summary", "");
    const search = element("input", "");
    search.type = "search";
    search.placeholder = `Rechercher un ${noun}`;
    search.setAttribute("aria-label", search.placeholder);
    const choices = element("div", "", "ticket-role-choices");
    const badges = element("div", "", "ticket-role-badges");
    dropdown.append(summary, search, choices);
    container.append(dropdown, badges);
    let roles = [];
    let selected = new Set();

    function dot(role) {
      if (role.marker) {
        const mark = element("span", role.marker, "ticket-role-marker");
        mark.setAttribute("aria-hidden", "true");
        return mark;
      }
      const node = element("span", "", "ticket-role-dot");
      node.setAttribute("aria-hidden", "true");
      if (Number.isInteger(role.color) && role.color > 0 && role.color <= 0xffffff) {
        node.style.backgroundColor = `#${role.color.toString(16).padStart(6, "0")}`;
      }
      return node;
    }

    function renderChoices() {
      const input = search.value.trim().toLocaleLowerCase("fr");
      const query = noun === "salon" ? input.replace(/^[#♪]\s*/, "") : input;
      const available = roles.filter(role => !unavailable(role.id)
        && `${role.name} ${role.category || ""}`.toLocaleLowerCase("fr").includes(query));
      choices.replaceChildren(...available.map(role => {
        const checked = selected.has(role.id);
        const button = element("button", "", "ticket-role-option");
        button.type = "button";
        button.setAttribute("aria-pressed", String(checked));
        button.dataset.role = role.id;
        const mark = element("span", checked ? "✓" : "", "ticket-role-mark");
        mark.setAttribute("aria-hidden", "true");
        const label = element("span", role.name);
        if (role.category) label.append(element("small", role.category, "picker-option-category"));
        button.append(dot(role), label, mark);
        button.addEventListener("click", () => {
          if (checked) selected.delete(role.id);
          else if (limit === 1) selected = new Set([role.id]);
          else if (selected.size < limit) selected.add(role.id);
          else return notice(`Tu peux choisir jusqu’à ${limit} ${noun}s.`, "error");
          render();
          onChange();
          changed();
          if (limit === 1) {
            dropdown.open = false;
            summary.focus();
          } else {
            choices.querySelector(`[data-role="${role.id}"]`)?.focus();
          }
        });
        return button;
      }));
      if (!available.length) choices.append(element("p", query ? `Aucun ${noun} trouvé.` : `Aucun ${noun} disponible.`, "context"));
    }

    const changed = () => container.dispatchEvent(new Event("change", {bubbles: true}));
    function render() {
      const active = roles.filter(role => selected.has(role.id) && !unavailable(role.id));
      summary.textContent = active.length === 1 && limit === 1 ? active[0].name
        : active.length ? `${active.length} ${noun}${active.length > 1 ? "s sélectionnés" : " sélectionné"}` : placeholder;
      badges.replaceChildren(...active.map(role => {
        const chip = element("button", "", "ticket-role-chip");
        chip.type = "button";
        chip.setAttribute("aria-label", `Retirer ${role.name}`);
        if (role.category) chip.title = `${role.category} / ${role.name}`;
        chip.append(dot(role), element("span", role.name), element("span", "×", "ticket-role-remove"));
        chip.addEventListener("click", () => {
          selected.delete(role.id);
          render();
          onChange();
          changed();
          summary.focus();
        });
        return chip;
      }));
      renderChoices();
    }

    search.addEventListener("input", renderChoices);
    return {
      set(entries, ids) {
        roles = entries;
        selected = new Set(ids.filter(id => entries.some(role => role.id === id) && !unavailable(id)));
        search.value = "";
        dropdown.open = false;
        render();
      },
      exclude(ids) {
        for (const id of ids) selected.delete(id);
        render();
      },
      values() { return [...selected].filter(id => !unavailable(id)); },
    };
  }

  let motiveRows = [];
  const staffPicker = rolePicker(byId("ticket-staff-picker"), {
    limit: 10, placeholder: "Choisir les rôles admin",
    onChange: () => {
      for (const row of motiveRows) row.picker.exclude(staffPicker.values());
    },
  });

  const arrivalRolePicker = rolePicker(byId("arrival-role-picker"), {
    limit: 10, placeholder: "Choisir les rôles à attribuer à l’arrivée",
  });
  const arrivalPingPicker = rolePicker(byId("arrival-ping-picker"), {
    limit: 5, placeholder: "Choisir les salons des mentions éclair", noun: "salon",
  });

  function ticketAvailability() {
    const paused = Boolean(settings.ticketAvailability?.paused);
    const badge = byId("ticket-availability-state");
    badge.className = `status ${paused ? "stopped" : "running"}`;
    badge.textContent = paused ? "En pause" : "Ouvertes";
    ticketToggle.textContent = paused ? "Réactiver les tickets" : "Mettre en pause";
    ticketToggle.className = paused ? "primary" : "quiet";
    byId("ticket-availability-note").textContent = paused
      ? "Aucun nouveau ticket ne peut être créé. Les tickets ouverts restent accessibles."
      : "Les membres peuvent ouvrir un ticket depuis les panneaux de ce serveur.";
  }

  function motiveValues() {
    return motiveRows.map(({input, picker}) => ({label: input.value, roles: picker.values()}));
  }

  function ticketMode() {
    const useMenu = select(tickets, "mode").value === "menu";
    motivesField.hidden = motivesField.disabled = !useMenu;
    byId("ticket-mode-help").textContent = useMenu
      ? "Le membre choisit un motif et décrit sa demande avant l’ouverture."
      : "Un clic ouvre le salon privé. Le membre peut ensuite expliquer sa demande dans le ticket.";
  }

  function renderMotives(values) {
    motiveRows = [];
    motiveList.replaceChildren(...values.map((value, index) => {
      const card = element("div", "", "ticket-motive");
      const title = element("label", `Motif ${index + 1}`);
      const input = element("input", "");
      input.type = "text";
      input.required = true;
      input.maxLength = 80;
      input.placeholder = index === 0 ? "Ex. Aide technique" : "Ex. Signaler un problème";
      input.value = value.label;
      title.append(input);
      const remove = element("button", "Retirer", "quiet");
      remove.type = "button";
      remove.disabled = values.length <= 1;
      remove.setAttribute("aria-label", `Retirer le motif ${index + 1}`);
      remove.addEventListener("click", () => {
        const updated = motiveValues();
        updated.splice(index, 1);
        renderMotives(updated);
        motiveRows[Math.min(index, updated.length - 1)].input.focus();
      });
      const roles = element("div", "", "ticket-motive-roles");
      const caption = element("p", "Accès en lecture pour ce motif", "context");
      const picker = rolePicker(roles, {
        limit: 10, placeholder: "Ajouter des rôles à ce choix",
        unavailable: id => staffPicker.values().includes(id),
      });
      picker.set(settings.roles, value.roles);
      motiveRows.push({input, picker});
      card.append(title, caption, roles, remove);
      return card;
    }));
    addMotive.disabled = values.length >= 25;
  }

  addMotive.addEventListener("click", () => {
    const updated = [...motiveValues(), {label: "", roles: []}];
    renderMotives(updated);
    motiveRows.at(-1).input.focus();
  });

  ticketToggle.addEventListener("click", () => perform(async () => {
    const guild = server.value;
    if (!guild || !settings) return;
    const paused = !settings.ticketAvailability?.paused;
    if (paused && !await ask("Mettre en pause l’ouverture de nouveaux tickets sur ce serveur ?")) return;
    const saved = await request(`/mxrp/api/configuration/${guild}/tickets`, {action: "availability", paused});
    if (guild !== server.value) return;
    settings.ticketAvailability = saved;
    ticketAvailability();
    notice(paused ? "Ouvertures de tickets mises en pause." : "Les membres peuvent de nouveau ouvrir des tickets.", "success");
  }));

  const moduleViews = {
    tickets: ["tickets-empty", [ticketForms], (data, panel) => {
      ticketAvailability();
      populate(select(tickets, "panel"), "Nouveau panneau", data.panels.map(entry => ({
        id: entry.id, name: `#${data.channels.find(channel => channel.id === entry.channel)?.name || entry.channel} · ${panelTitle(entry.message).slice(0, 55)}`,
      })), panel);
      ticketPanels();
      ticketPanel(panel);
    }],
    members: ["members-empty", [members], data => memberFields(data.members)],
    logs: ["logs-empty", [logs], data => logFields(data.logs)],
    social: ["social-empty", [socialSettings], data => socialFields(data.social)],
    "self-roles": ["self-roles-empty", [selfRolesSettings], data => {
      selfRoleFields(data.selfRoles);
      selfRoleFeedback("");
    }],
    honeypot: ["honeypot-empty", [honeypotForm, automodForm, byId("captcha-settings")], data => {
      byId("captcha-settings").elements.captcha.checked = data.members?.captcha === true;
      honeypotFields(data.honeypot);
      automodFields(data.automod);
    }],
    stats: ["stats-empty", [statsLayout], statsFields],
    "temp-voice": ["temp-voice-empty", [tempVoiceLayout], data => tempVoiceFields(data.tempVoice)],
  };

  function showModuleState(view, message, recover = false) {
    const status = byId(view[0]);
    status.replaceChildren();
    status.hidden = !message;
    status.classList.toggle("module-status-error", recover);
    if (!message) return;
    status.append(element("span", message));
    if (recover) {
      const retry = element("button", "Réessayer", "quiet");
      const services = element("button", "Ouvrir les services", "quiet");
      retry.type = services.type = "button";
      retry.onclick = () => void loadSettings();
      services.onclick = () => byId("services-tab").click();
      status.append(retry, services);
    }
  }

  const providers = {
    youtube: {name: "YouTube", account: "Lien YouTube ou @pseudo", hint: "Colle le lien public d’une chaîne ou d’une vidéo. Le bot suivra la chaîne.", secrets: []},
    twitch: {name: "Twitch", account: "Pseudo ou URL Twitch", hint: "Annonce le début des lives. Il faut le Client ID et le Client Secret d’une application Twitch.", secrets: ["clientId", "clientSecret"]},
    instagram: {name: "Instagram", account: "Lien du profil ou @pseudo", hint: "Enregistre le profil ici. Pour activer les notifications, ajoute un jeton longue durée autorisant ce compte professionnel.", secrets: ["accessToken"]},
    tiktok: {name: "TikTok", account: "", hint: "Requiert une application TikTok autorisée pour video.list et un jeton de renouvellement du compte à suivre.", secrets: ["clientId", "clientSecret", "refreshToken"]},
  };
  let socialEditing = null;

  function socialProvider() {
    const key = select(socialForm, "platform").value;
    const provider = providers[key];
    const credentials = byId("social-credentials");
    credentials.hidden = !localDashboard || !provider.secrets.length;
    byId("social-local-help").hidden = localDashboard || !provider.secrets.length;
    byId("social-provider-help").textContent = provider.hint;
    byId("social-account-label").textContent = provider.account;
    byId("social-account-field").hidden = !provider.account;
    select(socialForm, "account").required = key === "youtube" || key === "twitch";
    byId("social-client-label").textContent = key === "tiktok" ? "Client Key" : "Client ID";
    for (const field of credentials.querySelectorAll("[data-social-secret]")) {
      const name = field.dataset.socialSecret;
      const input = select(socialForm, name);
      field.hidden = !provider.secrets.includes(name);
      input.disabled = credentials.hidden || field.hidden;
      if (input.disabled) input.value = "";
    }
  }

  function editSocial(source = null) {
    socialEditing = source;
    socialForm.reset();
    select(socialForm, "platform").value = source?.platform || "youtube";
    select(socialForm, "platform").disabled = Boolean(source);
    select(socialForm, "account").value = source?.account || "";
    select(socialForm, "label").value = source?.label || "";
    select(socialForm, "enabled").checked = source?.enabled ?? true;
    populate(select(socialForm, "channel"), "Choisir un salon", settings.channels, source?.channel);
    byId("social-form-title").textContent = source ? "Modifier le compte suivi" : "Ajouter un compte";
    byId("social-remove").hidden = !source;
    socialProvider();
  }

  function socialFields(data, selectedId) {
    const list = byId("social-list");
    list.replaceChildren(...data.map(source => {
      const item = element("article", "", "social-source");
      const text = element("div", "");
      const route = element("p", "", "context");
      const health = element("p", "", "context");
      function updateLabels() {
        const destination = settings.channels.find(channel => channel.id === source.channel)?.name;
        route.textContent = providers[source.platform].name + " · " + (destination ? "#" + destination : "Salon inaccessible");
        health.textContent = source.enabled ? source.health : "Surveillance en pause.";
      }
      updateLabels();
      text.append(element("h4", source.label), route, health);
      const edit = element("button", "Modifier", "quiet");
      edit.type = "button";
      edit.addEventListener("click", () => editSocial(source));
      const routing = element("div", "", "social-routing");
      const label = element("label", "Salon des notifications");
      const channel = element("select", "");
      channel.setAttribute("aria-label", "Salon des notifications de " + source.label);
      populate(channel, "Choisir un salon", settings.channels, source.channel);
      label.append(channel);
      const save = element("button", "Enregistrer le salon", "quiet");
      save.type = "button";
      save.disabled = true;
      channel.addEventListener("change", () => { save.disabled = !channel.value || channel.value === source.channel; });
      save.addEventListener("click", async () => {
        const guild = server.value;
        const destination = channel.value;
        channel.disabled = save.disabled = true;
        try {
          const result = await request("/mxrp/api/configuration/" + guild + "/social", {
            id: source.id, platform: source.platform, account: source.account, label: source.label,
            enabled: source.enabled, channel: destination,
          });
          if (guild !== server.value) return;
          const saved = result.find(entry => entry.id === source.id);
          if (saved) {
            if (socialEditing === source && select(socialForm, "channel").value === source.channel) {
              select(socialForm, "channel").value = saved.channel;
            }
            Object.assign(source, saved);
            updateLabels();
          }
          notice("Salon des notifications enregistré pour " + source.label + ".", "success");
        } catch (error) {
          if (guild === server.value) notice(error.message, "error");
        } finally {
          channel.disabled = false;
          save.disabled = !destination || destination === source.channel;
        }
      });
      routing.append(label, save);
      item.append(text, routing, edit);
      return item;
    }));
    if (!data.length) list.append(element("p", "Aucun compte suivi sur ce serveur.", "context"));
    editSocial(data.find(source => source.id === selectedId));
  }

  const logFieldsByKey = new Map();
  const ignoredPicker = rolePicker(byId("log-source-picker"), {
    limit: 500, noun: "salon", placeholder: "Choisir les salons à ignorer",
  });

  function updateLogCount() {
    const count = [...logFieldsByKey.values()].filter(value => value.enabled.checked).length;
    byId("log-module-count").textContent = `${count} sur ${logFieldsByKey.size} sélectionnés`;
  }

  function logFields(data) {
    select(logs, "enabled").checked = data.enabled;
    const status = byId("logs-global-status");
    status.textContent = data.enabled ? "Journalisation active" : "Journalisation désactivée";
    status.className = `status ${data.enabled ? "running" : "unknown"}`;
    status.hidden = false;
    populate(select(logs, "defaultChannel"), "Aucun salon par défaut", settings.channels, data.defaultChannel);
    ignoredPicker.set(settings.sources.map(channel => ({
      ...channel, marker: channel.voice ? "♪" : "#",
    })), data.ignored);
    const groups = new Map();
    logFieldsByKey.clear();
    for (const module of data.modules) {
      if (!groups.has(module.group)) {
        const section = element("section", "", "logs-module-group");
        const list = element("div", "", "logs-module-list");
        section.append(element("h4", module.group), list);
        groups.set(module.group, {section, list});
      }
      const values = data.destinations[module.key];
      const row = element("div", "", "logs-module-row");
      const label = element("label", "", "logs-switch");
      const enabled = element("input", "");
      enabled.type = "checkbox";
      enabled.checked = values?.enabled || false;
      label.append(enabled, element("span", module.name));
      const channel = element("select", "");
      channel.setAttribute("aria-label", `Salon pour ${module.name}`);
      populate(channel, "Salon par défaut", settings.channels, values?.channel);
      row.append(label, channel);
      groups.get(module.group).list.append(row);
      logFieldsByKey.set(module.key, {enabled, channel});
      const updateRow = () => {
        row.dataset.enabled = String(enabled.checked);
        updateLogCount();
      };
      row.dataset.enabled = String(enabled.checked);
      enabled.addEventListener("change", updateRow);
    }
    byId("log-modules").replaceChildren(...Array.from(groups.values(), group => group.section));
    updateLogCount();
  }

  function memberRequirements(kind) {
    const enabled = select(members, `${kind}-enabled`).checked;
    select(members, `${kind}-channel`).required = select(members, `${kind}-message`).required = enabled;
  }

  function memberFields(data) {
    byId("members-intent").hidden = data.available;
    const savedRoles = data.arrivalRoles || [];
    const roles = settings.roles.filter(role => !role.selfRoleRestriction || savedRoles.includes(role.id));
    arrivalRolePicker.set(roles, savedRoles);
    arrivalPingPicker.set(settings.channels, data.arrivalPingChannels || []);
    byId("arrival-role-empty").hidden = roles.length > 0;
    for (const kind of ["welcome", "leave"]) {
      const entry = data[kind];
      select(members, `${kind}-enabled`).checked = entry.enabled;
      populate(select(members, `${kind}-channel`), "Choisir un salon", settings.channels, entry.channel);
      const message = select(members, `${kind}-message`);
      message.value = entry.message;
      message.dispatchEvent(new Event("editor:refresh"));
      memberRequirements(kind);
    }
  }

  function deletePanelButton(type, id, acceptance = false) {
    const button = element("button", "Supprimer le message", "quiet panel-delete");
    button.type = "button";
    button.onclick = () => perform(async () => {
      const guild = server.value;
      const warning = type === "tickets"
        ? "Supprimer définitivement le message du panneau sur Discord ? Les tickets déjà ouverts resteront accessibles."
        : acceptance
          ? "Supprimer définitivement le panneau du règlement ? Les nouveaux membres ne pourront plus obtenir le rôle Vérifié jusqu’à la publication d’un nouveau panneau."
          : "Supprimer définitivement ce message sur Discord ? Les rôles déjà attribués resteront.";
      if (!await ask(warning, {accept: "Supprimer", danger: true})) return;
      const payload = {action: "remove", panel: id};
      if (acceptance) payload.confirmAcceptance = true;
      button.disabled = true;
      try {
        await request(`/mxrp/api/configuration/${guild}/${type}`, payload);
        if (guild !== server.value) return;
        await loadSettings();
        notice("Message supprimé sur Discord.", "success");
      } finally { button.disabled = false; }
    });
    return button;
  }

  const panelTitle = message => (message || "").split("\n")[0].replace(/^(?:#{1,3}|-#|>)\s+|\*\*|__/g, "").trim() || "Panneau de tickets";
  function ticketPanels() {
    const list = byId("ticket-published-list");
    list.replaceChildren(...settings.panels.map(panel => {
      const item = element("article", "", "social-source");
      const channel = settings.channels.find(entry => entry.id === panel.channel);
      const title = panelTitle(panel.message).slice(0, 85);
      const detail = element("div", "");
      detail.append(element("h4", title), element("p", channel ? "#" + channel.name : "Salon indisponible", "context"));
      const modify = element("button", "Modifier", "quiet");
      modify.type = "button";
      modify.addEventListener("click", () => openTicketEditor(panel.id));
      const link = element("a", "Voir sur Discord");
      link.href = panel.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      item.append(detail, modify, link, deletePanelButton("tickets", panel.id));
      return item;
    }));
    if (!settings.panels.length) list.append(element("p", "Aucun panneau publié sur ce serveur.", "context"));
  }

  function ticketWorkspace(editing) {
    byId("ticket-library").hidden = editing;
    tickets.hidden = !editing;
    byId("ticket-show-list").setAttribute("aria-pressed", String(!editing));
    byId("ticket-show-editor").setAttribute("aria-pressed", String(editing));
  }
  byId("ticket-show-list").onclick = () => ticketWorkspace(false);
  byId("ticket-show-editor").onclick = () => ticketWorkspace(true);

  function openTicketEditor(id) {
    ticketWorkspace(true);
    select(tickets, "panel").value = id;
    ticketPanel(id);
    const input = select(tickets, "message");
    input.focus();
  }
  byId("ticket-new-panel").addEventListener("click", () => openTicketEditor(""));

  function ticketPanel(id) {
    const saved = settings.panels.find(panel => panel.id === id);
    const channel = select(tickets, "channel");
    populate(channel, "Choisir un salon", settings.channels, saved?.channel);
    channel.disabled = Boolean(saved);
    staffPicker.set(settings.roles, saved?.adminRoles || []);
    populate(select(tickets, "category"), "Choisir une catégorie", settings.categories, saved?.category);
    populate(select(tickets, "archive"), "Choisir une catégorie", settings.categories, saved?.archive);
    select(tickets, "message").value = saved?.message || "";
    select(tickets, "message").dispatchEvent(new Event("editor:refresh"));
    select(tickets, "mode").value = saved?.mode || "button";
    renderMotives((saved?.motifs ? saved.motifs.split("\n") : [""])
      .map((label, index) => ({label, roles: saved?.motifRoles?.[index] || []})));
    ticketMode();
    byId("configuration-publish-panel").textContent = saved ? "Mettre à jour le panneau" : "Publier le panneau";
    panelLink.hidden = !saved;
    if (saved) panelLink.href = saved.url;
  }

  function selfRolePreview() {
    const channelId = select(selfRolesForm, "channel").value;
    const channel = settings.channels.find(entry => entry.id === channelId);
    byId("self-role-preview-channel").textContent = channel ? "#" + channel.name : "";
    const descriptions = byId("self-role-preview-descriptions");
    const buttons = byId("self-role-preview-buttons");
    descriptions.replaceChildren();
    buttons.replaceChildren();
    for (const card of selfRoleChoices.children) {
      const role = settings.roles.find(entry => entry.id === card.querySelector('[name="role"]').value);
      const label = card.querySelector('[name="label"]').value.trim() || role?.name;
      const description = card.querySelector('[name="description"]').value.trim();
      if (!label) continue;
      if (description) {
        const paragraph = element("p", "", "self-role-text");
        paragraph.append(element("strong", label), document.createTextNode(" — " + description));
        descriptions.append(paragraph);
      }
      const button = element("span", "");
      const emoji = card.querySelector('[name="emoji"]').value.trim();
      const custom = emoji.match(/^<a?:(\w{2,32}):(\d{16,22})>$/);
      if (custom) {
        const image = element("img", "", "inline-emoji");
        image.src = `https://cdn.discordapp.com/emojis/${custom[2]}.png?size=48`;
        image.alt = `:${custom[1]}:`;
        button.append(image, " ");
      } else if (emoji) button.append(emoji, " ");
      button.append(label);
      buttons.append(button);
    }
  }

  let editingRolePanel = "";
  function selfRoleRow(choice = {}) {
    const card = element("div", "", "roles-choice");
    const role = element("select", "");
    role.name = "role";
    role.required = true;
    populate(role, "Choisir un rôle", settings.roles);
    for (const [index, entry] of settings.roles.entries()) {
      if (!entry.selfRoleRestriction) continue;
      const option = role.options[index + 1];
      option.disabled = true;
      option.textContent = `${entry.name} — ${entry.selfRoleRestriction}`;
    }
    const label = element("input", "");
    label.name = "label";
    label.maxLength = 80;
    label.placeholder = "Par défaut, le nom du rôle";
    const emoji = element("input", "");
    emoji.name = "emoji";
    emoji.maxLength = 65;
    emoji.placeholder = "Ex. 🏁 ou code d’un emoji Discord";
    const description = element("textarea", "");
    description.name = "description";
    description.maxLength = 200;
    description.rows = 2;
    for (const input of [role, label, emoji, description]) input.value = choice[input.name] || "";
    const remove = element("button", "Retirer ce bouton", "quiet");
    remove.type = "button";
    remove.addEventListener("click", () => {
      card.remove();
      addSelfRole.disabled = false;
      if (!selfRoleChoices.childElementCount) selfRoleRow();
      selfRolePreview();
    });
    for (const [title, input] of [["Rôle attribué", role], ["Texte du bouton", label], ["Emoji du bouton (facultatif)", emoji], ["Description du rôle", description]]) {
      const field = element("label", title);
      field.append(input);
      card.append(field);
    }
    card.append(remove);
    selfRoleChoices.append(card);
    addSelfRole.disabled = selfRoleChoices.childElementCount >= 10;
    selfRolePreview();
  }

  function selfRoleEditor(panel) {
    editingRolePanel = panel?.message || "";
    selfRolesForm.reset();
    select(selfRolesForm, "text").value = panel?.text || "";
    select(selfRolesForm, "text").dispatchEvent(new Event("editor:refresh"));
    const channel = select(selfRolesForm, "channel");
    populate(channel, "Choisir un salon", settings.channels, panel?.channel);
    channel.disabled = Boolean(panel);
    selfRoleChoices.replaceChildren();
    const choices = panel?.choices?.length ? panel.choices : panel?.roles?.map(role => ({role}));
    for (const choice of choices || [{}]) selfRoleRow(choice);
    byId("self-roles-publish").textContent = panel ? "Enregistrer les changements" : "Publier dans Discord";

  }

  byId("self-role-new").addEventListener("click", () => {
    selfRoleEditor();
    selfRoleFeedback("");
    select(selfRolesForm, "text").focus();
  });

  function roleWorkspace(editing) {
    byId("roles-library").hidden = editing;
    selfRolesForm.hidden = byId("roles-preview").hidden = !editing;
    byId("roles-show-list").setAttribute("aria-pressed", String(!editing));
    byId("roles-show-editor").setAttribute("aria-pressed", String(editing));
    selfRolesSettings.classList.toggle("editing-panel", editing);
  }
  byId("roles-show-list").onclick = () => roleWorkspace(false);
  byId("roles-show-editor").onclick = () => roleWorkspace(true);
  byId("roles-new-panel").onclick = () => { roleWorkspace(true); byId("self-role-new").click(); };

  function selfRoleFields(panels, selected = "") {
    selfRoleEditor(panels.find(panel => panel.message === selected));
    const list = byId("self-role-panels");
    list.replaceChildren(...panels.map(panel => {
      const item = element("article", "", "roles-choice");
      const channel = settings.channels.find(entry => entry.id === panel.channel);
      const link = element("a", "Ouvrir dans Discord");
      link.href = panel.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const modify = element("button", "Modifier", "quiet");
      modify.type = "button";
      modify.addEventListener("click", () => {
        roleWorkspace(true);
        selfRoleEditor(panel);
        selfRoleFeedback("");
        select(selfRolesForm, "text").focus();
      });
      item.append(element("strong", channel ? "#" + channel.name : "Salon indisponible"),
        element("p", panel.text, "context self-role-text"), modify, link);
      item.append(deletePanelButton("self-roles", panel.message, panel.acceptance === true));
      return item;
    }));
    if (!panels.length) list.append(element("p", "Aucun panneau publié sur ce serveur.", "context"));
  }

  function selfRoleFeedback(message, error = false) {
    const status = byId("self-roles-feedback");
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle("self-role-error", error);
  }

  addSelfRole.addEventListener("click", () => selfRoleRow());
  selfRolesForm.addEventListener("input", selfRolePreview);
  selfRolesForm.addEventListener("change", selfRolePreview);
  selfRolesForm.addEventListener("submit", async event => {
    event.preventDefault();
    const publish = byId("self-roles-publish");
    if (publish.disabled) return;
    const guild = server.value;
    const channel = select(selfRolesForm, "channel").value;
    const text = select(selfRolesForm, "text").value.trim();
    const choices = Array.from(selfRoleChoices.children, card =>
      Object.fromEntries(Array.from(card.querySelectorAll("[name]"), input => [input.name, input.value.trim()])));
    if (!guild || !channel) return selfRoleFeedback("Choisis le salon Discord où publier le panneau.", true);
    if (!text) return selfRoleFeedback("Écris le texte du panneau.", true);
    const missing = choices.findIndex(choice => !choice.role);
    if (missing >= 0) return selfRoleFeedback(`Choisis un rôle pour le bouton ${missing + 1} ou retire ce bouton.`, true);
    if (new Set(choices.map(choice => choice.role)).size !== choices.length) {
      return selfRoleFeedback("Chaque bouton doit utiliser un rôle différent.", true);
    }
    publish.disabled = true;
    const panel = editingRolePanel;
    selfRoleFeedback(panel ? "Modification dans Discord…" : "Publication dans Discord…");
    try {
      const panels = await request(`/mxrp/api/configuration/${guild}/self-roles`, {channel, text, choices, panel});
      if (guild !== server.value) return;
      settings.selfRoles = panels;
      selfRoleFields(panels, panel);
      selfRoleFeedback(panel ? "Panneau modifié dans Discord." : "Panneau publié. Le lien est dans Panneaux publiés.");
    } catch (error) {
      if (guild === server.value) selfRoleFeedback(error.message, true);
    } finally {
      publish.disabled = false;
    }
  });

  const automodRoles = rolePicker(byId("automod-roles"), {limit: 100, placeholder: "Rechercher des rôles exemptés"});
  const automodChannels = rolePicker(byId("automod-channels"), {limit: 300, placeholder: "Rechercher des salons exemptés", noun: "salon"});
  const automodRules = byId("automod-rules");
  const lines = value => value.split("\n").map(line => line.trim()).filter(Boolean);
  function automodUserPicker(container, initial = []) {
    const users = new Set(initial);
    const input = element("input", "");
    input.type = "text";
    input.autocomplete = "off";
    input.inputMode = "numeric";
    input.placeholder = "Identifiant Discord";
    input.setAttribute("aria-label", "Identifiant Discord de l’utilisateur");
    const add = element("button", "Ajouter", "quiet");
    add.type = "button";
    const entry = element("div", "", "automod-user-entry");
    entry.append(input, add);
    const feedback = element("p", "", "context automod-user-feedback");
    feedback.setAttribute("role", "status");
    const list = element("div", "", "ticket-role-badges automod-user-list");
    container.replaceChildren(entry, feedback, list);

    function render() {
      list.replaceChildren(...Array.from(users, id => {
        const chip = element("button", "", "ticket-role-chip");
        chip.type = "button";
        chip.setAttribute("aria-label", "Retirer l’utilisateur " + id);
        chip.append(element("span", id), element("span", "×", "ticket-role-remove"));
        chip.addEventListener("click", () => {
          users.delete(id);
          feedback.textContent = "Utilisateur retiré.";
          render();
          input.focus();
        });
        return chip;
      }));
      if (!users.size) list.append(element("span", "Aucun utilisateur ajouté.", "context"));
    }

    function addUser() {
      const id = input.value.trim().replace(/^<@!?(\d{16,22})>$/, "$1");
      if (!/^\d{16,22}$/.test(id)) feedback.textContent = "Colle un identifiant Discord valide.";
      else if (users.has(id)) feedback.textContent = "Cet utilisateur est déjà dans la liste.";
      else if (users.size >= 100) feedback.textContent = "La liste contient déjà 100 utilisateurs.";
      else {
        users.add(id);
        input.value = "";
        feedback.textContent = "Utilisateur ajouté.";
        render();
      }
      input.focus();
    }
    add.addEventListener("click", addUser);
    input.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      addUser();
    });
    render();
    return () => [...users];
  }

  let automodUsers;
  const ruleExceptions = new Map();
  const ruleEditors = new Map();
  const automodDialog = byId("automod-dialog");
  const automodDialogBody = byId("automod-dialog-body");
  for (const id of ["automod-dialog-close", "automod-dialog-done"]) {
    byId(id).addEventListener("click", () => automodDialog.close());
  }
  automodDialog.addEventListener("close", () => automodDialogBody.replaceChildren());

  function automodRuleExceptions(details, key, saved) {
    const exceptions = element("div", "", "automod-rule-exceptions");
    const roleBox = element("div", "");
    const channelBox = element("div", "");
    const rolesSection = element("div", "");
    rolesSection.append(element("h5", "Rôles"), roleBox);
    const channelsSection = element("div", "");
    channelsSection.append(element("h5", "Salons et catégories"), channelBox);
    const usersSection = element("div", "", "automod-users-section");
    const userBox = element("div", "");
    usersSection.append(element("h5", "Utilisateurs"), userBox);
    const users = automodUserPicker(userBox, saved?.users);
    exceptions.append(element("h4", "Exceptions de cette règle"),
      element("p", "La règle s’applique partout, sauf aux éléments choisis ici.", "context"),
      channelsSection, rolesSection, usersSection);
    details.append(exceptions);
    let roles;
    let channels;
    function loadPickers() {
      if (roles) return;
      channels = rolePicker(channelBox, {limit: 300, placeholder: "Choisir les salons exemptés", noun: "salon"});
      channels.set(settings.automodChannels || [], saved?.channels || []);
      roles = rolePicker(roleBox, {limit: 100, placeholder: "Choisir les rôles exemptés"});
      roles.set(settings.roles, saved?.roles || []);
    }
    ruleExceptions.set(key, () => ({
      channels: channels?.values() ?? saved?.channels ?? [],
      roles: roles?.values() ?? saved?.roles ?? [],
      users: users(),
    }));
    return loadPickers;
  }

  function automodFields(config) {
    const enabled = select(automodForm, "enabled");
    enabled.checked = config?.enabled === true;
    enabled.disabled = config?.available !== true;
    select(automodForm, "staffExempt").checked = config?.staffExempt !== false;
    byId("automod-unavailable").hidden = config?.available === true;
    automodRoles.set(settings.roles, config?.roles || []);
    automodChannels.set(settings.automodChannels || [], config?.channels || []);
    automodUsers = automodUserPicker(byId("automod-users"), config?.users);
    ruleExceptions.clear();
    ruleEditors.clear();
    automodRules.replaceChildren(...Object.entries(config?.definitions || {}).map(([key, spec]) => {
      const saved = config.rules?.[key];
      const card = element("article", "", "automod-rule");
      card.dataset.rule = key;
      const heading = element("div", "", "automod-rule-heading");
      const title = element("h4", spec.title);
      const toggle = element("input", "", "automod-toggle");
      toggle.type = "checkbox";
      toggle.checked = saved?.enabled === true;
      toggle.setAttribute("aria-label", spec.title);
      const state = element("span", "", "automod-rule-state");
      const switchLabel = element("label", "", "automod-rule-switch");
      switchLabel.append(toggle, state);
      function renderState() {
        state.textContent = toggle.checked ? "Activée" : "Désactivée";
        card.classList.toggle("automod-rule-active", toggle.checked);
      }
      toggle.addEventListener("change", renderState);
      renderState();
      heading.append(title, switchLabel);
      card.append(heading, element("p", spec.description, "context"));
      const details = element("div", "", "automod-rule-settings");
      ruleEditors.set(key, details);
      const configure = element("button", "Configurer", "quiet automod-configure");
      configure.type = "button";
      configure.setAttribute("aria-label", "Configurer · " + spec.title);
      configure.addEventListener("click", () => {
        byId("automod-dialog-title").textContent = spec.title;
        byId("automod-dialog-description").textContent = spec.description;
        loadPickers();
        automodDialogBody.replaceChildren(details);
        automodDialog.showModal();
      });
      card.append(configure);
      let loadPickers;
      if (!spec.input) {
        loadPickers = automodRuleExceptions(details, key, saved);
        return card;
      }
      const numeric = spec.input === "number";
      const label = element("label", numeric ? spec.label : spec.input === "words" ? "Un mot ou une expression par ligne" : "Une mention par ligne");
      const input = element(numeric ? "input" : "textarea", "", "automod-value");
      if (numeric) {
        input.type = "number";
        input.min = spec.min;
        input.max = spec.max;
        input.value = saved?.limit ?? spec.default;
      } else {
        input.rows = 3;
        input.maxLength = 2640;
        input.placeholder = spec.input === "words" ? "" : "@everyone, @here ou code Discord de la mention";
        input.value = (saved?.values || []).join("\n");
      }
      label.append(input);
      const parameters = element("div", "", "automod-rule-parameters");
      parameters.append(label);
      details.append(parameters);
      loadPickers = automodRuleExceptions(details, key, saved);
      return card;
    }));
  }

  automodForm.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      const guild = server.value;
      const rules = {};
      for (const card of automodRules.children) {
        const key = card.dataset.rule;
        const enabled = card.querySelector(".automod-toggle").checked;
        const input = ruleEditors.get(key).querySelector(".automod-value");
        rules[key] = {enabled, ...ruleExceptions.get(key)()};
        if (input?.type === "number") rules[key].limit = input.valueAsNumber;
        else if (input) rules[key].values = lines(input.value);
      }
      const users = automodUsers();
      const config = await request(`/mxrp/api/configuration/${guild}/automod`, {
        enabled: select(automodForm, "enabled").checked, staffExempt: select(automodForm, "staffExempt").checked, rules,
        users, channels: automodChannels.values(), roles: automodRoles.values(),
      });
      if (guild !== server.value) return;
      settings.automod = config;
      automodFields(config);
      notice(config.enabled ? "Automodération active. Exceptions enregistrées." : "Automodération désactivée. Réglages enregistrés.", "success");
    });
  });

  function honeypotFields(config) {
    populate(select(honeypotForm, "channel"), "Créer le salon automatiquement", settings.honeypotChannels || [], config?.channel);
    select(honeypotForm, "enabled").checked = config?.enabled === true;
    const image = select(honeypotForm, "imageEnabled");
    image.disabled = !config?.imageAccess;
    image.checked = Boolean(config?.imageAccess && config.imageEnabled);
    byId("image-spam-unavailable").hidden = !image.disabled;
  }

  honeypotForm.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      const guild = server.value;
      const channel = select(honeypotForm, "channel").value;
      const enabled = select(honeypotForm, "enabled").checked;
      const imageEnabled = select(honeypotForm, "imageEnabled").checked;
      const create = enabled && !channel;
      const newTrap = enabled && (!settings.honeypot?.enabled || channel !== settings.honeypot.channel);
      const newFilter = imageEnabled && !settings.honeypot?.imageEnabled;
      if ((newTrap || newFilter) && !await ask("Activer la suppression des messages des 3 dernières heures et l’expulsion automatique pour cette protection ?", {accept: "Activer", danger: true})) return;
      const result = await request(`/mxrp/api/configuration/${guild}/honeypot`, {channel, enabled, imageEnabled, create});
      if (guild !== server.value) return;
      settings.honeypot = result;
      if (create) await loadSettings();
      else honeypotFields(result);
      notice("Réglages anti-spam enregistrés.", "success");
    });
  });

  let statsSuggested = "";
  let statsEditing = "";

  function statsInputs() {
    const definition = settings.stats.kinds[select(statsForm, "kind").value];
    const input = select(statsForm, "prefix");
    if (!input.value || input.value === statsSuggested) input.value = definition?.title || "";
    statsSuggested = definition?.title || "";
    const target = select(statsForm, "target");
    target.required = Boolean(definition?.target);
    byId("stats-target-field").hidden = !target.required;
    const role = definition?.target === "role";
    byId("stats-target-label").textContent = role ? "Rôle à compter" : "Catégorie à compter";
    populate(target, role ? "Choisir un rôle" : "Choisir une catégorie", role ? settings.roles : settings.categories, target.value);
    const channel = select(statsForm, "channel");
    channel.required = !statsEditing && select(statsForm, "mode").value === "existing";
    byId("stats-channel-field").hidden = !channel.required;
  }

  function statsFeedback(message, isError = false) {
    const feedback = byId("stats-feedback");
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle("self-role-error", isError);
  }

  function statsEditMode(channel = "") {
    statsEditing = channel;
    byId("stats-mode-field").hidden = Boolean(channel);
    byId("stats-cancel-edit").hidden = !channel;
    byId("stats-form-title").textContent = channel ? "Modifier le compteur" : "Ajouter un compteur";
    byId("stats-submit").textContent = channel ? "Enregistrer les modifications" : "Ajouter le compteur";
  }

  function statsFields() {
    statsEditMode();
    statsFeedback("");
    statsForm.reset();
    const config = settings.stats;
    const entries = config?.entries || [];
    const kind = select(statsForm, "kind");
    const types = Object.entries(config?.kinds || {}).map(([id, spec]) => ({id, name: spec.title, ...spec}));
    populate(kind, "Choisir une statistique", types, types[0]?.id);
    for (const [index, type] of types.entries()) {
      if (type.needsMembers && !config.membersEnabled) {
        kind.options[index + 1].disabled = true;
        kind.options[index + 1].textContent += " (accès membres requis)";
      }
    }
    populate(select(statsForm, "channel"), "Choisir un salon vocal",
      (settings.voiceChannels || []).filter(channel => !entries.some(entry => entry.channel === channel.id)));
    if (config) statsInputs();
    const list = byId("stats-list");
    list.replaceChildren(...entries.map(entry => {
      const card = element("article", "", "stats-counter");
      const main = element("div", "");
      const link = element("a", entry.prefix);
      link.href = `https://discord.com/channels/${server.value}/${entry.channel}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const title = config.kinds[entry.kind]?.title || "";
      const target = [...settings.roles, ...settings.categories].find(item => item.id === entry.target);
      main.append(link, element("p", target ? `${title} · ${target.name}` : title, "context"));
      if (entry.health) main.append(element("p", entry.health, "context"));
      const value = element("strong", Number.isInteger(entry.value) ? entry.value.toLocaleString("fr-FR") : "—", "stats-value");
      const remove = element("button", "Arrêter", "quiet");
      remove.type = "button";
      remove.setAttribute("aria-label", "Arrêter le compteur " + entry.prefix);
      remove.addEventListener("click", async () => {
        if (await ask("Arrêter l’actualisation de ce compteur ? Le salon Discord sera conservé.")) {
          void saveStats({action: "remove", channel: entry.channel});
        }
      });
      const edit = element("button", "Modifier", "quiet");
      edit.type = "button";
      edit.setAttribute("aria-label", "Modifier le compteur " + entry.prefix);
      edit.onclick = () => {
        if (statsSaving) return;
        statsFeedback("");
        statsEditMode(entry.channel);
        kind.value = entry.kind;
        statsInputs();
        select(statsForm, "target").value = entry.target || "";
        const prefix = select(statsForm, "prefix");
        prefix.value = entry.prefix;
        prefix.focus();
      };
      const actions = element("div", "", "actions");
      actions.append(edit, remove);
      card.append(main, value, actions);
      return card;
    }));
    if (!entries.length) list.append(element("p", "Aucun compteur sur ce serveur.", "context"));
  }

  let statsSaving = false;
  async function saveStats(payload) {
    if (statsSaving) return;
    const guild = server.value;
    const button = statsForm.querySelector('button[type="submit"]');
    statsSaving = true;
    button.disabled = true;
    statsFeedback("Mise à jour du compteur…");
    try {
      const result = await request(`/mxrp/api/configuration/${guild}/stats`, payload);
      if (guild !== server.value) return;
      settings.stats = result;
      statsFields();
      const messages = {edit: "Compteur modifié.", remove: "Actualisation arrêtée.", refresh: "Vérification terminée. Consulte l’état de chaque compteur.",
        "repair-team": "Compteurs Team reliés. Consulte l’état de leur dernière actualisation."};
      statsFeedback(messages[payload.action] || "Compteur ajouté.");
    } catch (error) {
      if (guild === server.value) statsFeedback(error.message, true);
    } finally {
      button.disabled = false;
      statsSaving = false;
    }
  }
  byId("stats-cancel-edit").onclick = () => { if (!statsSaving) statsFields(); };
  byId("refresh-stats").onclick = () => void saveStats({action: "refresh"});
  byId("repair-team-stats").onclick = () => void saveStats({action: "repair-team"});
  for (const name of ["kind", "mode"]) select(statsForm, name).addEventListener("change", statsInputs);
  statsForm.addEventListener("submit", async event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(statsForm));
    if (statsEditing) {
      void saveStats({action: "edit", channel: statsEditing, kind: body.kind, prefix: body.prefix, target: body.target});
      return;
    }
    if (body.mode === "existing" && !await ask("Autoriser MXRP à renommer ce salon vocal pour afficher le compteur ?")) return;
    void saveStats(body);
  });
  byId("stats-tab").addEventListener("click", () => openSection("stats", async () => {
    await loadServerList();
    await loadSettings();
  }));

  function tempVoiceFields(config) {
    const enabled = select(tempVoiceForm, "enabled");
    enabled.checked = config?.enabled === true;
    const channels = (settings.voiceChannels || []).filter(channel => !config?.rooms?.includes(channel.id)
      && !settings.stats?.entries.some(entry => entry.channel === channel.id));
    const lobby = select(tempVoiceForm, "lobby");
    populate(lobby, "Choisir ou créer un vocal", [{id: "create", name: "Créer « ➕ Créer un vocal »"}, ...channels], config?.lobby);
    lobby.required = enabled.checked;
    byId("temp-voice-feedback").hidden = true;
  }

  select(tempVoiceForm, "enabled").addEventListener("change", event => {
    select(tempVoiceForm, "lobby").required = event.target.checked;
  });
  tempVoiceForm.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      const guild = server.value;
      const enabled = select(tempVoiceForm, "enabled").checked;
      const lobby = select(tempVoiceForm, "lobby").value;
      const create = enabled && lobby === "create";
      if (create && !await ask("Créer le salon vocal d’entrée sur ce serveur Discord ?")) return;
      const result = await request(`/mxrp/api/configuration/${guild}/temp-voice`, {enabled, lobby, create});
      if (guild !== server.value) return;
      settings.tempVoice = result;
      if (create) settings.voiceChannels.push({id: result.lobby, name: "➕ Créer un vocal"});
      tempVoiceFields(result);
      const feedback = byId("temp-voice-feedback");
      feedback.textContent = result.enabled ? "Création automatique activée." : "Création automatique désactivée.";
      feedback.hidden = false;
    });
  });
  byId("temp-voice-tab").addEventListener("click", () => openSection("temp-voice", async () => {
    await loadServerList();
    await loadSettings();
  }));

  async function loadSettings(panel) {
    const guild = server.value;
    const sequence = ++settingsRequest;
    const view = moduleViews[section];
    byId("native-ticket-options").hidden = byId("native-protections").hidden = !guild;
    if (!view) return;
    for (const element of view[1]) element.hidden = true;
    if (!guild) {
      showModuleState(view, "Choisis un serveur en haut de la page pour accéder à ses réglages.");
      return;
    }
    showModuleState(view, "Chargement des réglages…");
    try {
      const next = await request(`/mxrp/api/configuration/${guild}`);
      if (sequence !== settingsRequest || guild !== server.value || view !== moduleViews[section]) return;
      settings = {...next, channels: next.channels || [], categories: next.categories || [], roles: next.roles || [],
        panels: next.panels || [], selfRoles: next.selfRoles || [], social: next.social || []};
      view[2](settings, panel);
      unsaved.clear();
      for (const element of view[1]) element.hidden = false;
      showModuleState(view, "");
      if (section === "honeypot" && focusCaptcha) { focusCaptcha = false; byId("captcha-settings").focus(); }
    } catch (error) {
      if (sequence !== settingsRequest || guild !== server.value || view !== moduleViews[section]) return;
      showModuleState(view, error.message, true);
    }
  }

  for (const name of ["tickets", "members", "logs", "social", "self-roles", "honeypot"]) {
    byId(name + "-tab").addEventListener("click", () => openSection(name, async () => {
      await loadServerList();
      await loadSettings();
    }));
  }
  byId("configuration-refresh").addEventListener("click", () => perform(() => loadServerList(true)));
  server.addEventListener("change", () => {
    notice();
    void loadSettings();
  });

  select(tickets, "panel").addEventListener("change", () => ticketPanel(select(tickets, "panel").value));
  select(tickets, "mode").addEventListener("change", ticketMode);

  tickets.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      const guild = server.value;
      const values = Object.fromEntries(["panel", "channel", "category", "archive", "message", "mode"]
        .map(key => [key, select(tickets, key).value]));
      values.adminRoles = staffPicker.values();
      if (!values.adminRoles.length) throw new Error("Choisis au moins un rôle admin pour ce panneau.");
      if (values.mode === "menu") {
        const choices = motiveValues();
        const motives = choices.map(value => value.label.trim());
        if (motives.some(value => !value) || new Set(motives).size !== motives.length) {
          throw new Error("Remplis chaque motif avec un intitulé différent.");
        }
        values.motifs = motives.join("\n");
        values.motifRoles = choices.map(value => value.roles);
      }
      const name = select(tickets, "channel").selectedOptions[0]?.textContent;
      if (!name || !values.channel) throw new Error("Choisis un salon pour le panneau.");
      const access = `\n\n${values.adminRoles.length} rôle(s) admin. Rôles lecteurs associés à ${values.motifRoles?.filter(ids => ids.length).length || 0} motif(s).`;
      if (!await ask(`${values.panel ? "Mettre à jour" : "Publier"} le panneau dans #${name} ?${access}`)) return;
      const result = await request(`/mxrp/api/configuration/${guild}/tickets`, values);
      if (guild !== server.value) return;
      await loadSettings(result.id);
      notice(values.panel ? "Panneau mis à jour." : "Panneau publié sur Discord.", "success");
    });
  });

  for (const kind of ["welcome", "leave"]) {
    select(members, `${kind}-enabled`).addEventListener("change", () => memberRequirements(kind));
  }
  byId("captcha-settings").addEventListener("submit", event => {
    event.preventDefault();
    const enabled = event.currentTarget.elements.captcha.checked;
    perform(async () => {
      const guild = server.value;
      if (!guild || !settings?.members) return;
      const saved = await request(`/mxrp/api/configuration/${guild}/members`, {
        action: "captcha", captcha: enabled,
      });
      if (guild !== server.value || section !== "honeypot") return;
      settings.members = saved;
      byId("captcha-settings").elements.captcha.checked = saved.captcha === true;
      notice("Réglage CAPTCHA enregistré.", "success");
    });
  });
  members.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      const guild = server.value;
      const payload = Object.fromEntries(["welcome", "leave"].map(kind => [kind, {
        enabled: select(members, `${kind}-enabled`).checked,
        channel: select(members, `${kind}-channel`).value,
        message: select(members, `${kind}-message`).value,
      }]));
      payload.arrivalRoles = arrivalRolePicker.values();
      payload.arrivalPingChannels = arrivalPingPicker.values();
      const saved = await request(`/mxrp/api/configuration/${guild}/members`, payload);
      if (guild !== server.value) return;
      settings.members = saved;
      memberFields(saved);
      notice(saved.available ? "Réglages d’accueil et de départ enregistrés." : "Réglages enregistrés. Discord doit encore autoriser les événements membres.", "success");
    });
  });
  logs.addEventListener("submit", event => {
    event.preventDefault();
    perform(async () => {
      const guild = server.value;
      const payload = {
        enabled: select(logs, "enabled").checked,
        defaultChannel: select(logs, "defaultChannel").value,
        ignored: ignoredPicker.values(),
        destinations: Object.fromEntries(Array.from(logFieldsByKey, ([key, fields]) => [
          key, {enabled: fields.enabled.checked, channel: fields.channel.value},
        ])),
      };
      const saved = await request(`/mxrp/api/configuration/${guild}/logs`, payload);
      if (guild !== server.value) return;
      settings.logs = saved;
      logFields(saved);
      notice(saved.enabled ? "Configuration des logs enregistrée." : "Logs désactivés sur ce serveur.", "success");
    });
  });
  byId("social-new").addEventListener("click", () => editSocial());
  byId("social-remove").addEventListener("click", () => perform(async () => {
    const guild = server.value;
    const source = socialEditing;
    if (!source || !await ask(`Arrêter le suivi de « ${source.label} » ?`)) return;
    const result = await request(`/mxrp/api/configuration/${guild}/social`, {id: source.id, action: "remove"});
    if (guild !== server.value) return;
    settings.social = result;
    socialFields(result);
    notice("Compte retiré.", "success");
  }));
  select(socialForm, "platform").addEventListener("change", socialProvider);
  socialForm.addEventListener("submit", event => {
    event.preventDefault();
    const addAnother = event.submitter?.value === "add";
    perform(async () => {
      const guild = server.value;
      const platform = select(socialForm, "platform").value;
      const credentials = Object.fromEntries(providers[platform].secrets.map(key => [key, select(socialForm, key).value.trim()])
        .filter(([, value]) => value));
      const body = {id: socialEditing?.id, platform, credentials, enabled: select(socialForm, "enabled").checked};
      for (const key of ["channel", "account", "label"]) body[key] = select(socialForm, key).value;
      const result = await request(`/mxrp/api/configuration/${guild}/social`, body);
      if (guild !== server.value) return;
      settings.social = result;
      const saved = body.id ? result.find(source => source.id === body.id) : result.at(-1);
      socialFields(result, addAnother ? undefined : saved?.id);
      notice(saved?.ready ? "Compte enregistré." : "Compte enregistré. Complète ses identifiants pour activer la surveillance.", "success");
    });
  });
})();

