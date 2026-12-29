package fr.mxrp.host;

import org.json.*;
import java.util.*;

final class TemplateSetup {
    static final String STAFF = String.valueOf((1L << 1) | (1L << 2) | (1L << 7) | (1L << 13) | (1L << 40));
    static final long RESTRICTED = (1L << 1) | (1L << 2) | (1L << 3) | (1L << 4) | (1L << 5) |
        (1L << 7) | (1L << 13) | (1L << 17) | (1L << 22) | (1L << 23) | (1L << 24) | (1L << 27) |
        (1L << 28) | (1L << 29) | (1L << 34) | (1L << 40);
    static final String TEAM_STATS = "📊 STATISTIQUES";
    static final String EQUIPMENT_CATEGORY = "🧰 ÉQUIPEMENT";
    static final String RESULTS = "🏆・resultats", CONFIG_PANEL = "⚙・configuration-bot";
    static final String TEAM_NEW = "👋・nouveaux";
    static final String WELCOME_TOPIC = "Messages de bienvenue publiés automatiquement à chaque arrivée.";
    static final String TEAM_MEMBERS = "👥 Membres", TEAM_RIDERS = "🏁 Pilotes";
    static final String VOICE_CATEGORY = "🎙 VOCAUX TEMPORAIRES", VOICE_LOBBY = "➕ Créer un vocal";
    static final String LOG_CATEGORY = "📚 JOURNAUX", SPAM = "📢・spam-pubs";
    private static final String SHOP_COMMUNITY = "💬 COMMUNAUTÉ", SHOP_MEDIA = "📸・media";
    private static final String LOG_MEMBERS = "👥・logs-membres", LOG_ACTIVITY = "💬・logs-activite",
        LOG_VOICE = "🎙・logs-vocaux", LOG_SERVER = "⚙・logs-serveur";
    private final Discord bot;
    private final DiscordEngine engine;
    TemplateSetup(Discord bot, DiscordEngine engine) { this.bot = bot; this.engine = engine; }
    private static JSONArray a(Object... fields) { return Discord.array(fields); }

    private static JSONObject category(String name, String previous, String role, JSONArray text, JSONArray voice) throws JSONException {
        return Discord.obj("name", name, "previousName", previous, "privateRole", role, "text", text, "voice", voice);
    }
    static JSONObject preset(boolean shop) throws JSONException {
        String staff = shop ? "Staff boutique" : "Staff MXB";
        String service = shop ? "🎫 TICKETS" : "🎫 ASSISTANCE", moderation = "🛡 MODÉRATION", intro = "📌 BIENVENUE";
        String open = "🟠 TICKETS OUVERTS", archives = "📁 ARCHIVES TICKETS";
        String journal = "🛡・journal-moderation", tickets = "🎫・ouvrir-un-ticket", rules = "📜・reglement";
        var roles = shop ? a("Owner", staff, "Créateur", "Client", "Sponso") : a("Owner", staff, "Pilote", "Recrue", "Vérifié");
        var colors = Discord.obj(staff, 0xD97757, "Owner", 0xD4A64E,
            shop ? "Créateur" : "Pilote", 0x4DB7A5, shop ? "Client" : "Recrue", 0x6C99E3, shop ? "Sponso" : "Vérifié", 0xA69DCA);
        var welcome = shop ? a(rules, TEAM_NEW, "📣・annonces") : a(rules, TEAM_NEW, "📣・annonces", "🏁・recrutement", RESULTS);
        var categories = a();
        if (!shop) categories.put(category(TEAM_STATS, "", "", a(), a(TEAM_MEMBERS, TEAM_RIDERS)));
        categories.put(category(intro, "Accueil", "", welcome, a()));
        if (shop) {
            categories.put(category("🛒 CATALOGUE", "Catalogue", "", a("💶・prix", "💳・moyens-de-paiement", "✨・nouveautes"), a()));
            categories.put(category(SHOP_COMMUNITY, "Communauté", "", a("💬・discussion", SHOP_MEDIA, SPAM), a()));
            categories.put(category("🎨 ESPACE CRÉATEURS", "", "Créateur", a("🛠・projets", "📁・ressources"), a()));
        }
        else {
            categories.put(category("🏍 PADDOCK", "Paddock", "", a("💬・discussion", "📸・clips-et-screens", "📢・spam-pubs", "🧩・mods"), a("🔊 Paddock")));
            categories.put(category("🏁 ESPACE PILOTES", "Équipe", "Pilote",
                a("💬・discussion-pilote", "🗺・track", "📅・calendrier", "📝・inscriptions"), a("🔊 Entraînement", "🏁 Course")));
            categories.put(category(EQUIPMENT_CATEGORY, "Équipement", "", a("🏍・motos", "👕・tenues"), a()));
        }
        categories.put(category(VOICE_CATEGORY, "", "", a(), a(VOICE_LOBBY)));
        categories.put(category(service, shop ? "🎫 ASSISTANCE" : "Assistance", "", a(tickets), a()));
        categories.put(category(moderation, shop ? "Staff boutique" : "Staff", staff, a(journal, "🛠・commandes-staff", CONFIG_PANEL, "📋・notes-staff"), a()));
        categories.put(category(LOG_CATEGORY, "", staff, a(LOG_MEMBERS, LOG_ACTIVITY, LOG_VOICE, LOG_SERVER), a()));
        categories.put(category(open, "Tickets privés", staff, a(), a()));
        categories.put(category(archives, "", staff, a(), a()));
        var setup = Discord.obj("staff", staff, "moderationCategory", moderation, "moderationChannel", journal,
            "ticketCategory", open, "ticketArchive", archives, "ticketPanel", tickets,
            "ticketMessage", shop ? "**Assistance boutique MX Bikes**\nChoisis un motif pour échanger en privé avec le staff."
                : "# 🎫 Assistance de la team\nChoisis le motif adapté dans le menu. Le bot ouvre un salon privé avec le staff.\n\n**Pour nous aider à te répondre :** indique ton pseudo MX Bikes, explique ta demande et joins une capture si elle est utile. Pour une candidature, précise aussi tes disponibilités.",
            "motives", shop ? a("Question avant achat", "Suivi de commande", "Téléchargement", "Signalement")
                : a("Recrutement", "Aide sur MX Bikes", "Signalement"),
            "rolePanel", "", "selfRoles", a(),
            "rulesChannel", rules, "rulesMessage", shop
                ? "# 📜 Règlement de la boutique MX Bikes\nLis les règles, puis clique sur **J’accepte le règlement** pour accéder au catalogue et à la communauté.\n\n• Respecte les membres et les créateurs.\n• Consulte les prix et les moyens de paiement avant de commander.\n• Utilise un ticket pour tes questions de commande."
                : "# 🏁 Règlement de la team\nLis ces règles, puis clique sur **J’accepte le règlement** pour accéder aux salons membres.\n\n"
                + "**Sur Discord** — Respecte les autres. Pas d’insultes, de harcèlement ni de spam. Les pubs autorisées restent dans le salon prévu.\n"
                + "**En piste** — Roule proprement, respecte les drapeaux et évite les contacts volontaires. Préviens le staff si tu dois annuler une inscription.\n"
                + "**En cas de problème** — Ouvre un ticket et explique les faits au staff.");
        setup.put("entryRole", shop ? "Client" : "Vérifié");
        setup.put("staffCommands", "🛠・commandes-staff")
            .put("staffMessage", "# 🛡 Panneau de modération\nChoisis une action ci-dessous et complète le formulaire. "
                + "Les formulaires et leurs réponses sont visibles uniquement par toi.\n\n"
                + "Retrouve les actions dans le journal et ouvre les réglages pour gérer l’automodération, les tickets et les autres modules.");
        return Discord.obj("name", shop ? "Boutique MX Bikes" : "Team MX Bikes", "roles", roles,
            "roleColors", colors, "categories", categories, "setup", setup);
    }
    static JSONObject englishPreset(boolean shop) throws JSONException {
        var model = preset(shop);
        model.put("name", shop ? "MX Bikes Shop" : "MX Bikes Team");
        model.put("language", "en");
        var settings = model.getJSONObject("setup");
        settings.put("language", "en");
        settings.put("ticketMessage", shop
            ? "# MX Bikes shop support\nChoose a reason to open a private conversation with the staff."
            : "# Team support\nChoose a reason to open a private ticket. Include your MX Bikes username, a description and a screenshot if useful.");
        settings.put("motives", shop ? a("Before buying", "Order status", "Download", "Report")
            : a("Recruitment", "MX Bikes help", "Report"));
        settings.put("rulesMessage", shop
            ? "# MX Bikes shop rules\nSelect **I accept the rules** to access the catalogue and community. Respect members and creators. Check prices and payment methods before ordering. Open a ticket for help with an order."
            : "# Team rules\nRead the rules and select **I accept the rules** to access the member channels.\n\n"
              + "**Discord** — Respect everyone. Harassment, insults and spam are forbidden. Use the designated channel for advertising.\n"
              + "**On the track** — Ride fairly, respect flags and avoid deliberate contact. Tell the staff if you cancel a registration.\n"
              + "**Need help?** — Open a ticket and explain what happened.");
        settings.put("staffMessage", "# Moderation panel\nChoose an action and complete the form. Only you can see your form and replies.");
        return model;
    }

    private static boolean english(JSONObject settings) { return settings.optString("language").equals("en"); }

    private static boolean privateFor(JSONObject category, String staff) {
        return category != null && staff.equals(category.optString("privateRole"));
    }
    static void validate(JSONObject setup, Set<String> roles, Map<String, JSONObject> categories) throws Exception {
        if (setup == null) return;
        String staff = setup.getString("staff");
        String mod = setup.getString("moderationCategory"), open = setup.getString("ticketCategory"), archive = setup.getString("ticketArchive");
        if (!roles.contains(staff) || !privateFor(categories.get(mod), staff) || !privateFor(categories.get(open), staff) ||
            !privateFor(categories.get(archive), staff) || new HashSet<>(Arrays.asList(mod, open, archive)).size() != 3 ||
            !Templates.names(categories.get(mod).getJSONArray("text"), 30, true).contains(setup.getString("moderationChannel")))
            throw new IllegalArgumentException("La modération, les tickets et leurs archives doivent avoir trois catégories privées du staff.");
        String entryRole = setup.optString("entryRole");
        var destinations = new HashSet<String>();
        for (String field : entryRole.isEmpty() ? new String[]{"ticketPanel", "rolePanel", "rulesChannel"}
            : new String[]{"ticketPanel", "rulesChannel"}) {
            String name = setup.getString(field);
            int count = 0;
            for (var entry : categories.values()) {
                if (!Templates.names(entry.getJSONArray("text"), 30, true).contains(name)) continue;
                if (!entry.optString("privateRole").isEmpty()) count += 2;
                else count++;
            }
            if (count != 1 || !destinations.add(name))
                throw new IllegalArgumentException("Choisis un salon public distinct pour chaque publication : « " + name + " ».");
        }
        var self = Templates.names(setup.getJSONArray("selfRoles"), 10, false);
        if (entryRole.isEmpty() && self.isEmpty() || self.contains(staff) || !roles.containsAll(self))
            throw new IllegalArgumentException("Choisis des rôles à distribuer autres que le rôle staff.");
        if (!entryRole.isEmpty() && (!roles.contains(entryRole) || entryRole.equals(staff) || !self.isEmpty() ||
            !Templates.names(categories.get(mod).getJSONArray("text"), 30, true).contains(setup.optString("staffCommands")) ||
            setup.optString("staffMessage").isBlank() || setup.optString("staffMessage").length() > 2000 ||
            setup.getString("rulesMessage").length() > 1500))
            throw new IllegalArgumentException("La validation obligatoire nécessite un rôle membre, un salon staff et des textes valides.");
        for (var category : categories.values())
            if (self.contains(category.optString("privateRole")) || !entryRole.isEmpty() && entryRole.equals(category.optString("privateRole")))
                throw new IllegalArgumentException("Un rôle attribuable par bouton ne doit pas ouvrir une catégorie privée.");
        if (Templates.names(setup.getJSONArray("motives"), 25, false).isEmpty() ||
            setup.getString("ticketMessage").trim().isEmpty() || setup.getString("ticketMessage").length() > 1800 ||
            setup.getString("rulesMessage").trim().isEmpty() || setup.getString("rulesMessage").length() > 2000)
            throw new IllegalArgumentException("Renseigne au moins un motif et les textes du panneau de tickets et du règlement.");
    }
    static void describe(JSONObject config, JSONArray rows, boolean publish) throws Exception {
        if (config == null) return;
        rows.put(Discord.obj("kind", "Réglage", "action", "Configurer", "name", "Alertes et journal de modération",
            "note", config.getString("moderationChannel")));
        if (!config.optString("entryRole").isEmpty()) {
            rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour", "name", config.getString("rulesChannel"),
                "note", "Bouton obligatoire : J’accepte le règlement"));

        }
        if (!publish) return;
        if (!config.optString("staffCommands").isEmpty())
            rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour",
                "name", config.getString("staffCommands"), "note", "Panneau interactif de modération, tickets et réglages"));
        rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour", "name", config.getString("ticketPanel"),
            "note", "Panneau de tickets : " + String.join(", ", Templates.names(config.getJSONArray("motives"), 25, false))));
        if (!config.optString("entryRole").isEmpty()) return;
        rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour", "name", config.getString("rolePanel"),
            "note", "Rôles à choisir : " + String.join(", ", Templates.names(config.getJSONArray("selfRoles"), 10, false))));
        rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour", "name", config.getString("rulesChannel"),
            "note", "Message de règlement"));
    }
    static void describeOperations(JSONArray rows, boolean shop) throws Exception {
        rows.put(Discord.obj("kind", "Réglage", "action", "Activer", "name", VOICE_CATEGORY,
            "note", "Rejoins le salon d’entrée pour créer un vocal privé que tu peux gérer."));
        rows.put(Discord.obj("kind", "Réglage", "action", "Activer", "name", "Antispam MXRP et Discord",
            "note", shop ? "Les liens sont réservés à spam-pubs. Les images et vidéos sont autorisées dans média et spam-pubs."
                : "Les liens, images et vidéos sont autorisés dans spam-pubs. Le flood et les mentions abusives restent filtrés partout."));
        rows.put(Discord.obj("kind", "Réglage", "action", "Configurer", "name", LOG_CATEGORY,
            "note", "Journaux privés par activité et alertes AutoMod dans le journal de modération."));
    }

    List<String> configureOperations(String guild, JSONObject config, Map<String, String> channels) throws Exception {
        var issues = new ArrayList<String>();
        String journal = destination(channels, config, "moderationChannel");
        var destinations = new JSONObject();
        var groups = Discord.obj(
            LOG_MEMBERS, a("members", "nicknames", "memberRoles", "boosts"),
            LOG_ACTIVITY, a("slashCommands", "messages", "threads", "events"),
            LOG_VOICE, a("voice", "stages"),
            LOG_SERVER, a("channels", "roles", "emojis", "stickers", "invites", "configuration"));
        for (Iterator<String> keys = groups.keys(); keys.hasNext();) {
            String name = keys.next();
            var group = groups.getJSONArray(name);
            for (int i = 0; i < group.length(); i++)
                destinations.put(group.getString(i), Discord.obj("enabled", true, "channel", channels.get(LOG_CATEGORY + "/" + name)));
        }
        for (String key : new String[]{"moderation", "automod"})
            destinations.put(key, Discord.obj("enabled", true, "channel", journal));
        configureModule(guild, "logs", "Journaux", Discord.obj("enabled", true, "defaultChannel", journal,
            "destinations", destinations, "ignored", a()), issues);
        configureModule(guild, "temp-voice", "Vocaux temporaires", Discord.obj("enabled", true,
            "lobby", channels.get(VOICE_CATEGORY + "/" + VOICE_LOBBY), "chatReadOnly", !config.optString("entryRole").isEmpty()), issues);
        String spam = destination(channels, Discord.obj("channel", SPAM), "channel");
        String media = channels.get(SHOP_COMMUNITY + "/" + SHOP_MEDIA);
        var mediaChannels = media == null ? a(spam) : a(spam, media);
        var webChannels = a(spam);
        for (String name : new String[]{"📸・clips-et-screens", "🧩・mods"}) {
            String id = channels.get("🏍 PADDOCK/" + name);
            if (id != null) {
                webChannels.put(id);
                mediaChannels.put(id);
            }
        }
        var rules = Discord.obj(
            "links", Discord.obj("enabled", true, "channels", webChannels),
            "discordLinks", Discord.obj("enabled", true, "channels", a(spam)),
            "invites", Discord.obj("enabled", true, "channels", a(spam)),
            "media", Discord.obj("enabled", true, "channels", mediaChannels),
            "caps", Discord.obj("enabled", true, "limit", 75),
            "emojis", Discord.obj("enabled", true, "limit", 8),
            "mentions", Discord.obj("enabled", true, "limit", 5),
            "pings", Discord.obj("enabled", true, "values", a("@everyone", "@here")),
            "flood", Discord.obj("enabled", true, "limit", 5),
            "words", Discord.obj("enabled", true, "values", a("claim your free nitro", "claim free nitro", "send crypto to receive")));
        configureModule(guild, "automod", "Antispam MXRP", Discord.obj("enabled", true, "rules", rules), issues);
        try { bot.configureDiscordProtection(guild, journal, spam); }
        catch (Exception error) { issues.add("AutoMod Discord : " + error.getMessage()); }
        return issues;
    }

    void configureStats(String guild, Map<String, String> roles, Map<String, String> channels, List<String> issues) throws Exception {
        for (String prefix : new String[]{TEAM_MEMBERS, TEAM_RIDERS}) {
            String channel = channels.get(TEAM_STATS + "/" + prefix);
            if (channel == null) continue;
            boolean riders = prefix.equals(TEAM_RIDERS);
            configureModule(guild, "stats", prefix, Discord.obj("mode", "existing",
                "channel", channel, "prefix", prefix,
                "kind", riders ? "roleMembers" : "members", "target", riders ? roles.get("Pilote") : ""), issues);
        }
    }

    private void configureModule(String guild, String module, String title, JSONObject settings, List<String> issues) {
        try { engine.configuration(guild + "/" + module, settings, true); }
        catch (Exception error) { issues.add(title + " : " + error.getMessage()); }
    }

    void check(String guild) throws Exception { engine.configuration(guild + "/ready", null, true); }

    void checkWelcome(String guild) throws Exception {
        var settings = (JSONObject)engine.configuration(guild + "/members", null, true);
        if (!settings.optBoolean("available"))
            throw new IllegalArgumentException("Active Server Members Intent dans le portail Discord pour envoyer les messages de bienvenue.");
    }

    boolean configureWelcome(String guild, JSONObject config, Map<String, String> channels) throws Exception {
        String channel = destination(channels, Discord.obj("channel", TEAM_NEW), "channel");
        String rules = destination(channels, config, "rulesChannel");
        String message = english(config)
            ? "👋 Welcome {membre} to **{serveur}**! Read and accept the rules in <#" + rules + "> to unlock the member channels."
            : "👋 Bienvenue {membre} dans **{serveur}** !\n"
              + (config.optString("entryRole").equals("Client")
                ? "Pour accéder au catalogue et à la communauté, lis et accepte le règlement dans <#" + rules + ">."
                : "Pour rejoindre le paddock, lis et accepte le règlement dans <#" + rules + ">. À bientôt en piste ! 🏁");
        var protectedChannels = a(rules, channel);
        for (String name : new String[]{"📣・annonces", "🏁・recrutement", RESULTS}) {
            String id = channels.get("📌 BIENVENUE/" + name);
            if (id != null) protectedChannels.put(id);
        }
        var saved = (JSONObject)engine.configuration(guild + "/members", Discord.obj("action", "template-welcome", "reactionLocks", protectedChannels,
            "welcome", Discord.obj("enabled", true, "channel", channel, "message", message, "card", true)), true);
        var welcome = saved.optJSONObject("welcome");
        if (welcome == null || !welcome.optBoolean("card") || !welcome.optBoolean("enabled") || !channel.equals(welcome.optString("channel")))
            throw new IllegalArgumentException("La carte de bienvenue n’a pas été enregistrée par le moteur MXRP.");
        return saved.optBoolean("available");
    }

    private String destination(Map<String, String> channels, JSONObject config, String key) throws Exception {
        String end = "/" + config.getString(key);
        for (var entry : channels.entrySet())
            if (entry.getKey().endsWith(end)) return entry.getValue();
        throw new IllegalArgumentException("Salon de publication introuvable.");
    }
    void acceptRules(String guild, String key, JSONObject cfg, Map<String, String> roles,
                     Map<String, String> channels, JSONArray report) throws Exception {
        if (cfg == null || cfg.optString("entryRole").isEmpty()) return;
        String channel = destination(channels, cfg, "rulesChannel");
        String oldRules = bot.prefs.getString("model-rules:" + guild + ":" + key + ":" + channel, "");
        String acceptanceKey = Templates.digest("rules-acceptance:" + key).substring(0, 30).toLowerCase(java.util.Locale.ROOT).replace('_', '-');
        var choices = a(Discord.obj("role", roles.get(cfg.getString("entryRole")), "label", english(cfg) ? "I accept the rules" : "J’accepte le règlement", "emoji", "✅"));
        var result = (JSONArray)engine.configuration(guild + "/self-roles", Discord.obj("channel", channel,
            "templateKey", acceptanceKey, "acceptance", true, "replaceMessage", oldRules,
            "text", cfg.getString("rulesMessage"), "choices", choices), true);
        boolean found = false;
        for (int i = 0; i < result.length(); i++) {
            var entry = result.getJSONObject(i);
            if (acceptanceKey.equals(entry.optString("templateKey")) && channel.equals(entry.optString("channel"))) {
                report.put(Discord.obj("name", "Règlement à accepter", "url", entry.getString("url")));
                found = true;
            }
        }
        if (!found) throw new IllegalArgumentException("La publication du règlement n’a pas été confirmée.");
        engine.configuration(guild + "/self-roles", Discord.obj("action", "retire-template", "templateKey", key), true);
    }
    void finish(String guild, String key, JSONObject cfg, Map<String, String> roles, Map<String, String> channels,
                Map<String, JSONObject> categories, boolean publish, JSONArray report) throws Exception {
        if (cfg == null) return;
        String mod = channels.get(cfg.getString("moderationCategory") + "/" + cfg.getString("moderationChannel"));
        String staff = roles.get(cfg.getString("staff"));
        String open = categories.get(cfg.getString("ticketCategory")).getString("id");
        bot.syncCommandStaff(guild, staff);
        bot.prefs.edit().putString("alerts:" + guild, mod).putString("staff:" + guild, staff).putString("tickets:" + guild, open).apply();
        if (!publish) return;
        var panel = (JSONObject)engine.configuration(guild + "/tickets", Discord.obj("templateKey", key,
            "channel", destination(channels, cfg, "ticketPanel"), "category", open,
            "archive", categories.get(cfg.getString("ticketArchive")).getString("id"), "adminRoles", a(staff),
            "mode", "menu", "message", cfg.getString("ticketMessage"),
            "motifs", String.join("\n", Templates.names(cfg.getJSONArray("motives"), 25, false))), true);
        report.put(Discord.obj("name", "Panneau de tickets", "url", panel.getString("url")));
        if (!cfg.optString("staffCommands").isEmpty()) {
            String commands = channels.get(cfg.getString("moderationCategory") + "/" + cfg.getString("staffCommands"));
            bot.installCommands(guild);
            var buttons = ModerationPanel.buttons("https://discord.com/channels/" + guild + "/" + mod, panel.getString("url"));
            if (Templates.builtIn(key)) {
                publishMessage(guild, key + "-staff", commands, "Commandes du staff",
                    (english(cfg) ? "# Staff commands\n" : "# Commandes du staff\n") + "`/mxrp-avertir` · `/mxrp-timeout` · `/mxrp-expulser` · `/mxrp-bannir`\n"
                    + "`/clear salon` · `/mod mute-vocal` · `/mod demute-vocal`", a(), report);
            } else {
                publishMessage(guild, key + "-staff", commands, "Panneau de modération", cfg.getString("staffMessage"), buttons, report);
                bot.prefs.edit().putString("staff-panel-channel:" + guild, commands).apply();
            }
        }
        if (!cfg.optString("entryRole").isEmpty()) return;
        var choices = a();
        for (String role : Templates.names(cfg.getJSONArray("selfRoles"), 10, false))
            choices.put(Discord.obj("role", roles.get(role), "label", role));
        String target = destination(channels, cfg, "rolePanel");
        var panels = (JSONArray)engine.configuration(guild + "/self-roles", Discord.obj("templateKey", key,
            "channel", target, "text", english(cfg) ? "**Choose your roles**\nSelect a button to receive the role." : "**Choisis tes rôles**\nClique sur un bouton pour obtenir le rôle associé.",
            "choices", choices), true);
        for (int i = 0; i < panels.length(); i++) {
            var entry = panels.getJSONObject(i);
            if (key.equals(entry.optString("templateKey")) && target.equals(entry.optString("channel")))
                report.put(Discord.obj("name", "Panneau de rôles", "url", entry.getString("url")));
        }
        publishMessage(guild, key, destination(channels, cfg, "rulesChannel"), "Règlement", cfg.getString("rulesMessage"), null, report);
    }

    void publishConfiguration(String guild, JSONObject cfg, Map<String, String> channels, JSONArray report) throws Exception {
        String channel = channels.get(cfg.getString("moderationCategory") + "/" + CONFIG_PANEL);
        String base = "https://discord.com/channels/" + guild + "/";
        var buttons = ModerationPanel.buttons(base + destination(channels, cfg, "moderationChannel"),
            base + destination(channels, cfg, "ticketPanel"));
        String text = "# 🛡 Modération et configuration\nChoisis une action de modération ou ouvre les réglages du bot. "
            + "Les formulaires et les réglages s’ouvrent en privé. Ils sont réservés au propriétaire du serveur et au staff.";
        publishMessage(guild, "team-configuration", channel, "Modération et configuration", text, buttons, report);
        bot.prefs.edit().putString("staff-panel-channel:" + guild, channel).apply();
    }

    void publishRecruitment(String guild, JSONObject cfg, Map<String, String> channels, JSONArray report) throws Exception {
        String recruitment = channels.get("📌 BIENVENUE/🏁・recrutement");
        if (recruitment != null) {
            String ticket = destination(channels, cfg, "ticketPanel");
            publishRecruitmentMessage(guild, recruitment, ticket, english(cfg), report);
        }
    }

    void publishRecruitmentMessage(String guild, String recruitment, String ticket, boolean english, JSONArray report) throws Exception {
        publishMessage(guild, "team-recruitment", recruitment, "Recrutement",
                english ? "# 🏁 Join the team\nOpen a **Recrutement** ticket in <#" + ticket + "> to apply."
                    : "# 🏁 Rejoindre la team\nPour postuler, ouvre un ticket **Recrutement** dans <#" + ticket + ">.",
                null, report);
    }

    private void publishMessage(String guild, String key, String channel, String name, String content, JSONArray components, JSONArray report) throws Exception {
        String pref = "model-rules:" + guild + ":" + key + ":" + channel;
        String prior = bot.prefs.getString(pref, "");
        String path = "/channels/" + channel + "/messages";
        var body = Discord.obj("content", content, "allowed_mentions", Discord.obj("parse", a()));
        if (components != null) body.put("components", components);
        JSONObject sent = null;
        if (!prior.isEmpty()) {
            try { sent = (JSONObject)bot.rest("PATCH", path + "/" + Discord.id(prior), body); }
            catch (Discord.Error error) { if (error.code != 404) throw error; }
        }
        if (sent == null) {
            body.put("nonce", Templates.digest(pref).substring(0, 24)).put("enforce_nonce", true);
            sent = (JSONObject)bot.rest("POST", path, body);
        }
        String id = sent.getString("id");
        bot.prefs.edit().putString(pref, id).commit();
        report.put(Discord.obj("name", name, "url", "https://discord.com/channels/" + guild + "/" + channel + "/" + id));
    }
}
