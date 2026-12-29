const {ChannelType} = require("discord.js");

const field = (key, label, type, extra = {}) => ({key, label, type, ...extra});
const toggle = (key, label) => field(key, label, "bool");
const text = (key, label, max = 1500, required = false) => field(key, label, "text", {max, required});
const number = (key, label, min, max) => field(key, label, "number", {min, max, required: true});
const select = (key, label, options) => field(key, label, "select", {options});
const roles = (key, label, max = 10) => field(key, label, "role", {max, multiple: true});
const role = (key, label) => field(key, label, "role");
const channels = (key, label, types, max = 1, multiple = false) => field(key, label, "channel", {types, max, multiple});
const channel = (key, label = "Salon", max = 1, multiple = false) =>
  channels(key, label, [ChannelType.GuildText, ChannelType.GuildAnnouncement], max, multiple);
const category = (key, label) => channels(key, label, [ChannelType.GuildCategory]);
const vocal = (key, label) => channels(key, label, [ChannelType.GuildVoice]);
const eachLine = value => (value || "").split(/\r?\n/).map(item => item.trim()).filter(Boolean);
const opt = (key, label) => ({value: key, label});
const display = (item, fallback) => item?.trim().split("\n")[0].replace(/^(?:#{1,3}|-#|>)\s+|\*\*|__/g, "").trim() || fallback;
const textEntry = (entry, fallback) => ({enabled: Boolean(entry?.enabled), channel: entry?.channel || "", message: entry?.message ?? fallback});
const exceptions = saved => ({roles: saved?.roles || [], channels: saved?.channels || [], users: saved?.users || []});
const exceptionsFields = (key, suffix = "") => [
  roles(key + "roles", "Rôles exemptés" + suffix, 100),
  channels(key + "channels", "Salons et catégories exemptés" + suffix, [], 300, true),
  field(key + "users", "Utilisateurs exemptés" + suffix, "user", {max: 100, multiple: true}),
];

const sections = {
  releases: {
    emoji: "📦", hint: "Annonces GitHub de Ragdoll",
    title: "Releases Ragdoll", load: s => ({enabled: Boolean(s.releases?.enabled), channel: s.releases?.channel || "", mention: s.releases?.mention || "none", roles: s.releases?.roles || []}),
    fields: d => [toggle("enabled", "Annonces actives"), channel("channel", "Salon des releases"),
      select("mention", "Mention", [opt("none", "Sans mention"), opt("everyone", "@everyone"), opt("role", "Rôles choisis"), opt("both", "@everyone et rôles choisis")]),
      ...(["role", "both"].includes(d.mention) ? [roles("roles", "Rôles à notifier", 5)] : [])],
  },
  roadmap: {
    emoji: "🗺️", hint: "Roadmap tenue à jour dans un salon",
    title: "Roadmap Ragdoll", load: s => ({enabled: Boolean(s.roadmap?.enabled), channel: s.roadmap?.channel || ""}),
    fields: () => [toggle("enabled", "Roadmap active"), channel("channel", "Salon de la roadmap")],
  },
  members: {
    emoji: "👋", hint: "Messages, rôles et mentions à l’arrivée",
    title: "Accueil et départs",
    load: s => ({welcome: textEntry(s.members.welcome, ""), leave: textEntry(s.members.leave, ""),
      arrivalRoles: s.members.arrivalRoles || [], arrivalPingChannels: s.members.arrivalPingChannels || []}),
    fields: () => [toggle("welcome.enabled", "Message d’accueil actif"), channel("welcome.channel", "Salon de bienvenue"),
      text("welcome.message", "Texte de bienvenue", 1800), toggle("leave.enabled", "Message de départ actif"),
      channel("leave.channel", "Salon des départs"), text("leave.message", "Texte de départ", 1800),
      roles("arrivalRoles", "Rôles à l’arrivée"), channel("arrivalPingChannels", "Salons des mentions éclair", 5, true)],
  },
  tickets: {
    emoji: "🎫", hint: "Créer ou modifier un panneau",
    title: "Panneaux de tickets",
    entities: s => s.panels.map(p => opt(p.id, display(p.message, p.id))),
    load: (s, id) => {
      const p = s.panels.find(item => item.id === id);
      return {panel: p?.id || "", channel: p?.channel || "", category: p?.category || "", archive: p?.archive || "",
        message: p?.message || "", mode: p?.mode || "button", adminRoles: p?.adminRoles || [],
        motifs: p?.motifs || "", byMotive: Object.fromEntries(eachLine(p?.motifs).map((name, i) => [name, p?.motifRoles?.[i] || []]))};
    },
    fields: d => [
      ...(d.panel ? [] : [channel("channel", "Salon de publication")]), category("category", "Catégorie des tickets actifs"),
      category("archive", "Catégorie des archives"), roles("adminRoles", "Rôles admin des tickets"),
      text("message", "Texte du panneau", 1800, true), select("mode", "Ouverture", [opt("button", "Bouton unique"), opt("menu", "Menu de motifs")]),
      ...(d.mode === "menu" ? [text("motifs", "Motifs, un par ligne", 1600, true),
        ...eachLine(d.motifs).slice(0, 25).map((name, index) => roles("motive:" + index, "Rôles du motif · " + name))] : []),
    ],
    payload: ({byMotive, ...d}) => ({...d, ...(d.mode === "menu" ? {motifRoles: [...new Set(eachLine(d.motifs))].map(name => Object.hasOwn(byMotive, name) ? byMotive[name] : [])} : {})}),
    saveLabel: "Publier le panneau",
  },
  "tickets-pause": {
    emoji: "⏸️", hint: "Suspendre les nouveaux tickets",
    title: "Ouverture des tickets", api: "tickets",
    load: s => ({action: "availability", paused: Boolean(s.ticketAvailability?.paused)}),
    fields: () => [toggle("paused", "Mettre les nouveaux tickets en pause")],
  },
  "self-roles": {
    emoji: "🎭", hint: "Publier un panneau de rôles",
    title: "Rôles à choisir",
    load: () => ({channel: "", text: "", amount: 1, choices: [{role: "", label: "", description: "", emoji: ""}]}),
    fields: d => [channel("channel", "Salon de publication"), text("text", "Texte du panneau", 1500, true),
      number("amount", "Nombre de boutons", 1, 10),
      ...Array.from({length: d.amount}, (_, i) => [role(`choices.${i}.role`, `Bouton ${i + 1} · rôle`),
        text(`choices.${i}.label`, `Bouton ${i + 1} · libellé`, 80),
        text(`choices.${i}.description`, `Bouton ${i + 1} · description`, 200),
        text(`choices.${i}.emoji`, `Bouton ${i + 1} · emoji`, 65)]).flat()],
    payload: d => ({channel: d.channel, text: d.text, choices: Array.from({length: d.amount}, (_, i) => d.choices[i] || {})}),
    saveLabel: "Publier le panneau",
  },
  social: {
    emoji: "📡", hint: "YouTube, Twitch, Instagram, TikTok",
    title: "Réseaux sociaux",
    note: "Les identifiants Twitch, Instagram et TikTok se saisissent dans le tableau de bord MXRP Host.",
    entities: s => s.social.map(p => opt(p.id, `${p.label} · ${p.platform}`)),
    load: (s, id) => {
      const p = s.social.find(item => item.id === id);
      return {id: p?.id, platform: p?.platform || "youtube", channel: p?.channel || "",
        account: p?.account || "", label: p?.label || "", enabled: p?.enabled ?? true};
    },
    fields: d => [...(d.id ? [] : [select("platform", "Plateforme", ["YouTube", "Twitch", "Instagram", "TikTok"].map(label => opt(label.toLowerCase(), label)))]),
      channel("channel", "Salon des notifications"), ...(d.platform === "tiktok" ? [] : [text("account", "Lien ou compte", 200)]),
      text("label", "Nom affiché", 80), toggle("enabled", "Surveillance active")],
    remove: d => d.id && {action: "remove", id: d.id},
  },
  logs: {
    emoji: "📚", hint: "Salons des journaux par activité",
    title: "Logs Discord",
    load: s => ({enabled: Boolean(s.logs.enabled), defaultChannel: s.logs.defaultChannel || "", ignored: s.logs.ignored || [],
      destinations: Object.fromEntries(s.logs.modules.map(({key}) => [key, {enabled: Boolean(s.logs.destinations[key]?.enabled), channel: s.logs.destinations[key]?.channel || ""}]))}),
    fields: (_, s) => [toggle("enabled", "Logs actifs"), channel("defaultChannel", "Salon de destination par défaut"),
      channels("ignored", "Salons sources ignorés", [], 500, true), ...s.logs.modules.flatMap(({key, name}) =>
        [toggle(`destinations.${key}.enabled`, name + " · activation"), channel(`destinations.${key}.channel`, name + " · salon")])],
  },
  automod: {
    emoji: "🛡️", hint: "Règles et exceptions des messages",
    title: "Automodération",
    load: s => ({enabled: Boolean(s.automod.enabled), staffExempt: s.automod.staffExempt !== false, ...exceptions(s.automod),
      rules: Object.fromEntries(Object.entries(s.automod.definitions).map(([key, spec]) => {
        const rule = s.automod.rules[key];
        return [key, {enabled: Boolean(rule?.enabled), ...exceptions(rule), limit: rule?.limit ?? spec.default, values: (rule?.values || []).join("\n")}];
      }))}),
    fields: (_, s) => [toggle("enabled", "Automodération active"), toggle("staffExempt", "Ne pas filtrer le staff"), ...exceptionsFields("", " · toutes les règles"),
      ...Object.entries(s.automod.definitions).flatMap(([key, spec]) => {
        const path = `rules.${key}.`;
        return [toggle(path + "enabled", spec.title + " · activation"),
          ...(spec.input === "number" ? [number(path + "limit", spec.title + " · seuil", spec.min, spec.max)]
            : spec.input ? [text(path + "values", spec.title + " · une valeur par ligne", 2640)] : []),
          ...exceptionsFields(path, " · " + spec.title)];
      })],
    payload: d => ({...d, rules: Object.fromEntries(Object.entries(d.rules).map(([key, rule]) => [key, {...rule, values: eachLine(rule.values)}]))}),
  },
  honeypot: {
    emoji: "🪤", hint: "Salon piège et images d’arnaque",
    title: "Protection contre les raids",
    load: s => ({enabled: Boolean(s.honeypot.enabled), channel: s.honeypot.channel || "", imageEnabled: Boolean(s.honeypot.imageEnabled)}),
    fields: () => [toggle("enabled", "Salon piège actif"), channels("channel", "Salon réservé au piège", [ChannelType.GuildText]),
      toggle("imageEnabled", "Filtre d’images crypto actif")],
    note: "Une détection peut supprimer les messages des 3 dernières heures et expulser leur auteur.",
  },
  stats: {
    emoji: "📊", hint: "Compteurs dans les noms de vocaux",
    title: "Salons de statistiques",
    entities: s => s.stats.entries.map(entry => opt(entry.channel, entry.prefix)),
    load: (s, id) => id ? {existing: id} : {kind: "members", prefix: "Membres", mode: "new", channel: "", target: ""},
    fields: (d, s) => d.existing ? [] : [
      select("kind", "Statistique", Object.entries(s.stats.kinds).filter(([, entry]) => !entry.needsMembers || s.stats.membersEnabled).map(([key, entry]) => opt(key, entry.title))),
      text("prefix", "Nom du compteur", 65, true),
      ...(d.kind === "roleMembers" ? [role("target", "Rôle à compter")] : d.kind === "categoryChannels" ? [category("target", "Catégorie à compter")] : []),
      select("mode", "Salon vocal", [opt("new", "Créer un vocal"), opt("existing", "Utiliser un vocal existant")]),
      ...(d.mode === "existing" ? [vocal("channel", "Salon à renommer")] : [])],
    payload: d => ({...d, prefix: d.prefix}),
    remove: d => d.existing && {action: "remove", channel: d.existing},
    saveLabel: "Ajouter le compteur",
  },
  "temp-voice": {
    emoji: "🎙️", hint: "Vocal créé à l’arrivée d’un membre",
    title: "Vocaux temporaires",
    load: s => ({enabled: Boolean(s.tempVoice.enabled), lobby: s.tempVoice.lobby || "", create: false}),
    fields: d => [toggle("enabled", "Création automatique active"), toggle("create", "Créer un nouveau vocal d’entrée"),
      ...(d.create ? [] : [vocal("lobby", "Salon d’entrée existant")])],
  },
  "self-role-list": {
    emoji: "🔗", hint: "Liens des panneaux en ligne",
    title: "Panneaux de rôles publiés",
    load: s => ({links: s.selfRoles.map(p => `[Ouvrir le panneau](${p.url})`)}),
    fields: () => [], readOnly: true,
  },
  message: {
    emoji: "📣", hint: "Écrire dans un ou plusieurs salons",
    title: "Publier un message",
    load: () => ({channels: [], extra: "", content: "", image: "", notify: false}),
    fields: () => [channels("channels", "Salons de destination sur ce serveur", [ChannelType.GuildText, ChannelType.GuildAnnouncement,
      ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread], 250, true),
      text("extra", "Autres destinations (liens de salon)", 3800),
      text("content", "Message Discord (Markdown et émojis)", 2000),
      text("image", "Lien d’image ou de GIF (facultatif)", 500), toggle("notify", "Notifier les mentions écrites dans le texte")],
    saveLabel: "Publier",
  },
};

module.exports = {sections, eachLine};
