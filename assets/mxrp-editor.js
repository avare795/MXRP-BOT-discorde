(() => {
  const byId = id => document.getElementById(id);
  const ids = ["editor-toolbar", "editor-emoji", "editor-preview"];

  function copyControls(input, preview) {
    const controls = new Map();
    for (const id of ids) {
      if (id === "editor-preview" && preview) continue;
      const copy = byId(id).cloneNode(true);
      if (id !== "editor-toolbar") copy.open = false;
      for (const node of [copy, ...copy.querySelectorAll("[id]")]) {
        controls.set(node.id, node);
        node.id = input.id + "-" + node.id;
      }
      for (const label of copy.querySelectorAll("label[for]")) label.htmlFor = input.id + "-" + label.htmlFor;
      if (id === "editor-toolbar") input.before(copy);
      else {
        const previous = id === "editor-emoji" ? input : controls.get("editor-emoji");
        previous.after(copy);
      }
    }
    if (preview) controls.set("editor-rendered", preview);
    return id => controls.get(id);
  }

  function setupMentions(input, server, insert, preview, names, onlyChannels) {
    const details = document.createElement("details");
    details.className = "editor-mentions";
    details.id = input.id + "-mentions";
    const title = document.createElement("summary");
    title.textContent = onlyChannels ? "Mentionner un salon" : "Insérer une mention";
    const fields = document.createElement("div");
    fields.className = "editor-mention-fields";
    const kind = document.createElement("select");
    kind.setAttribute("aria-label", "Type de mention");
    const types = [["channel", "Salon"], ["user", "Membre"], ["role", "Rôle"]];
    for (const [value, label] of onlyChannels ? types.slice(0, 1) : types) kind.add(new Option(label, value));
    kind.hidden = onlyChannels;
    const search = document.createElement("input");
    search.type = "search";
    search.maxLength = 64;
    search.setAttribute("aria-label", "Rechercher une mention");
    search.placeholder = "Rechercher";
    const results = document.createElement("select");
    results.setAttribute("aria-label", "Résultats de la recherche");
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "Insérer";
    const status = document.createElement("p");
    status.className = "context";
    status.setAttribute("role", "status");
    fields.append(kind, search, results, add);
    details.append(title, fields, status);
    input.after(details);

    let generation = 0, timer;
    function populate(entries, hint) {
      results.replaceChildren(new Option(hint, ""), ...entries.map(entry => new Option(entry.name, entry.id)));
      results.disabled = add.disabled = !entries.length;
      if (entries.length) results.selectedIndex = 1;
    }
    function load(delay = 0) {
      const current = ++generation;
      clearTimeout(timer);
      populate([], "Choisir");
      const guild = server.value;
      const query = search.value.trim();
      if (!guild) { status.textContent = uiText("Choisis d’abord un serveur."); return; }
      if (kind.value === "user" && query.length < 2) {
        status.textContent = uiText("Saisis au moins deux caractères du pseudo.");
        return;
      }
      status.textContent = uiText("Chargement…");
      timer = setTimeout(async () => {
        const path = kind.value === "user" ? `/api/member-search?guild=${guild}&q=${encodeURIComponent(query)}`
          : `/mxrp/api/annonces/${kind.value === "role" ? "roles" : "salons"}/${guild}`;
        try {
          const data = await request(path);
          if (current !== generation || server.value !== guild) return;
          const filter = query.replace(/^[@#]/, "").toLowerCase();
          const entries = data.map(entry => ({id:entry.id, name:entry.display || entry.username || entry.name}))
            .filter(entry => /^\d{16,22}$/.test(entry.id) && entry.name && (kind.value === "user" || entry.name.toLowerCase().includes(filter)));
          populate(entries, "Choisir");
          status.textContent = entries.length ? "" : uiText("Aucun résultat.");
        } catch (error) {
          if (current === generation) status.textContent = error.message;
        }
      }, delay);
    }
    search.addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });
    search.addEventListener("input", () => load(250));
    kind.onchange = () => { search.value = ""; load(); };
    details.addEventListener("toggle", () => { if (details.open) load(); });
    server.addEventListener("change", () => {
      if (details.open) { search.value = ""; load(); }
    });
    add.onclick = () => {
      const id = results.value;
      if (!id || input.disabled) return;
      names.set(id, results.selectedOptions[0].textContent);
      const prefix = {channel: "#", user: "@", role: "@&"}[kind.value];
      insert(`<${prefix}${id}>`);
      preview();
    };
  }

  function setupEditor(input, server, control, onlyChannels = false) {
    const mentionNames = new Map();
    const toolbar = control("editor-toolbar");
    const rendered = control("editor-rendered");
    const size = control("editor-size");
    const emojiPicker = control("editor-emoji");
    const emojiCategory = control("editor-emoji-category");
    const serverSearch = control("editor-server-search");
    const serverStatus = control("editor-server-status");
    const serverGrid = control("editor-server-grid");
    let emojiRequest = 0;
    let serverEntries = [];

    function replace(start, end, value, from, to = from) {
      if (input.disabled || input.value.length - (end - start) + value.length > input.maxLength) return;
      input.setRangeText(value, start, end);
      input.focus();
      input.setSelectionRange(start + from, start + to);
      input.dispatchEvent(new Event("input", {bubbles: true}));
    }

    function insert(text) {
      replace(input.selectionStart, input.selectionEnd, text, text.length);
    }

    function wrap(mark) {
      const {selectionStart: start, selectionEnd: end} = input;
      const selected = input.value.slice(start, end);
      replace(start, end, mark + selected + mark, mark.length, mark.length + selected.length);
    }

    function prefixLines(prefix, replaceSize = false) {
      const {value, selectionStart, selectionEnd} = input;
      const start = selectionStart ? value.lastIndexOf("\n", selectionStart - 1) + 1 : 0;
      const nextBreak = value.indexOf("\n", selectionEnd > selectionStart && value[selectionEnd - 1] === "\n" ? selectionEnd - 1 : selectionEnd);
      const end = nextBreak < 0 ? value.length : nextBreak;
      const lines = value.slice(start, end).split("\n");
      const formatted = lines.map((line, index) => {
        const body = replaceSize ? line.replace(/^(?:#{1,3}|-#) /, "") : line;
        const mark = prefix === "1. " ? `${index + 1}. ` : prefix;
        return mark + body;
      }).join("\n");
      replace(start, end, formatted, selectionStart === selectionEnd ? formatted.length : 0, formatted.length);
    }

    toolbar.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (button?.dataset.wrap) wrap(button.dataset.wrap);
      if (button?.dataset.prefix) prefixLines(button.dataset.prefix);
    });
    size.addEventListener("change", () => {
      prefixLines(size.value, true);
      size.selectedIndex = 0;
    });
    control("editor-link").addEventListener("click", async () => {
      if (input.disabled) return;
      const {selectionStart, selectionEnd} = input;
      const value = await ask("Adresse du lien (https://…)", {accept: "Insérer", input: true});
      input.setSelectionRange(selectionStart, selectionEnd);
      if (!value) return;
      let url;
      try {
        url = new URL(value);
        if (!["https:", "http:"].includes(url.protocol)) throw new Error();
      } catch {
        notice("Saisis une adresse HTTP ou HTTPS valide.", "error");
        return;
      }
      const label = input.value.slice(input.selectionStart, input.selectionEnd).replace(/[\[\]\r\n]/g, "") || "Lien";
      insert(`[${label}](${url.href.replaceAll("(", "%28").replaceAll(")", "%29")})`);
    });

    const emojiGroups = {
      "Populaires": "😀 😂 🙂 😎 🥳 🤩 ❤️ 🔥 ✅ ❌ ⚠️ 📢 📌 📦 🗺️ 🏁 🏍️ 🛠️ 🚀 🎉 👀 👍 🙌 💪 💬 📸 ✨",
      "Visages": "😀 😃 😄 😁 😆 😅 😂 🤣 😊 🙂 🙃 😉 😌 😍 🥰 😘 😋 😛 😜 🤪 🤔 🫡 🤫 🤭 🤯 😳 😱 😬 😐 🙄 😴 😢 😭 😤 😡 🤬 🤓 😎 🥸 🫠 👻 💀 🤖 👽",
      "Gestes et réactions": "👍 👎 👏 🙌 👐 🤝 🤜 🤛 ✊ 👊 🙏 💪 ✌️ 🤟 🤘 🤙 👌 ✋ 🖐️ 👋 👈 👉 👆 👇 ☝️ 🫶 💯 🔥 💥 ✨ ⭐ 🌟 💫 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔",
      "Annonces et travail": "📢 📣 🔔 🔕 📌 📍 📝 📋 📑 📚 📅 🗓️ ⏰ ⏳ 🕒 ✅ ❌ ☑️ ⚠️ 🛑 🚧 ℹ️ ❗ ❓ 🆕 🔜 🔄 ⬆️ ⬇️ 🔗 📎 📁 📂 💾 📦 🛠️ 🔧 ⚙️ 🧪 🐛 🚀 🗺️ 💡 👀 💬 🗨️",
      "Moto et sport": "🏍️ 🏁 🏆 🥇 🥈 🥉 🏅 🎖️ ⏱️ 🏎️ 🛞 ⛽ 🛣️ 🗺️ 🧰 🔧 🔩 🚦 🚗 🚙 🚲 🛴 🛹 🏂 ⛷️ ⚽ 🏀 🏈 🎮 🎯 🕹️ 🎮 🏟️ 💨 🧢 🥽",
      "Fête et médias": "🎉 🎊 🎈 🎁 🎂 🥳 🎆 🎇 🪩 🎵 🎶 🎤 🎧 🎸 🎹 📷 📸 🎥 📹 🎬 🖼️ 🎨 🖌️ 💿 🖥️ 💻 📱 📡 🚀 🛸 🌈 ☀️ 🌙 🌍 🌎 🌏 ☕ 🍕 🍿",
      "Nature et animaux": "🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐵 🐔 🦉 🦅 🦋 🐝 🐢 🐬 🐟 🐙 🦈 🌱 🌿 🍀 🌵 🌴 🌳 🌲 🌻 🌺 🌸 🌹 🍁 🍂 🍄 🌊 ⚡ ❄️",
    };
    const grid = control("editor-emoji-grid");
    for (const group of Object.keys(emojiGroups)) emojiCategory.add(new Option(group, group));

    function renderClassic() {
      grid.replaceChildren();
      for (const emoji of new Set(emojiGroups[emojiCategory.value].split(" "))) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = emoji;
        button.setAttribute("aria-label", `Insérer ${emoji}`);
        button.addEventListener("click", () => insert(emoji));
        grid.append(button);
      }
    }
    emojiCategory.addEventListener("change", renderClassic);
    renderClassic();

    function emojiImage(entry, inline = false) {
      const image = document.createElement("img");
      const animate = entry.animated && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      image.src = `https://cdn.discordapp.com/emojis/${entry.id}.${animate ? "gif" : "png"}?size=48`;
      image.alt = `:${entry.name}:`;
      image.loading = "lazy";
      image.className = inline ? "inline-emoji" : "server-emoji-image";
      return image;
    }

    function renderServerEmojis() {
      const filter = serverSearch.value.trim().toLowerCase().replace(/^:|:$/g, "");
      const visible = serverEntries.filter(entry => entry.name.toLowerCase().includes(filter));
      serverGrid.replaceChildren();
      serverStatus.textContent = visible.length ? "" : filter ? "Aucun résultat." : "Aucun emoji personnalisé.";
      for (const entry of visible) {
        const button = document.createElement("button");
        const name = document.createElement("span");
        const code = `<${entry.animated ? "a" : ""}:${entry.name}:${entry.id}>`;
        button.type = "button";
        button.title = `:${entry.name}:`;
        button.setAttribute("aria-label", `Insérer :${entry.name}:`);
        name.textContent = entry.name;
        button.append(emojiImage(entry), name);
        button.addEventListener("click", () => insert(code));
        serverGrid.append(button);
      }
    }

    async function loadEmojis() {
      const guild = server.value;
      const current = ++emojiRequest;
      serverSearch.disabled = true;
      serverSearch.value = "";
      serverEntries = [];
      serverGrid.replaceChildren();
      serverStatus.textContent = guild ? "Chargement…" : "Choisis d’abord un serveur.";
      if (!guild) return;
      try {
        const response = await fetch(`/mxrp/api/annonces/emojis/${guild}`, {headers: botProfileHeaders});
        if (current !== emojiRequest) return;
        if (!response.ok) throw new Error();
        const entries = await response.json();
        if (current !== emojiRequest) return;
        serverEntries = entries.filter(entry => /^\d{16,22}$/.test(entry.id));
        serverSearch.disabled = !serverEntries.length;
        renderServerEmojis();
      } catch {
        if (current === emojiRequest) serverStatus.textContent = "Emojis du serveur indisponibles.";
      }
    }
    server.addEventListener("change", () => { if (emojiPicker.open) void loadEmojis(); });
    emojiPicker.addEventListener("toggle", () => { if (emojiPicker.open) void loadEmojis(); });
    serverSearch.addEventListener("input", renderServerEmojis);

    const markElements = {"***": "strong", "**": "strong", "__": "u", "~~": "s", "||": "span", "`": "code", "*": "em", "_": "em"};
    function inline(target, text, depth = 0) {
      if (depth >= 4) return target.append(document.createTextNode(text));
      const tokens = /\[(?<link>[^\]\n]+)\]\(https?:\/\/[^\s)]+\)|<(?<animation>a?):(?<emoji>\w+):(?<id>\d{16,22})>|<(?<mentionPrefix>@&?|#)(?<mentionId>\d{16,22})>|(?<everyone>@everyone\b)|(?<mark>\*\*\*|\*\*|__|~~|\|\||`|\*|_)(?<content>.+?)\k<mark>/g;
      let cursor = 0;
      for (const match of text.matchAll(tokens)) {
        target.append(document.createTextNode(text.slice(cursor, match.index)));
        const {link, animation, emoji, id, mentionPrefix, mentionId, everyone, mark, content} = match.groups;
        if (emoji) {
          target.append(emojiImage({id, name: emoji, animated: animation === "a"}, true));
        } else if (link || mentionId || everyone) {
          const span = document.createElement("span");
          span.className = link ? "editor-accent" : "editor-mention";
          const names = JSON.parse(input.dataset.roleMentions || "{}");
          const symbol = mentionPrefix === "#" ? "#" : "@";
          span.textContent = link || everyone || symbol + (mentionNames.get(mentionId) || names[mentionId] || mentionId);
          target.append(span);
        } else {
          const node = document.createElement(markElements[mark]);
          if (mark === "||") node.className = "editor-spoiler";
          if (mark === "***") node.className = "editor-bold-italic";
          if (mark === "`") node.textContent = content;
          else inline(node, content, depth + 1);
          target.append(node);
        }
        cursor = match.index + match[0].length;
      }
      target.append(document.createTextNode(text.slice(cursor)));
    }

    function preview() {
      rendered.replaceChildren();
      if (!input.value) {
        rendered.textContent = "Ton message apparaîtra ici.";
        return;
      }
      for (const line of input.value.split("\n")) {
        const match = line.match(/^(#{1,3}|-#|>|-|\d+\.) (.*)$/);
        const prefix = match?.[1];
        const tags = {"#": "h3", "##": "h4", "###": "h5", "-#": "small", ">": "blockquote"};
        const block = document.createElement(tags[prefix] || "div");
        if (prefix === "-") block.append("• ");
        if (prefix?.endsWith(".")) block.append(prefix + " ");
        inline(block, match?.[2] ?? line);
        if (!(match?.[2] ?? line)) block.append(document.createElement("br"));
        rendered.append(block);
      }
    }
    setupMentions(input, server, insert, preview, mentionNames, onlyChannels);
    input.addEventListener("input", preview);
    input.addEventListener("editor:refresh", preview);
    preview();
  }

  const configurationGuild = byId("configuration-guild");
  const ticket = byId("ticket-panel-message");
  const roles = byId("self-role-message");
  setupEditor(ticket, configurationGuild, copyControls(ticket));
  setupEditor(roles, configurationGuild, copyControls(roles, byId("self-role-preview-text")));
  const editUrl = byId("announcement-edit-url");
  const editServer = {
    get value() {
      return editUrl.value.match(/\/channels\/(\d{16,22})\//)?.[1] || configurationGuild.value;
    },
    addEventListener(name, callback) {
      editUrl.addEventListener("input", callback);
      configurationGuild.addEventListener(name, callback);
    },
  };
  const edited = byId("announcement-edit-text");
  setupEditor(edited, editServer, copyControls(edited));
  for (const id of ["giveaway-prize", "giveaway-public-message", "giveaway-private-message",
    "welcome-message", "leave-message", "model-ticket-message", "model-rules-message", "model-staff-message"]) {
    const input = byId(id);
    setupEditor(input, configurationGuild, copyControls(input));
  }
  setupEditor(byId("announcement-text"), byId("announcement-guild"), byId, true);
})();

