package fr.mxrp.host;

import org.json.*;
import java.util.*;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;

final class Templates {
    private static final long VIEW = 1024, SEND = 2048, CHAT = VIEW | SEND | 65536, CONNECT = 1 << 20;
    private static final int MEMBERS = 1, RULES = 2, ARCHIVE = 3, WELCOME = 4, ANNOUNCEMENT = 5,
        EQUIPMENT = 6, TICKET_PANEL = 7, VOICE_LOBBY = 8, STATISTICS = 9, SYNC_PUBLIC = 10, SYNC_PRIVATE = 11, ROLE_PRIVATE = 12;
    private static final long THREADS = (1L << 35) | (1L << 36) | (1L << 38);
    private static final long WRITING = SEND | THREADS | (1L << 46) | (1L << 49);
    private static final long WELCOME_DENY = WRITING | CONNECT | 64;
    private static final int SUPPRESS_JOIN_NOTIFICATIONS = 1;
    private final Discord bot;
    private final TemplateSetup setup;

    Templates(Discord bot, DiscordEngine engine) {
        this.bot = bot;
        setup = new TemplateSetup(bot, engine);
    }
    JSONObject all() throws Exception {
        var items = new JSONObject(bot.prefs.getString("templates", "{}"));
        items.put("team", TemplateSetup.preset(false));
        items.put("boutique", TemplateSetup.preset(true));
        items.put("team-en", TemplateSetup.englishPreset(false));
        items.put("boutique-en", TemplateSetup.englishPreset(true));
        return items;
    }
    static boolean teamPreset(String key) { return key.equals("team") || key.equals("team-en"); }
    static boolean builtIn(String key) { return teamPreset(key) || key.equals("boutique") || key.equals("boutique-en"); }
    synchronized void save(String key, JSONObject template) throws Exception {
        if (!key.matches("[a-z0-9-]{1,40}") || builtIn(key))
            throw new IllegalArgumentException("Choisis un identifiant réutilisable en minuscules, avec des chiffres ou des tirets.");
        validate(template);
        var saved = new JSONObject(bot.prefs.getString("templates", "{}"));
        if (!saved.has(key) && saved.length() >= 50) throw new IllegalArgumentException("Limite de 50 modèles personnels.");
        saved.put(key, template);
        bot.prefs.edit().putString("templates", saved.toString()).apply();
    }
    synchronized void remove(String key) throws Exception {
        var saved = new JSONObject(bot.prefs.getString("templates", "{}"));
        if (saved.remove(key) == null) throw new IllegalArgumentException("Seuls les modèles personnels peuvent être supprimés.");
        bot.prefs.edit().putString("templates", saved.toString()).apply();
    }
    static Set<String> names(JSONArray input, int limit, boolean text) throws JSONException {
        if (input.length() > limit) throw new IllegalArgumentException("Trop d’éléments dans le modèle.");
        var result = new LinkedHashSet<String>();
        for (int i = 0; i < input.length(); i++) {
            String name = label(input.getString(i));
            if (text && !name.matches("(?:[^\\s・]+・)?[a-z0-9_-]+"))
                throw new IllegalArgumentException("Utilise un nom texte comme annonces ou 📣・annonces.");
            if (!result.add(name)) throw new IllegalArgumentException("Nom en double : " + name);
        }
        return result;
    }
    private static String label(String name) {
        if (name.isEmpty() || name.length() > 80 || !name.equals(name.trim()) || name.matches("(?s).*\\p{Cntrl}.*"))
            throw new IllegalArgumentException("Nom de 1 à 80 caractères, sans espaces au début ou à la fin.");
        return name;
    }
    private static final Map<String, Long> EVERYONE = Map.of(
        "send", 1L << 11, "attach", 1L << 15, "connect", 1L << 20);
    private static final Map<String, String> EVERYONE_LABELS = Map.of(
        "send", "Écrire dans les salons", "attach", "Joindre des fichiers", "connect", "Rejoindre les vocaux");

    private static JSONObject aliases(JSONObject spec, String key) {
        var value = spec.optJSONObject(key);
        return value == null ? new JSONObject() : value;
    }
    private static Set<String> sortedKeys(JSONObject object) {
        var keys = new TreeSet<String>();
        object.keys().forEachRemaining(keys::add);
        return keys;
    }
    private static void validateAliases(JSONObject spec, String key, Set<String> names, boolean text) throws Exception {
        var map = aliases(spec, key);
        for (String name : sortedKeys(map)) {
            String previous = map.getString(name);
            if (!names.contains(name) || previous.equals(name) || names.contains(previous) || previous.equalsIgnoreCase("@everyone"))
                throw new IllegalArgumentException("Renommage ambigu : " + previous + " → " + name);
            names(Discord.array(previous), 1, text);
        }
    }

    private void validate(JSONObject template) throws Exception {
        label(template.getString("name"));
        Set<String> roles = names(template.getJSONArray("roles"), 25, false);
        if (roles.stream().anyMatch(x -> x.equalsIgnoreCase("@everyone")))
            throw new IllegalArgumentException("Le rôle @everyone est réservé.");
        validateAliases(template, "roleAliases", roles, false);
        var permissions = aliases(template, "everyone");
        for (String permission : sortedKeys(permissions))
            if (!EVERYONE.containsKey(permission) || !(permissions.get(permission) instanceof Boolean))
                throw new IllegalArgumentException("Permission @everyone non prise en charge.");
        var categories = template.getJSONArray("categories");
        if (categories.length() == 0 || categories.length() > 25) throw new IllegalArgumentException("Ajoute 1 à 25 catégories.");
        var used = new HashMap<String, JSONObject>();
        int total = roles.size() + categories.length();
        for (int i = 0; i < categories.length(); i++) {
            var c = categories.getJSONObject(i);
            String name = label(c.getString("name")), role = c.optString("privateRole");
            if (used.put(name, c) != null) throw new IllegalArgumentException("Catégorie en double : " + name);
            if (!role.isEmpty() && !role.equalsIgnoreCase("@everyone") && !roles.contains(role)) throw new IllegalArgumentException("Rôle privé absent du modèle : " + role);
            validateAliases(c, "textAliases", names(c.getJSONArray("text"), 30, true), true);
            validateAliases(c, "voiceAliases", names(c.getJSONArray("voice"), 30, false), false);
            total += names(c.getJSONArray("text"), 30, true).size() + names(c.getJSONArray("voice"), 30, false).size();
        }
        if (total > 100) throw new IllegalArgumentException("Limite de 100 rôles et salons par modèle.");
        TemplateSetup.validate(template.optJSONObject("setup"), roles, used);
    }
    private static JSONObject find(JSONArray list, String name, int type, String parent, String alias) throws Exception {
        JSONObject exact = null, previous = null;
        for (int i = 0; i < list.length(); i++) {
            var value = list.getJSONObject(i);
            if (type == -1 ? value.optBoolean("managed") : value.optInt("type") != type) continue;
            if (parent != null && !parent.equals(value.optString("parent_id"))) continue;
            if (name.equals(value.optString("name"))) {
                if (exact != null) throw new IllegalArgumentException("Plusieurs éléments portent le nom « " + name + " ».");
                exact = value;
            } else if (!alias.isEmpty() && alias.equals(value.optString("name"))) {
                if (previous != null) throw new IllegalArgumentException("Plusieurs éléments portent le nom « " + alias + " ».");
                previous = value;
            }
        }
        return exact != null ? exact : previous;
    }
    private static JSONObject byId(JSONArray list, String id) throws JSONException {
        for (int i = 0; list != null && i < list.length(); i++) {
            var element = list.getJSONObject(i);
            if (id.equals(element.optString("id"))) return element;
        }
        return null;
    }
    private static long bits(JSONObject rule, String key) {
        return rule == null ? 0 : Long.parseUnsignedLong(rule.optString(key, "0"));
    }
    private void checkAccess(JSONObject current, String guild, String role, String botId) throws Exception {
        if (current == null) return;
        var rules = current.optJSONArray("permission_overwrites");
        boolean hidden = (bits(byId(rules, guild), "deny") & VIEW) != 0;
        boolean compatible = role.isEmpty() ? !hidden : hidden && (bits(byId(rules, role), "allow") & VIEW) != 0;
        for (int i = 0; !role.isEmpty() && rules != null && i < rules.length(); i++) {
            var rule = rules.getJSONObject(i);
            String id = rule.getString("id");
            if (!id.equals(role) && !id.equals(botId) && (bits(rule, "allow") & VIEW) != 0) compatible = false;
        }
        if (!compatible) throw new IllegalArgumentException("Accès différents du modèle dans « " + current.getString("name") +
            " ». Renomme cet élément dans la copie du modèle, ou sélectionne-le comme salon de modération s’il correspond.");
    }
    JSONObject targets(String guild) throws Exception {
        String root = "/guilds/" + guild;
        var info = (JSONObject)bot.rest("GET", root, null);
        var channels = (JSONArray)bot.rest("GET", root + "/channels", null);
        String suggestion = "";
        for (String field : new String[]{"safety_alerts_channel_id", "public_updates_channel_id"}) {
            JSONObject match = byId(channels, info.optString(field));
            if (match != null && match.optInt("type") == 0) { suggestion = match.getString("id"); break; }
        }
        var result = Discord.array();
        for (int i = 0; i < channels.length(); i++) {
            var item = channels.getJSONObject(i);
            if (item.optInt("type") != 0) continue;
            String name = item.getString("name"), id = item.getString("id");
            if (suggestion.isEmpty() && name.matches("(?iu).*(modération|moderation|alertes-de-sécurité|mod-alerts).*"))
                suggestion = id;
            result.put(Discord.obj("id", id, "name", name));
        }
        return Discord.obj("channels", result, "suggested", suggestion);
    }
    private static final class Step {
        final String name, parent, role;
        final int type;
        final JSONObject current;
        final boolean selected;
        int accessMode;
        boolean changeAccess, move, reorder, counter, preserveExisting;
        Step(String name, String parent, String role, int type, JSONObject current, boolean selected) {
            this.name = name;
            this.parent = parent;
            this.role = role;
            this.type = type;
            this.current = current;
            this.selected = selected;
        }
        boolean changes() { return !preserveExisting && (current == null || selected || move || reorder || changeAccess || (counter ? name.equals(current.optString("name")) : !name.equals(current.optString("name")))); }
    }


    synchronized JSONObject publishRecruitment(String guild, boolean english) throws Exception {
        var channels = (JSONArray)bot.rest("GET", "/guilds/" + guild + "/channels", null);
        var welcome = find(channels, "📌 BIENVENUE", 4, null, "Accueil");
        var room = find(channels, "🏁・recrutement", 0, welcome == null ? null : welcome.getString("id"), "recrutement");
        if (room == null && welcome != null)
            room = find(channels, "🏁・recrutement", 0, null, "recrutement");
        var ticket = find(channels, "🎫・ouvrir-un-ticket", 0, null, "ouvrir-un-ticket");
        if (room == null || ticket == null)
            throw new IllegalArgumentException("Il faut un salon #recrutement et un salon #ouvrir-un-ticket sur ce serveur.");
        var published = Discord.array();
        setup.publishRecruitmentMessage(guild, room.getString("id"), ticket.getString("id"), english, published);
        return published.getJSONObject(0);
    }

    synchronized JSONObject preview(String guild, JSONObject input) throws Exception { return deploy(guild, input, false); }
    synchronized JSONObject apply(String guild, JSONObject input) throws Exception { return deploy(guild, input, true); }

    private JSONObject deploy(String guild, JSONObject input, boolean apply) throws Exception {
        String key = input.getString("key");
        var template = all().optJSONObject(key);
        if (template == null) throw new IllegalArgumentException("Modèle introuvable.");
        validate(template);
        var config = template.optJSONObject("setup");
        String entryRole = config == null ? "" : config.optString("entryRole");
        String rulesName = config == null ? "" : config.optString("rulesChannel");
        String staffName = config == null ? "" : config.optString("staff");
        boolean mandatory = !entryRole.isEmpty();
        boolean team = teamPreset(key), standard = builtIn(key);
        boolean updating = input.optBoolean("updateExisting");
        boolean welcomeOnly = standard && mandatory;
        boolean restrictDefaultRole = welcomeOnly && !updating;
        String root = "/guilds/" + guild;
        var meta = (JSONObject)bot.rest("GET", root, null);
        var roleList = (JSONArray)bot.rest("GET", root + "/roles", null);
        var channelList = bySnowflake((JSONArray)bot.rest("GET", root + "/channels", null));
        String botId = ((JSONObject)bot.rest("GET", "/users/@me", null)).getString("id");
        boolean publish = standard || input.optBoolean("publish", false);
        long botRolePermissions = guildPermissions(root, botId, meta, roleList);
        long botPermissions = botRolePermissions | bits(byId(roleList, guild), "permissions");
        if ((botPermissions & (1L << 3)) != 0) botPermissions = -1;
        int systemFlags = meta.optInt("system_channel_flags");
        boolean disableJoin = standard && (systemFlags & SUPPRESS_JOIN_NOTIFICATIONS) == 0;
        long required = (1L << 4) | (1L << 28);
        if ((botPermissions & required) != required)
            throw new IllegalArgumentException("Le bot doit avoir Gérer les salons et Gérer les rôles pour déployer le modèle.");
        if (standard) {
            var missing = new ArrayList<String>();
            if ((botPermissions & CHAT) != CHAT) missing.add("voir les salons, envoyer des messages et lire l’historique");
            if ((botPermissions & 64) == 0) missing.add("ajouter des réactions");
            if ((botPermissions & CONNECT) == 0) missing.add("se connecter aux vocaux");
            if ((botPermissions & THREADS) != THREADS) missing.add("créer des fils publics et privés et y envoyer des messages");
            if ((botPermissions & (1L << 46)) == 0) missing.add("envoyer des messages vocaux");
            if ((botPermissions & (1L << 49)) == 0) missing.add("créer des sondages");
            if (!missing.isEmpty())
                throw new IllegalArgumentException("Permissions manquantes pour le modèle : " + String.join(" · ", missing) +
                    ". Ouvre « Inviter le bot sur Discord » pour lui accorder les droits à jour sur ce serveur, puis relance l’aperçu.");
        }
        if (publish && config == null) throw new IllegalArgumentException("Ce modèle ne contient aucun panneau à publier.");
        JSONObject moderation = null;
        String moderationId = updating ? "" : input.optString("moderation");
        if (!moderationId.isEmpty()) {
            Discord.id(moderationId);
            moderation = byId(channelList, moderationId);
            if (config == null || moderation == null || moderation.optInt("type") != 0)
                throw new IllegalArgumentException("Choisis un salon texte existant de ce serveur.");
            if (moderationId.equals(meta.optString("rules_channel_id")) || moderationId.equals(meta.optString("system_channel_id")))
                throw new IllegalArgumentException("Le salon de règlement ou d’accueil officiel ne peut pas devenir privé.");
        }
        var everyone = byId(roleList, guild);
        long oldEveryone = bits(everyone, "permissions"), newEveryone = oldEveryone;
        var permissions = updating ? new JSONObject() : aliases(template, "everyone");
        if ((restrictDefaultRole || permissions.length() != 0) && everyone == null)
            throw new IllegalArgumentException("Discord n’a pas renvoyé le rôle @everyone.");
        for (String permission : sortedKeys(permissions)) {
            long flag = EVERYONE.get(permission);
            if (((oldEveryone & flag) != 0) != permissions.getBoolean(permission) && (botPermissions & flag) == 0)
                throw new IllegalArgumentException("Le bot doit posséder la permission @everyone qu’il modifie : " + EVERYONE_LABELS.get(permission));
            newEveryone = permissions.getBoolean(permission) ? newEveryone | flag : newEveryone & ~flag;
        }
        if (restrictDefaultRole) {
            if ((oldEveryone & VIEW) != 0 && (botRolePermissions & VIEW) == 0)
                throw new IllegalArgumentException("Accorde Voir les salons au rôle du bot avant de fermer l’accès à @everyone.");
            newEveryone &= ~VIEW;
        }
        var steps = new ArrayList<Step>();
        var roles = new HashMap<String, String>();
        for (String name : names(template.getJSONArray("roles"), 25, false)) {
            String previous = !team ? "" : name.equals("Owner") ? "Capitaine" : name.equals(entryRole) ? "Membre MXB" : "";
            previous = aliases(template, "roleAliases").optString(name, previous);
            var current = find(roleList, name, -1, null, previous);
            if (!previous.isEmpty() && current != null && name.equals(current.optString("name")) &&
                find(roleList, previous, -1, null, "") != null)
                throw new IllegalArgumentException("Les rôles « " + name + " » et « " + previous + " » existent tous les deux. Vérifie leurs attributions avant de relancer le modèle.");
            if (current != null) {
                if (config != null && (entryRole.equals(name) || names(config.getJSONArray("selfRoles"), 10, false).contains(name)) &&
                    (bits(current, "permissions") & TemplateSetup.RESTRICTED) != 0)
                    throw new IllegalArgumentException("Le rôle « " + name + " » a des droits de gestion. Choisis un rôle public dans le modèle.");
                roles.put(name, current.getString("id"));
            }
            steps.add(new Step(name, "", "", -1, current, false));
        }
        if (standard) steps.get(0).reorder = !above(steps.get(0).current, steps.get(1).current);
        var formerPilots = team ? find(channelList, "🏁 ESPACE PILOTES", 4, null, "Équipe") : null;
        var used = new HashSet<String>();
        String welcomeCategoryId = "";
        var cats = template.getJSONArray("categories");
        for (int i = 0; i < cats.length(); i++) {
            var spec = cats.getJSONObject(i);
            String name = spec.getString("name"), role = spec.optString("privateRole");
            if (role.equalsIgnoreCase("@everyone")) role = "";
            String roleId = role.isEmpty() ? "" : roles.getOrDefault(role, "-");
            var category = find(channelList, name, 4, null, spec.optString("previousName"));
            if (category != null && !used.add(category.getString("id")))
                throw new IllegalArgumentException("Deux catégories désignent le même élément Discord.");
            boolean statistics = team && name.equals(TemplateSetup.TEAM_STATS);
            boolean equipment = team && name.equals(TemplateSetup.EQUIPMENT_CATEGORY);
            boolean hasRules = names(spec.getJSONArray("text"), 30, true).contains(rulesName);
            boolean welcome = welcomeOnly && hasRules;
            if (welcome && category != null) welcomeCategoryId = category.getString("id");
            boolean memberCategory = mandatory && !statistics && !equipment && role.isEmpty() && !hasRules;
            int synchronizedAccess = standard && !role.isEmpty() ? ROLE_PRIVATE :
                !spec.optBoolean("syncAccess") ? 0 : role.isEmpty() ? SYNC_PUBLIC : SYNC_PRIVATE;
            if (!updating && !welcome && !memberCategory && !equipment && !statistics && synchronizedAccess == 0) checkAccess(category, guild, roleId, botId);
            var categoryStep = new Step(name, "", role, 4, category, false);
            if (welcome) applyAccessPlan(categoryStep, ANNOUNCEMENT, guild, roles, entryRole, staffName, botId);
            else if (memberCategory || equipment || statistics)
                applyAccessPlan(categoryStep, equipment ? EQUIPMENT : statistics ? STATISTICS : MEMBERS, guild, roles, entryRole, staffName, botId);
            else if (synchronizedAccess != 0) applyAccessPlan(categoryStep, synchronizedAccess, guild, roles, entryRole, staffName, botId);
            if (statistics && !updating) categoryStep.reorder = !atTop(channelList, category);
            steps.add(categoryStep);
            for (int type : new int[]{0, 2}) {
                for (String channel : names(spec.getJSONArray(type == 0 ? "text" : "voice"), 30, type == 0)) {
                    boolean journal = config != null && name.equals(config.getString("moderationCategory")) &&
                        channel.equals(config.getString("moderationChannel")) && type == 0;
                    boolean selected = moderation != null && journal;
                    String alias = type == 0 ? channel.substring(channel.indexOf('・') + 1) : channel.replaceFirst("^[^\\p{L}\\p{N} ]+ ", "");
                    alias = aliases(spec, type == 0 ? "textAliases" : "voiceAliases").optString(channel, alias);
                    if (selected && category != null) {
                        var conflict = find(channelList, channel, 0, category.getString("id"), "");
                        if (conflict != null && !conflict.getString("id").equals(moderationId))
                            throw new IllegalArgumentException("Un autre salon porte déjà le nom « " + channel + " ». Renomme-le ou sélectionne-le.");
                    }
                    var current = selected ? moderation : category == null ? null :
                        find(channelList, channel, type, category.getString("id"), alias);
                    boolean counter = statistics && type == 2;
                    if (counter && category != null)
                        current = findCounter(channelList, category.getString("id"), channel);
                    boolean move = false;
                    if (formerPilots != null && (channel.equals(TemplateSetup.SPAM) || channel.equals(TemplateSetup.RESULTS)) && type == 0) {
                        var former = find(channelList, channel, type, formerPilots.getString("id"), alias);
                        if (former != null && current != null)
                            throw new IllegalArgumentException("Deux salons « " + channel + " » existent. Renomme celui à garder à part avant de relancer le modèle.");
                        if (former != null) {
                            current = former;
                            move = true;
                        }
                    }
                    if (current != null && !used.add(current.getString("id")))
                        throw new IllegalArgumentException("Le même salon serait utilisé deux fois. Choisis un autre salon de modération.");
                    int access = !mandatory || statistics || !role.isEmpty() ? 0 : channel.equals(rulesName) && type == 0 ? RULES : MEMBERS;
                    if (standard) {
                        if (equipment) access = EQUIPMENT;
                        else if (counter) access = STATISTICS;
                        else if (welcome && channel.equals(TemplateSetup.TEAM_NEW)) access = WELCOME;
                        else if (welcome && access != RULES) access = ANNOUNCEMENT;
                        else if (channel.equals(config.getString("ticketPanel"))) access = TICKET_PANEL;
                        else if (channel.equals(TemplateSetup.VOICE_LOBBY)) access = VOICE_LOBBY;
                    }
                    if (access == 0) {
                        access = synchronizedAccess;
                        if (!selected && !updating && access == 0) checkAccess(current, guild, roleId, botId);
                    }
                    var step = new Step(channel, name, role, type, current, selected);
                    step.move = move;
                    step.counter = counter;
                    if (access != 0) applyAccessPlan(step, access, guild, roles, entryRole, staffName, botId);
                    if (access == WELCOME && current != null && !TemplateSetup.WELCOME_TOPIC.equals(current.optString("topic")))
                        step.changeAccess = true;
                    steps.add(step);
                }
            }
        }
        if (!updating && mandatory && team) archiveLegacy(steps, channelList, used, guild, roles, staffName, botId);
        var rows = Discord.array();
        var fingerprint = Discord.array(guild, template, key, moderationId, publish, updating);
        var personalRows = new HashMap<String, JSONObject>();
        if (updating) {
            for (int i = 0; i < channelList.length(); i++) {
                var channel = channelList.getJSONObject(i);
                if (used.contains(channel.getString("id"))) continue;
                String parentId = channel.optString("parent_id");
                var parent = byId(channelList, parentId);
                var row = Discord.obj("name", channel.getString("name"), "kind", channel.optInt("type") == 4 ? "Catégorie personnelle" : "Salon personnel",
                    "action", "Conserver", "parent", parent == null ? "" : parent.getString("name"));
                rows.put(row);
                personalRows.put(channel.getString("id"), row);
                fingerprint.put(Discord.array(channel.getString("id"), parentId, channel.getString("name")));
            }
            for (Step step : steps)
                step.preserveExisting = (step.type == 4 || step.counter) && step.current != null;
        }
        if (restrictDefaultRole || permissions.length() != 0) {
            var changes = new ArrayList<String>();
            if (restrictDefaultRole) changes.add("Visibilité limitée à Bienvenue et aux statistiques avant validation du règlement");
            for (String permission : sortedKeys(permissions))
                changes.add(EVERYONE_LABELS.get(permission) + (permissions.getBoolean(permission) ? " : autorisé" : " : interdit"));
            rows.put(Discord.obj("name", "@everyone", "kind", "Rôle par défaut",
                "action", oldEveryone == newEveryone ? "Réutiliser" : "Modifier", "note", String.join(" · ", changes)));
            fingerprint.put(String.valueOf(oldEveryone)).put(String.valueOf(newEveryone));
        }
        for (Step step : steps) {
            long staffRights = (mandatory || standard) && step.type == -1 && step.name.equals(staffName) ?
                Long.parseLong(TemplateSetup.STAFF) & botPermissions : 0;
            boolean staffUpgrade = step.current != null && (bits(step.current, "permissions") & staffRights) != staffRights;
            var row = Discord.obj("name", step.name, "parent", step.parent, "access", step.accessMode == MEMBERS ? entryRole : step.role,
                "kind", step.type == -1 ? "Rôle" : step.type == 4 ? "Catégorie" : step.type == 2 ? "Vocal" : "Salon texte",
                "action", step.current == null ? "Créer" : step.changes() || restyle(step, template) || staffUpgrade ? "Modifier" : "Réutiliser");
            if (staffUpgrade) row.put("note", "Compléter les droits de modération du rôle staff.");
            else if (restyle(step, template)) row.put("note", "Appliquer la couleur du modèle au rôle existant.");
            if ((step.accessMode == SYNC_PUBLIC || step.accessMode == SYNC_PRIVATE) && step.changeAccess)
                row.put("note", "Remplacer les permissions propres à cet élément par les accès du modèle.");
            if (step.accessMode == ROLE_PRIVATE)
                row.put("note", "Visibilité réservée au rôle « " + step.role + " », à Owner et au bot.");
            if (step.selected) row.put("note", "Déplacer dans la modération et réserver l’accès au staff, à Owner et au bot.");
            if (step.accessMode == MEMBERS) row.put("note", "Accès après acceptation du règlement, avec accès staff.");
            if (step.accessMode == RULES || step.accessMode == ANNOUNCEMENT || step.accessMode == WELCOME)
                row.put("note", "Lecture seule et connexion vocale bloquée pour les membres.");
            if (step.accessMode == EQUIPMENT) row.put("note", "Accès réservé à Pilote et Recrue.");
            if (step.accessMode == TICKET_PANEL) row.put("note", "Ouverture par le panneau. Le salon est en lecture seule.");
            if (step.accessMode == VOICE_LOBBY) row.put("note", "Connexion au vocal autorisée, chat du salon d’entrée fermé.");
            if (step.accessMode == ARCHIVE && step.type != 4) row.put("note", "Déplacer l’ancien salon dans les archives privées en gardant son historique.");
            if (step.move) row.put("note", "Déplacer depuis Espace pilotes vers " + step.parent + " en gardant les messages.");
            if (step.reorder) row.put("note", step.type == 4 ? "Placer tout en haut du serveur." : "Placer Owner au-dessus de Staff MXB.");
            if (step.counter) row.put("note", "Compteur vocal mis à jour automatiquement, sans connexion vocale.");
            if (step.preserveExisting) row.put("name", step.counter ? step.name : step.current.getString("name")).put("access", "")
                .put("action", "Conserver").put("note", step.counter ? "Compteur existant conservé." : "Nom, position et permissions de la catégorie conservés.");
            if (step.current != null && !step.counter) row.put("before", step.current.getString("name"));
            rows.put(row);
            fingerprint.put(step.current == null ? row : Discord.array(row, step.current.getString("id"),
                step.current.optString("parent_id"), step.current.optString("permissions"),
                updating && step.type != -1 ? "" : step.current.optString("position"), step.current.optString("color"), step.current.optJSONObject("colors"),
                bySnowflake(step.current.optJSONArray("permission_overwrites"))));
        }
        var publicOverrides = new LinkedHashMap<String, JSONObject>();
        if (restrictDefaultRole) {
            var managedAccess = new HashSet<String>();
            for (Step step : steps)
                if (step.current != null && (step.accessMode != 0 || step.selected))
                    managedAccess.add(step.current.getString("id"));
            for (int i = 0; i < channelList.length(); i++) {
                var channel = channelList.getJSONObject(i);
                String id = channel.getString("id");
                if (managedAccess.contains(id) || id.equals(welcomeCategoryId) ||
                    (!welcomeCategoryId.isEmpty() && welcomeCategoryId.equals(channel.optString("parent_id")))) continue;
                var rule = byId(channel.optJSONArray("permission_overwrites"), guild);
                long allow = bits(rule, "allow"), deny = bits(rule, "deny");
                if ((allow & VIEW) == 0) continue;
                publicOverrides.put(id, Discord.obj("type", 0, "allow", String.valueOf(allow & ~VIEW), "deny", String.valueOf(deny | VIEW)));
                var row = Discord.obj("name", channel.getString("name"), "kind", "Accès", "action", "Modifier",
                    "note", "Retirer la visibilité publique hors de Bienvenue. Les accès des autres rôles sont conservés.");
                rows.put(row);
                fingerprint.put(Discord.array(id, rule, row));
            }
        }
        var welcomeLocks = new LinkedHashMap<String, JSONObject>();
        if (welcomeOnly && !welcomeCategoryId.isEmpty()) {
            for (int i = 0; i < channelList.length(); i++) {
                var channel = channelList.getJSONObject(i);
                String id = channel.getString("id");
                boolean personalChild = !used.contains(id) && welcomeCategoryId.equals(channel.optString("parent_id"));
                if (!personalChild) continue;
                var rules = channel.optJSONArray("permission_overwrites");
                var everyoneRule = byId(rules, guild);
                boolean changed = (bits(everyoneRule, "deny") & WELCOME_DENY) != WELCOME_DENY;
                var updated = Discord.array(overwrite(guild, 0, bits(everyoneRule, "allow") & ~WELCOME_DENY,
                    bits(everyoneRule, "deny") | WELCOME_DENY));
                for (int j = 0; rules != null && j < rules.length(); j++) {
                    var rule = rules.getJSONObject(j);
                    String target = rule.getString("id");
                    if (target.equals(guild)) continue;
                    long allow = bits(rule, "allow");
                    if (!target.equals(roles.get(staffName)) && !target.equals(botId) && (allow & WELCOME_DENY) != 0) {
                        changed = true;
                        updated.put(overwrite(target, rule.getInt("type"), allow & ~WELCOME_DENY, bits(rule, "deny")));
                    } else updated.put(rule);
                }
                if (!changed) continue;
                welcomeLocks.put(id, Discord.obj("permission_overwrites", updated));
                var row = personalRows.get(id);
                if (row == null) {
                    row = Discord.obj("name", channel.getString("name"), "kind", "Salon personnel de Bienvenue");
                    rows.put(row);
                }
                row.put("action", "Modifier").put("note", "Bloquer uniquement l’écriture et la connexion vocale.");
                fingerprint.put(Discord.array(id, bySnowflake(rules), row));
            }
        }
        var personalAccess = new LinkedHashMap<String, Step>();
        if (standard || updating) {
            var categoryPolicies = new HashMap<String, Step>();
            for (Step step : steps) {
                if (step.type != 4 || step.current == null || step.current.getString("id").equals(welcomeCategoryId)) continue;
                if (config != null && (step.name.equals(config.getString("ticketCategory")) ||
                    step.name.equals(config.getString("ticketArchive")))) continue;
                if (step.accessMode == ROLE_PRIVATE || step.accessMode == EQUIPMENT || (updating && step.accessMode != 0))
                    categoryPolicies.put(step.current.getString("id"), step);
            }
            for (int i = 0; i < channelList.length(); i++) {
                var channel = channelList.getJSONObject(i);
                String id = channel.getString("id");
                var parent = categoryPolicies.get(channel.optString("parent_id"));
                if (parent == null || used.contains(id)) continue;
                var step = new Step(channel.getString("name"), parent.name, parent.role, channel.optInt("type"), channel, false);
                applyAccessPlan(step, parent.accessMode, guild, roles, entryRole, staffName, botId);
                if (!step.changeAccess) continue;
                personalAccess.put(id, step);
                var row = personalRows.get(id);
                if (row == null) {
                    row = Discord.obj("name", step.name, "parent", step.parent, "kind", "Salon personnel");
                    rows.put(row);
                }
                row.put("action", "Modifier").put("note", "Appliquer les accès prévus pour cette catégorie. Le salon reste en place.");
                fingerprint.put(Discord.array(id, bySnowflake(channel.optJSONArray("permission_overwrites")), row));
            }
        }
        TemplateSetup.describe(config, rows, publish);
        if (standard) rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour",
            "name", TemplateSetup.CONFIG_PANEL, "note", "Bouton privé de configuration du bot."));
        if (team) rows.put(Discord.obj("kind", "Publication", "action", "Publier ou mettre à jour",
            "name", "Recrutement", "note", "Indiquer le salon où ouvrir un ticket de recrutement."));
        if (standard) TemplateSetup.describeOperations(rows, !team);
        if (standard) {
            rows.put(Discord.obj("kind", "Réglage", "action", "Configurer", "name", TemplateSetup.TEAM_NEW,
                "note", "Le bot publie un message à chaque arrivée. Le salon est en lecture seule."));
            if (disableJoin) rows.put(Discord.obj("kind", "Réglage", "action", "Désactiver", "name", "Messages d’arrivée de Discord"));
            fingerprint.put(systemFlags);
        }
        String signature = digest(canonicalJson(fingerprint).toString());
        if (!apply) {
            var result = Discord.obj("signature", signature, "guild", meta.getString("name"), "model", template.getString("name"), "changes", rows);
            if (publish || mandatory) {
                try {
                    setup.check(guild);
                    if (standard) setup.checkWelcome(guild);
                    if (disableJoin && (botPermissions & (1L << 5)) == 0)
                        throw new IllegalArgumentException("Le bot doit avoir Gérer le serveur pour désactiver les messages d’arrivée de Discord.");
                }
                catch (Exception error) {
                    result.put("publicationNotice", error instanceof IllegalArgumentException ? error.getMessage() :
                        "Les modules de publication sont momentanément indisponibles.");
                }
            }
            return result;
        }
        if (!signature.equals(input.optString("signature")))
            throw new IllegalArgumentException("Le serveur ou les choix ont changé. Ouvre un nouvel aperçu avant de valider.");
        if (!updating && (publish || mandatory)) setup.check(guild);

        var categories = new HashMap<String, JSONObject>();
        var channels = new HashMap<String, String>();
        var published = Discord.array();
        var deferred = new LinkedHashMap<String, JSONObject>();
        int created = 0, modified = 0;
        var issues = new ArrayList<String>();
        String welcomeStatus = "";
        String operation = "Préparer le déploiement";
        try {
            boolean recruitmentPublished = false;
            if (updating && team) {
                try {
                    published.put(publishRecruitment(guild, key.equals("team-en")));
                    recruitmentPublished = true;
                } catch (IllegalArgumentException | Discord.Error unavailable) {
                    // A missing model channel can be created by the update before publishing.
                }
            }
            if (updating && (publish || mandatory)) {
                operation = "Vérifier la disponibilité des modules MXRP";
                setup.check(guild);
            }
            for (Step step : steps) {
                var current = step.current;
                operation = (current == null ? "Créer" : "Mettre à jour") + " « " + step.name + " »";
                var body = Discord.obj("name", step.counter ? current != null && !step.name.equals(current.optString("name")) ? current.getString("name") : step.name + " · 0" : step.name);
                if (step.type == -1) {
                    if (current == null) {
                        var colors = template.optJSONObject("roleColors");
                        if (colors != null && colors.has(step.name))
                            body.put("colors", Discord.obj("primary_color", colors.getInt(step.name)));
                        boolean staff = config != null && step.name.equals(config.getString("staff"));
                        body.put("permissions", staff ? String.valueOf(Long.parseLong(TemplateSetup.STAFF) & botPermissions) : "0");
                        body.put("hoist", staff);
                        current = (JSONObject)bot.rest("POST", root + "/roles", body);
                        created++;
                    }
                    else {
                        var updates = new JSONObject();
                        if (!step.name.equals(current.optString("name"))) updates.put("name", step.name);
                        if (restyle(step, template)) {
                            int color = template.getJSONObject("roleColors").getInt(step.name);
                            updates.put("colors", Discord.obj("primary_color", color));
                        }
                        long old = bits(current, "permissions");
                        long extra = (mandatory || standard) && step.name.equals(staffName) ? Long.parseLong(TemplateSetup.STAFF) & botPermissions : 0;
                        if ((old & extra) != extra) updates.put("permissions", String.valueOf(old | extra));
                        if (updates.length() > 0) {
                            bot.rest("PATCH", root + "/roles/" + current.getString("id"), updates);
                            modified++;
                        }
                    }
                    roles.put(step.name, current.getString("id"));
                    continue;
                }
                if (standard && step.type == 4 && categories.isEmpty()) {
                    try {
                        if (placeOwner(root, roles, staffName)) modified++;
                    } catch (Discord.Error error) {
                        if (error.code != 403) throw error;
                        issues.add("Ordre des rôles : place le rôle du bot au-dessus de Owner et du staff dans Discord.");
                    } catch (IllegalArgumentException error) { issues.add(error.getMessage()); }
                }
                if (current == null) {
                    body.put("type", step.type);
                    if (step.type == 4 && !step.role.isEmpty()) body.put("permission_overwrites",
                        Discord.array(overwrite(guild, 0, 0, VIEW), overwrite(roles.get(step.role), 0, CHAT | CONNECT, 0),
                            overwrite(botId, 1, CHAT, 0)));
                    if (step.type != 4) {
                        var parent = categories.get(step.parent);
                        body.put("parent_id", parent.getString("id"));
                        if (parent.optJSONArray("permission_overwrites") != null)
                            body.put("permission_overwrites", parent.getJSONArray("permission_overwrites"));
                    }

                    if (step.accessMode == WELCOME) body.put("topic", TemplateSetup.WELCOME_TOPIC);
                    if (step.accessMode != 0) body.put("permission_overwrites",
                        accessRules(step, guild, roles, entryRole, staffName, botId));
                    try {
                        current = (JSONObject)bot.rest("POST", root + "/channels", body);
                        created++;
                    } catch (Discord.Error error) {
                        if (error.code != 403 || step.accessMode != WELCOME) throw error;
                        // Inherit the read-only welcome category first, then apply the channel's own permissions.
                        var parent = categories.get(step.parent);
                        var rules = parent.optJSONArray("permission_overwrites");
                        var everyoneRule = byId(rules, guild);
                        if ((bits(everyoneRule, "deny") & WELCOME_DENY) != WELCOME_DENY) throw error;
                        var desired = body.getJSONArray("permission_overwrites");
                        body.remove("permission_overwrites");
                        current = (JSONObject)bot.rest("POST", root + "/channels", body);
                        created++;
                        deferred.put(current.getString("id"), Discord.obj("name", step.name, "permission_overwrites", desired));
                    }
                } else if (step.changes()) {
                    if (step.selected) {
                        body.put("parent_id", categories.get(step.parent).getString("id"));
                        if (step.accessMode == 0)
                            body.put("permission_overwrites", moderationAccess(current, guild, roles.get(step.role), botId));
                    }
                    if (step.move) body.put("parent_id", categories.get(step.parent).getString("id"));
                    if (step.accessMode == WELCOME) body.put("topic", TemplateSetup.WELCOME_TOPIC);
                    if (step.accessMode != 0) {
                        if (step.changeAccess || step.selected) body.put("permission_overwrites",
                            accessRules(step, guild, roles, entryRole, staffName, botId));
                        if (step.accessMode == ARCHIVE && step.type != 4) body.put("parent_id", categories.get(step.parent).getString("id"));
                        if (step.type == 4 && step.accessMode == ANNOUNCEMENT) {
                            current = (JSONObject)bot.rest("PATCH", "/channels/" + current.getString("id"), body);
                            modified++;
                        } else deferred.put(current.getString("id"), body);
                    } else {
                        current = (JSONObject)bot.rest("PATCH", "/channels/" + current.getString("id"), body);
                        modified++;
                    }
                }
                if (step.type == 4) categories.put(step.name, current);
                else channels.put(step.parent + "/" + step.name, current.getString("id"));
            }
            if (team && !updating) {
                try {
                    if (pinStatistics(root, categories.get(TemplateSetup.TEAM_STATS))) modified++;
                } catch (Discord.Error error) {
                    if (error.code != 403) throw error;
                    issues.add("La catégorie Statistiques a été configurée. Discord a refusé son déplacement en haut de la liste.");
                }
            }
            if (team && !recruitmentPublished) {
                try { setup.publishRecruitment(guild, config, channels, published); }
                catch (Exception error) { issues.add("Message de recrutement : " + error.getMessage()); }
            }
            operation = "Publier le règlement obligatoire";
            setup.acceptRules(guild, key, config, roles, channels, published);
            for (var entry : deferred.entrySet()) {
                operation = "Modifier « " + entry.getValue().optString("name") + " »";
                bot.rest("PATCH", "/channels/" + entry.getKey(), entry.getValue());
                modified++;
            }
            for (var entry : personalAccess.entrySet()) {
                operation = "Mettre à jour les accès de « " + entry.getValue().name + " »";
                bot.rest("PATCH", "/channels/" + entry.getKey(), Discord.obj("permission_overwrites",
                    accessRules(entry.getValue(), guild, roles, entryRole, staffName, botId)));
                modified++;
            }
            operation = "Configurer les modules du modèle";
            try { setup.finish(guild, key, config, roles, channels, categories, publish, published); }
            catch (Exception error) { issues.add("Panneaux Discord : " + error.getMessage()); }
            if (standard) {
                try { setup.publishConfiguration(guild, config, channels, published); }
                catch (Exception error) { issues.add("Configuration du bot : " + error.getMessage()); }
                try {
                    boolean available = setup.configureWelcome(guild, config, channels);
                    welcomeStatus = available ? "Carte activée pour les prochaines arrivées dans #nouveaux." :
                        "Carte enregistrée. Active Server Members Intent dans le portail Discord et redémarre le moteur pour recevoir les arrivées.";
                    if (disableJoin) {
                        var currentGuild = (JSONObject)bot.rest("GET", root, null);
                        int flags = currentGuild.optInt("system_channel_flags");
                        if ((flags & SUPPRESS_JOIN_NOTIFICATIONS) == 0)
                            bot.rest("PATCH", root, Discord.obj("system_channel_flags", flags | SUPPRESS_JOIN_NOTIFICATIONS));
                    }
                } catch (Exception error) { issues.add("Accueil : " + error.getMessage()); }
                if (team) {
                    var statistics = new HashMap<>(channels);
                    if (updating) {
                        for (Step step : steps)
                            if (step.counter && step.current != null) statistics.remove(step.parent + "/" + step.name);
                    }
                    setup.configureStats(guild, roles, statistics, issues);
                }
            }
            if (standard) issues.addAll(setup.configureOperations(guild, config, channels));
            operation = "Bloquer l’écriture et les vocaux dans Bienvenue";
            for (var entry : welcomeLocks.entrySet()) {
                bot.rest("PATCH", "/channels/" + entry.getKey(), entry.getValue());
                modified++;
            }
            operation = "Retirer les accès publics hors de Bienvenue";
            for (var entry : publicOverrides.entrySet()) {
                bot.rest("PUT", "/channels/" + entry.getKey() + "/permissions/" + guild, entry.getValue());
                modified++;
            }
            if (oldEveryone != newEveryone) {
                operation = "Modifier le rôle @everyone";
                bot.rest("PATCH", root + "/roles/" + guild, Discord.obj("permissions", Long.toUnsignedString(newEveryone)));
                modified++;
            }
            if (!issues.isEmpty()) return Discord.obj("created", created, "modified", modified, "published", published,
                "error", String.join(" · ", issues), "welcomeStatus", welcomeStatus);
        } catch (Exception error) {
            return Discord.obj("created", created, "modified", modified, "published", published,
                "welcomeStatus", welcomeStatus, "error", operation + " : " + (error instanceof Discord.Error || error instanceof IllegalArgumentException ? error.getMessage() :
                    "Déploiement interrompu.") + (error instanceof Discord.Error && ((Discord.Error)error).code == 403 ?
                    " Vérifie les droits du bot dans le salon et la position de son rôle. Relance l’aperçu pour reprendre les éléments déjà créés." : ""));
        }
        return Discord.obj("created", created, "modified", modified, "published", published, "welcomeStatus", welcomeStatus);
    }
    private static JSONObject findCounter(JSONArray channels, String parent, String prefix) throws Exception {
        JSONObject found = null;
        for (int i = 0; i < channels.length(); i++) {
            var channel = channels.getJSONObject(i);
            String name = channel.optString("name");
            if (channel.optInt("type") != 2 || !parent.equals(channel.optString("parent_id"))) continue;
            if (!name.equals(prefix) && !(name.startsWith(prefix + " · ") &&
                name.substring(prefix.length() + 3).matches("[0-9\u202f]+"))) continue;
            if (found != null) throw new IllegalArgumentException("Deux compteurs portent le nom « " + prefix + " ».");
            found = channel;
        }
        return found;
    }

    private static List<JSONObject> orderedCategories(JSONArray channels) throws JSONException {
        var categories = new ArrayList<JSONObject>();
        for (int i = 0; i < channels.length(); i++) {
            var channel = channels.getJSONObject(i);
            if (channel.optInt("type") == 4) categories.add(channel);
        }
        categories.sort(Comparator.comparingInt((JSONObject channel) -> channel.optInt("position"))
            .thenComparing(channel -> channel.optString("id")));
        return categories;
    }

    private static boolean atTop(JSONArray channels, JSONObject category) throws JSONException {
        if (category == null) return false;
        var ordered = orderedCategories(channels);
        return !ordered.isEmpty() && ordered.get(0).optString("id").equals(category.optString("id"));
    }

    private boolean pinStatistics(String root, JSONObject category) throws Exception {
        String path = root + "/channels";
        var channels = (JSONArray)bot.rest("GET", path, null);
        if (atTop(channels, category)) return false;
        String statsId = category.getString("id");
        var positions = Discord.array(Discord.obj("id", statsId, "position", 0));
        int position = 1;
        for (var other : orderedCategories(channels)) {
            String id = other.getString("id");
            if (id.equals(statsId)) continue;
            if (other.optInt("position") >= position) break;
            positions.put(Discord.obj("id", id, "position", position++));
        }
        bot.rest("PATCH", path, positions);
        return true;
    }

    private static boolean above(JSONObject owner, JSONObject staff) throws JSONException {
        if (owner == null || staff == null) return false;
        int rank = Integer.compare(owner.optInt("position"), staff.optInt("position"));
        return rank > 0 || rank == 0 &&
            Long.compareUnsigned(Long.parseUnsignedLong(owner.getString("id")), Long.parseUnsignedLong(staff.getString("id"))) < 0;
    }

    private boolean placeOwner(String root, Map<String, String> roles, String staffRole) throws Exception {
        String path = root + "/roles", ownerId = roles.get("Owner"), staffId = roles.get(staffRole);
        var list = (JSONArray)bot.rest("GET", path, null);
        var owner = byId(list, ownerId);
        var staff = byId(list, staffId);
        if (above(owner, staff)) return false;
        int staffPosition = staff.getInt("position"), ownerPosition = owner.getInt("position");
        var positions = Discord.array(Discord.obj("id", ownerId, "position",
            ownerPosition == staffPosition ? staffPosition + 1 : staffPosition));
        if (ownerPosition < staffPosition) positions.put(Discord.obj("id", staffId, "position", ownerPosition));
        var ordered = (JSONArray)bot.rest("PATCH", path, positions);
        if (!above(byId(ordered, ownerId), byId(ordered, staffId)))
            throw new IllegalArgumentException("Discord n’a pas placé Owner au-dessus du staff. Vérifie la hiérarchie des rôles du bot.");
        return true;
    }

    private void applyAccessPlan(Step step, int mode, String guild, Map<String, String> roles,
                                 String entryRole, String staff, String botId) throws Exception {
        step.accessMode = mode;
        if (step.current == null) return;
        var current = step.current.optJSONArray("permission_overwrites");
        if ((mode == SYNC_PRIVATE || mode == ROLE_PRIVATE) && !roles.containsKey(step.role) ||
            mode == ROLE_PRIVATE && !roles.containsKey("Owner") ||
            mode == EQUIPMENT && (!roles.containsKey("Pilote") || !roles.containsKey("Recrue")) ||
            (mode == MEMBERS || mode == TICKET_PANEL || mode == VOICE_LOBBY) && !roles.containsKey(entryRole) ||
            (mode == MEMBERS || mode == ARCHIVE || mode == RULES || mode == ANNOUNCEMENT || mode == VOICE_LOBBY || mode == TICKET_PANEL) && !roles.containsKey(staff)) {
            step.changeAccess = true;
            return;
        }
        var expected = accessRules(step, guild, roles, entryRole, staff, botId);
        if (current == null || current.length() != expected.length()) {
            step.changeAccess = true;
            return;
        }
        for (int i = 0; i < expected.length(); i++) {
            var rule = expected.getJSONObject(i);
            var prior = byId(current, rule.getString("id"));
            if (prior == null || bits(prior, "allow") != bits(rule, "allow") || bits(prior, "deny") != bits(rule, "deny")) {
                step.changeAccess = true;
                return;
            }
        }
    }

    private JSONArray accessRules(Step step, String guild, Map<String, String> roles,
                                   String entryRole, String staffRole, String botId) throws JSONException {
        int mode = step.accessMode;
        String member = roles.get(entryRole), staff = roles.get(staffRole);
        long read = CHAT & ~SEND;
        var botWrite = overwrite(botId, 1, CHAT, 0);
        switch (mode) {
            case SYNC_PUBLIC:
                return Discord.array();
            case ROLE_PRIVATE:
                var restricted = Discord.array(overwrite(guild, 0, 0, VIEW), overwrite(roles.get(step.role), 0, CHAT | CONNECT, 0),
                    overwrite(botId, 1, CHAT, 0));
                if (!step.role.equals("Owner")) restricted.put(overwrite(roles.get("Owner"), 0, CHAT | CONNECT, 0));
                return restricted;
            case SYNC_PRIVATE:
                return Discord.array(overwrite(guild, 0, 0, VIEW), overwrite(roles.get(step.role), 0, CHAT | CONNECT, 0),
                    overwrite(botId, 1, CHAT, 0));
            case WELCOME:
                return Discord.array(overwrite(guild, 0, read, WELCOME_DENY), botWrite);
            case RULES:
            case ANNOUNCEMENT:
                return Discord.array(overwrite(guild, 0, read, WELCOME_DENY),
                    overwrite(staff, 0, CHAT, THREADS | CONNECT),
                    step.type == 4 ? overwrite(botId, 1, CHAT | WELCOME_DENY, 0) : botWrite);
            case STATISTICS:
                return Discord.array(overwrite(guild, 0, read, WRITING | CONNECT),
                    overwrite(botId, 1, CHAT | WRITING | CONNECT, 0));
            case EQUIPMENT:
                return Discord.array(overwrite(guild, 0, 0, VIEW), botWrite,
                    overwrite(roles.get("Pilote"), 0, CHAT, 0), overwrite(roles.get("Recrue"), 0, CHAT, 0));
            case TICKET_PANEL:
                return Discord.array(overwrite(guild, 0, 0, VIEW | WRITING), botWrite,
                    overwrite(member, 0, read, 0), overwrite(staff, 0, read, 0));
            case VOICE_LOBBY:
                return Discord.array(overwrite(guild, 0, 0, VIEW | WRITING),
                    overwrite(botId, 1, CHAT | CONNECT, 0), overwrite(member, 0, read | CONNECT, 0),
                    overwrite(staff, 0, read | CONNECT, 0));
            default:
                var result = Discord.array(overwrite(guild, 0, 0, VIEW),
                    overwrite(staff, 0, CHAT | (mode == MEMBERS ? CONNECT : 0), 0),
                    overwrite(botId, 1, CHAT | (mode == MEMBERS ? CONNECT : 0), 0));
                if (mode == MEMBERS) result.put(overwrite(member, 0, CHAT | CONNECT, 0));
                return result;
        }
    }

    private void archiveLegacy(List<Step> steps, JSONArray channels, Set<String> used, String guild,
                               Map<String, String> roles, String staff, String botId) throws Exception {
        String archive = "📦 ARCHIVES TEAM";
        var toMove = new LinkedHashMap<String, JSONObject>();
        for (Step step : steps) {
            if (step.type != 4 || step.current == null) continue;
            String parent = step.current.getString("id");
            if (step.name.equals("📌 BIENVENUE"))
                toMove.put("🎭・ancien-choix-des-roles", find(channels, "🎭・choisir-ses-roles", 0, parent, "choisir-ses-roles"));
            if (step.name.equals("🏍 PADDOCK"))
                toMove.put("🔧・anciens-setups", find(channels, "🔧・setups", 0, parent, "setups"));
        }
        toMove.values().removeIf(Objects::isNull);
        if (toMove.isEmpty()) return;
        var existing = find(channels, archive, 4, null, "");
        if (existing != null && used.contains(existing.getString("id")))
            throw new IllegalArgumentException("La catégorie ARCHIVES TEAM est déjà utilisée par ce modèle.");
        var category = new Step(archive, "", staff, 4, existing, false);
        applyAccessPlan(category, ARCHIVE, guild, roles, "", staff, botId);
        steps.add(category);
        for (var entry : toMove.entrySet()) {
            if (!used.add(entry.getValue().getString("id")))
                throw new IllegalArgumentException("Le salon à archiver est déjà sélectionné dans le modèle.");
            if (existing != null && find(channels, entry.getKey(), 0, existing.getString("id"), "") != null)
                throw new IllegalArgumentException("Un salon porte déjà le nom « " + entry.getKey() + " » dans les archives.");
            var channel = new Step(entry.getKey(), archive, staff, 0, entry.getValue(), false);
            applyAccessPlan(channel, ARCHIVE, guild, roles, "", staff, botId);
            steps.add(channel);
        }
    }

    private long guildPermissions(String root, String botId, JSONObject meta, JSONArray roles) throws Exception {
        if (botId.equals(meta.optString("owner_id"))) return -1;
        var member = (JSONObject)bot.rest("GET", root + "/members/" + botId, null);
        var assigned = member.getJSONArray("roles");
        long permissions = 0;
        for (int i = 0; i < assigned.length(); i++)
            permissions |= bits(byId(roles, assigned.getString(i)), "permissions");
        return (permissions & (1L << 3)) != 0 ? -1 : permissions;
    }
    private boolean restyle(Step step, JSONObject template) {
        if (step.type != -1 || step.current == null) return false;
        var colors = template.optJSONObject("roleColors");
        var current = step.current.optJSONObject("colors");
        return colors != null && colors.optInt(step.name, 0) > 0 &&
            (current == null ? step.current.optInt("color") : current.optInt("primary_color")) == 0;
    }
    private static JSONArray bySnowflake(JSONArray values) throws JSONException {
        var ordered = new ArrayList<JSONObject>();
        for (int i = 0; values != null && i < values.length(); i++) ordered.add(values.getJSONObject(i));
        ordered.sort(Comparator.comparing(item -> item.optString("id")));
        var result = new JSONArray();
        for (var item : ordered) result.put(item);
        return result;
    }

    private static Object canonicalJson(Object value) throws JSONException {
        if (value instanceof JSONObject) {
            var object = (JSONObject)value;
            var ordered = new JSONObject();
            for (String key : sortedKeys(object)) ordered.put(key, canonicalJson(object.opt(key)));
            return ordered;
        }
        if (value instanceof JSONArray) {
            var array = (JSONArray)value;
            var ordered = new JSONArray();
            for (int i = 0; i < array.length(); i++) ordered.put(canonicalJson(array.opt(i)));
            return ordered;
        }
        return value == null ? JSONObject.NULL : value;
    }

    static String digest(String value) throws Exception {
        return android.util.Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)),
            android.util.Base64.URL_SAFE | android.util.Base64.NO_PADDING | android.util.Base64.NO_WRAP);
    }
    private JSONObject overwrite(String id, int type, long allow, long deny) throws JSONException {
        return Discord.obj("id", id, "type", type, "allow", String.valueOf(allow), "deny", String.valueOf(deny));
    }
    private JSONArray moderationAccess(JSONObject current, String guild, String staff, String botId) throws JSONException {
        var existing = current.optJSONArray("permission_overwrites");
        var result = Discord.array();
        for (int i = 0; existing != null && i < existing.length(); i++) {
            var rule = existing.getJSONObject(i);
            String id = rule.getString("id");
            if (!id.equals(guild) && !id.equals(staff) && !id.equals(botId)) result.put(rule);
        }
        for (String id : new String[]{guild, staff, botId}) {
            var rule = byId(existing, id);
            long allow = bits(rule, "allow"), deny = bits(rule, "deny");
            result.put(id.equals(guild) ? overwrite(id, 0, allow & ~VIEW, deny | VIEW) :
                overwrite(id, id.equals(botId) ? 1 : 0, allow | CHAT, deny & ~CHAT));
        }
        return result;
    }
}
