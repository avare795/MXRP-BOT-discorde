package fr.mxrp.host;

import android.content.SharedPreferences;
import okhttp3.*;
import org.json.*;
import java.io.IOException;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

final class Discord {
    private static final String API = "https://discord.com/api/v10";
    private static final String GATEWAY = "wss://gateway.discord.gg/?v=10&encoding=json";
    private static final OkHttpClient TOKEN_VERIFIER = new OkHttpClient.Builder().callTimeout(18, TimeUnit.SECONDS).build();
    private static final MediaType JSON = MediaType.parse("application/json");
    private static final String POLICY = "MXRP • Mentions";
    private static final String WORDS = "MXRP • Mots et invitations";
    private static final long VIEW = 1024, CHAT = VIEW | 2048 | 65536;
    final String token;
    final SharedPreferences prefs;
    CommandAccess commandAccess;
    private final OkHttpClient rest = new OkHttpClient.Builder().callTimeout(18, TimeUnit.SECONDS).build();
    private final OkHttpClient ws = new OkHttpClient.Builder().readTimeout(0, TimeUnit.SECONDS).build();
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor();
    private final ExecutorService actions = Executors.newFixedThreadPool(3);
    private final Object tickets = new Object();
    private volatile WebSocket socket;
    private volatile boolean closed;
    private volatile String botId = "", application = "";
    private String session = "", resumeUrl = "";
    private volatile Integer sequence;
    private int attempts;
    private ScheduledFuture<?> heartbeat;
    private final AtomicBoolean ack = new AtomicBoolean(true);

    private final boolean primary;
    private volatile String connection = "Discord déconnecté";

    Discord(SharedPreferences prefs, String token) { this(prefs, token, true); }
    Discord(SharedPreferences prefs, String token, boolean primary) {
        this.prefs = prefs;
        this.token = token;
        this.primary = primary;
    }

    String connection() { return connection; }

    private void updateConnection(String value) {
        connection = value;
        if (primary) HostService.botState = value;
    }

    static JSONObject obj(Object... values) throws JSONException {
        var result = new JSONObject();
        for (int i = 0; i < values.length; i += 2) result.put((String)values[i], values[i + 1]);
        return result;
    }
    static String id(String value) {
        if (!value.matches("[0-9]{16,22}")) throw new IllegalArgumentException("Identifiant Discord invalide");
        return value;
    }
    static JSONArray array(Object... values) {
        var result = new JSONArray();
        for (Object value : values) result.put(value);
        return result;
    }
    static final class Error extends IOException {
        final int code;
        Error(int code, String message) { super(message); this.code = code; }
    }
    private Object call(String method, String path, Object data, boolean auth, String reason) throws Exception {
        if (closed) throw new IOException("Hébergement arrêté");
        if (auth && token.isEmpty()) throw new IllegalArgumentException("Enregistre le jeton du bot dans l’application Android.");
        for (int attempt = 0; attempt < 2; attempt++) {
            var builder = new Request.Builder().url(API + path).header("User-Agent", "DiscordBot (https://discord.com, MXRP-Host/0.2)");
            if (auth) builder.header("Authorization", "Bot " + token);
            if (!reason.isEmpty()) builder.header("X-Audit-Log-Reason", java.net.URLEncoder.encode(reason, "UTF-8").replace("+", "%20"));
            builder.method(method, data == null && !method.equals("PUT") ? null : RequestBody.create(JSON, data == null ? "" : data.toString()));
            try (var response = rest.newCall(builder.build()).execute()) {
                String body = response.body() == null ? "" : response.body().string();
                if (response.isSuccessful()) return body.isEmpty() ? JSONObject.NULL : new JSONTokener(body).nextValue();
                JSONObject error;
                try { error = new JSONObject(body); } catch (JSONException e) { error = new JSONObject(); }
                double retry = error.optDouble("retry_after", 0);
                if (response.code() == 429 && attempt == 0 && retry > 0 && retry <= 8 && auth) {
                    Thread.sleep((long)Math.ceil(retry * 1000));
                    continue;
                }
                throw new Error(response.code(), "Discord " + response.code() + " • " + error.optString("message", response.message()) +
                    (error.has("errors") ? " " + error.optJSONObject("errors") : ""));
            }
        }
        throw new IOException("Réessaie dans quelques secondes.");
    }
    Object rest(String method, String path, Object data) throws Exception { return call(method, path, data, true, ""); }
    JSONObject attachment(String path, RequestBody form) throws Exception {
        if (token.isEmpty()) throw new IllegalArgumentException("Enregistre le jeton du bot.");
        var request = new Request.Builder().url(API + path).post(form)
            .header("Authorization", "Bot " + token)
            .header("User-Agent", "DiscordBot (https://discord.com, MXRP-Host/0.5)").build();
        try (var response = rest.newCall(request).execute()) {
            if (!response.isSuccessful()) throw new Error(response.code(), "Discord a refusé la publication du fichier (" + response.code() + ").");
            return new JSONObject(response.body().string());
        }
    }
    static JSONObject verifyToken(String secret) throws IOException, JSONException {
        var request = new Request.Builder().url(API + "/users/@me")
            .header("Authorization", "Bot " + secret)
            .header("User-Agent", "DiscordBot (https://discord.com, MXRP-Host/0.7)").build();
        try (var response = TOKEN_VERIFIER.newCall(request).execute()) {
            switch (response.code()) {
                case 401: throw new Error(401, "Discord a refusé le jeton. Copie le jeton actuel de l’onglet Bot.");
                case 403: throw new Error(403, "Discord refuse la vérification depuis ce réseau (403).");
                case 429: throw new Error(429, "Discord limite temporairement les vérifications. Réessaie dans un instant.");
                default:
                    if (!response.isSuccessful()) throw new Error(response.code(), "Vérification indisponible chez Discord (" + response.code() + ").");
            }
            var user = new JSONObject(response.body().string());
            if (!user.optBoolean("bot")) throw new Error(400, "Utilise un jeton de bot Discord.");
            return obj("id", id(user.getString("id")), "username", user.getString("username"), "avatar", user.optString("avatar", ""));
        } catch (Error error) { throw error; }
        catch (java.net.UnknownHostException error) {
            throw new Error(503, "L’application ne trouve pas discord.com. Vérifie la connexion Internet ou le DNS.");
        } catch (IOException error) {
            throw new Error(503, "L’application ne peut pas se connecter à Discord. Vérifie la connexion Internet.");
        }
    }
    void start() {
        updateConnection(token.isEmpty() ? "Discord • jeton à configurer" : "Discord • connexion en cours");
        if (!token.isEmpty()) {
            clock.execute(this::connect);
            clock.scheduleWithFixedDelay(() -> actions.submit(this::refreshIdentity), 0, 5, TimeUnit.MINUTES);
        }
    }
    private void refreshIdentity() {
        try { rememberBot(verifyToken(token)); }
        catch (IOException | JSONException ignored) {
            // Keep the last known identity until Discord is reachable again.
        }
    }

    private void rememberBot(JSONObject user) throws JSONException {
        if (closed || !token.equals(prefs.getString("token", ""))) return;
        prefs.edit().putString("verifiedBotId", id(user.getString("id")))
            .putString("verifiedBotName", user.getString("username"))
            .putString("verifiedBotAvatar", imageUrl("avatars", user.getString("id"), user.optString("avatar", ""))).apply();
    }
    static String imageUrl(String kind, String id, String hash) {
        if (!id.matches("[0-9]{16,22}") || !hash.matches("(?:a_)?[a-fA-F0-9]{32}")) return "";
        return "https://cdn.discordapp.com/" + kind + "/" + id + "/" + hash + ".png?size=64";
    }
    static String invitation(String botId) {
        if (!botId.matches("[0-9]{16,22}")) return "";
        long permissions = 0;
        for (int bit : new int[]{1, 2, 4, 5, 6, 7, 10, 11, 13, 14, 15, 16, 17, 18, 20, 22, 23, 24, 28, 34, 35, 36, 38, 40, 46, 49, 51})
            permissions |= 1L << bit;
        return "https://discord.com/oauth2/authorize?client_id=" + botId + "&scope=bot%20applications.commands&integration_type=0&permissions=" + permissions;
    }
    void shutdown() {
        closed = true;
        if (socket != null) socket.cancel();
        clock.shutdownNow();
        actions.shutdownNow();
        rest.dispatcher().cancelAll();
        ws.dispatcher().cancelAll();
        rest.connectionPool().evictAll();
        ws.connectionPool().evictAll();
    }
    private void connect() {
        if (closed) return;
        String endpoint = session.isEmpty() ? GATEWAY : resumeUrl + "/?v=10&encoding=json";
        socket = ws.newWebSocket(new Request.Builder().url(endpoint).build(), new WebSocketListener() {
            @Override public void onMessage(WebSocket active, String text) { enqueue(() -> receive(active, text)); }
            @Override public void onClosing(WebSocket active, int code, String reason) { active.close(code, null); }
            @Override public void onClosed(WebSocket active, int code, String reason) { enqueue(() -> reconnect(active, code)); }
            @Override public void onFailure(WebSocket active, Throwable t, Response response) { enqueue(() -> reconnect(active, 0)); }
        });
    }
    private void enqueue(Runnable task) {
        try { clock.execute(task); } catch (RejectedExecutionException ignored) {}
    }
    private void send(WebSocket active, int op, Object data) throws JSONException {
        active.send(obj("op", op, "d", data).toString());
    }
    private void reconnect(WebSocket active, int code) {
        if (closed || active != socket) return;
        socket = null;
        active.cancel();
        if (heartbeat != null) heartbeat.cancel(false);
        if (code == 4004 || code >= 4010 && code <= 4014) {
            updateConnection("Discord • connexion refusée (" + code + "). Vérifie le jeton et relance l’hébergement.");
            return;
        }
        if (code == 4007 || code == 4009) clearSession();
        updateConnection("Discord • reconnexion");
        clock.schedule(this::connect, Math.min(60, 2L << Math.min(attempts++, 5)), TimeUnit.SECONDS);
    }
    private void clearSession() { session = ""; resumeUrl = ""; sequence = null; }
    private void receive(WebSocket active, String text) {
        if (closed || active != socket) return;
        try {
            var packet = new JSONObject(text);
            if (!packet.isNull("s")) sequence = packet.getInt("s");
            switch (packet.getInt("op")) {
                case 10:
                    long interval = packet.getJSONObject("d").getLong("heartbeat_interval");
                    ack.set(true);
                    heartbeat = clock.scheduleAtFixedRate(() -> {
                        if (socket != active) return;
                        if (!ack.getAndSet(false)) { reconnect(active, 0); return; }
                        try { send(active, 1, sequence == null ? JSONObject.NULL : sequence); }
                        catch (JSONException e) { reconnect(active, 0); }
                    }, ThreadLocalRandom.current().nextLong(interval), interval, TimeUnit.MILLISECONDS);
                    if (session.isEmpty())
                        send(active, 2, obj("token", token, "intents", 1,
                            "properties", obj("os", "android", "browser", "MXRP Host", "device", "MXRP Host")));
                    else send(active, 6, obj("token", token, "session_id", session, "seq", sequence));
                    break;
                case 11: ack.set(true); break;
                case 1: send(active, 1, sequence == null ? JSONObject.NULL : sequence); break;
                case 7: reconnect(active, 0); break;
                case 9:
                    if (!packet.optBoolean("d")) clearSession();
                    reconnect(active, 0);
                    break;
                case 0:
                    var data = packet.getJSONObject("d");
                    switch (packet.getString("t")) {
                        case "READY":
                            var user = data.getJSONObject("user");
                            botId = user.getString("id");
                            rememberBot(user);
                            application = data.getJSONObject("application").getString("id");
                            session = data.getString("session_id");
                            resumeUrl = data.getString("resume_gateway_url");
                            updateConnection("Discord • connecté");
                            attempts = 0;
                            break;
                        case "USER_UPDATE":
                            if (botId.equals(data.optString("id")) && data.has("username") && data.has("avatar"))
                                rememberBot(data);
                            break;
                        case "RESUMED": attempts = 0; updateConnection("Discord • connecté"); break;
                        case "INTERACTION_CREATE":
                            if (data.optInt("type") == 2 && data.has("guild_id") &&
                                data.getJSONObject("data").optString("name").startsWith("mxrp-"))
                                actions.submit(() -> interaction(data));
                            else if ((data.optInt("type") == 3 || data.optInt("type") == 5) && data.has("guild_id") &&
                                data.getJSONObject("data").optString("custom_id").startsWith(ModerationPanel.PREFIX))
                                actions.submit(() -> staffInteraction(data));
                            break;
                        default: break;
                    }
                    break;
                default: break;
            }
        } catch (Exception e) { reconnect(active, 0); }
    }

    JSONObject guilds() throws Exception {
        var result = array();
        String after = "";
        while (true) {
            JSONArray page = (JSONArray)rest("GET", "/users/@me/guilds?limit=200" + after, null);
            for (int i = 0; i < page.length(); i++) {
                var guild = page.getJSONObject(i);
                result.put(obj("id", guild.getString("id"), "name", guild.getString("name"),
                    "icon", imageUrl("icons", guild.getString("id"), guild.optString("icon", ""))));
            }
            if (page.length() < 200) break;
            after = "&after=" + page.getJSONObject(page.length() - 1).getString("id");
        }
        var user = (JSONObject)rest("GET", "/users/@me", null);
        return obj("guilds", result, "client", user.getString("id"), "bot", user.getString("username"));
    }
    JSONArray searchMembers(String guild, String raw) throws Exception {
        String query = raw.trim();
        if (query.startsWith("@")) query = query.substring(1).trim();
        if (query.length() < 2 || query.length() > 64)
            throw new IllegalArgumentException("Saisis entre 2 et 64 caractères du pseudo.");
        String encoded = java.net.URLEncoder.encode(query, java.nio.charset.StandardCharsets.UTF_8.name());
        var members = (JSONArray)rest("GET", "/guilds/" + guild + "/members/search?limit=10&query=" + encoded, null);
        var results = array();
        for (int i = 0; i < members.length(); i++) {
            var member = members.getJSONObject(i);
            var user = member.getJSONObject("user");
            String username = user.getString("username");
            String display = member.isNull("nick") ? "" : member.optString("nick");
            if (display.isEmpty() && !user.isNull("global_name")) display = user.optString("global_name");
            results.put(obj("id", user.getString("id"), "username", username, "display", display.isEmpty() ? username : display));
        }
        return results;
    }

    JSONObject details(String guild) throws Exception {
        var details = obj("channels", rest("GET", "/guilds/" + guild + "/channels", null),
            "roles", rest("GET", "/guilds/" + guild + "/roles", null),
            "journal", new JSONArray(prefs.getString("journal:" + guild, "[]")),
            "staff", prefs.getString("staff:" + guild, ""),
            "tickets", prefs.getString("tickets:" + guild, ""),
            "alerts", prefs.getString("alerts:" + guild, ""));
        try { details.put("rules", rest("GET", "/guilds/" + guild + "/auto-moderation/rules", null)); }
        catch (Error error) { details.put("automodError", error.getMessage()); }
        return details;
    }
    void syncCommandStaff(String guild, String staff) throws Exception { commandAccess.setStaff(guild, staff); }

    private boolean commandAllowed(String guild, String actor, JSONObject member) throws Exception {
        String root = "/guilds/" + guild;
        String owner = ((JSONObject)rest("GET", root, null)).getString("owner_id");
        if (actor.equals(owner)) return true;
        var roles = (JSONArray)rest("GET", root + "/roles", null);
        return CommandAccess.allows(guild, prefs.getString("staff:" + guild, ""), member.getJSONArray("roles"), roles);
    }
    private JSONObject option(int type, String key, String description, boolean required) throws JSONException {
        return obj("type", type, "name", key, "description", description, "required", required);
    }
    private void command(String guild, String app, String name, String description, JSONArray options) throws Exception {
        var data = obj("name", name, "description", description, "options", options);
        data.put("default_member_permissions", JSONObject.NULL);
        rest("POST", "/applications/" + app + "/guilds/" + guild + "/commands", data);
    }
    void installCommands(String guild) throws Exception {
        String app = application;
        if (app.isEmpty()) app = ((JSONObject)rest("GET", "/oauth2/applications/@me", null)).getString("id");
        var user = option(6, "membre", "Membre visé", true);
        var reason = option(3, "motif", "Motif inscrit dans le journal", false).put("max_length", 250);
        command(guild, app, "mxrp-avertir", "Inscrire un avertissement au journal MXRP", array(user, reason));
        command(guild, app, "mxrp-timeout", "Mettre temporairement un membre en sourdine", array(user,
            option(4, "minutes", "Durée du timeout", true).put("min_value", 1).put("max_value", 40320), reason));
        command(guild, app, "mxrp-expulser", "Expulser un membre du serveur", array(user, reason));
        command(guild, app, "mxrp-bannir", "Bannir un membre du serveur", array(user, reason));
        command(guild, app, "mxrp-nettoyer", "Supprimer des messages récents dans le salon",
            array(option(4, "nombre", "Nombre de messages", true).put("min_value", 1).put("max_value", 100)));
        command(guild, app, "mxrp-ticket", "Ouvrir un ticket privé auprès du staff",
            array(option(3, "sujet", "Sujet du ticket", true).put("max_length", 200)));
        command(guild, app, "mxrp-fermer", "Fermer le ticket et conserver sa discussion", array());
    }
    private static boolean allows(long value, long permission) { return (value & (permission | 8)) != 0; }
    private void interaction(JSONObject data) {
        String interactionToken = data.optString("token");
        String interactionId = data.optString("id");
        String app = data.optString("application_id");
        try {
            call("POST", "/interactions/" + id(interactionId) + "/" + interactionToken + "/callback",
                obj("type", 5, "data", obj("flags", 64)), false, "");
        } catch (Exception e) { return; }
        String reply;
        try {
            String guild = id(data.getString("guild_id"));
            String channel = id(data.getString("channel_id"));
            var member = data.getJSONObject("member");
            String actor = member.getJSONObject("user").getString("id");
            long permissions = Long.parseUnsignedLong(member.getString("permissions"));
            var command = data.getJSONObject("data");
            var arguments = new JSONObject();
            var options = command.optJSONArray("options");
            for (int i = 0; options != null && i < options.length(); i++) {
                var entry = options.getJSONObject(i);
                arguments.put(entry.getString("name"), entry.get("value"));
            }
            String name = command.getString("name");
            if (!commandAllowed(guild, actor, member))
                throw new IllegalArgumentException("Cette commande est réservée à Owner et au staff.");
            switch (name) {
                case "mxrp-ticket":
                    reply = "Ticket ouvert • <#" + openTicket(guild, actor, arguments.getString("sujet")) + ">";
                    break;
                case "mxrp-fermer":
                    closeTicket(guild, channel, actor);
                    reply = "Ticket fermé.";
                    break;
                case "mxrp-nettoyer":
                    if (!allows(permissions, VIEW))
                        throw new IllegalArgumentException("Tu n’as pas accès à cette commande dans ce salon.");
                    reply = purge(guild, channel, arguments.getInt("nombre"), actor) + " message(s) supprimé(s).";
                    break;
                default:
                    String action = name.substring("mxrp-".length());
                    String target = id(arguments.getString("membre"));
                    checkHierarchy(guild, actor, target);
                    moderate(guild, action, target, arguments.optInt("minutes", 10), arguments.optString("motif"), actor);
                    reply = "Action enregistrée.";
            }
        } catch (IllegalArgumentException | Error e) { reply = e.getMessage(); }
        catch (Exception e) { reply = "Action interrompue. Vérifie la connexion et les permissions du bot."; }
        try {
            call("PATCH", "/webhooks/" + id(app) + "/" + interactionToken + "/messages/@original",
                obj("content", reply, "allowed_mentions", obj("parse", array())), false, "");
        } catch (Exception ignored) {}
    }
    private void staffInteraction(JSONObject request) {
        String token = request.optString("token");
        String callback = "/interactions/" + request.optString("id") + "/" + token + "/callback";
        String reply;
        boolean deferred = false;
        try {
            String guild = id(request.getString("guild_id"));
            String channel = id(request.getString("channel_id"));
            var data = request.getJSONObject("data");
            var action = ModerationPanel.Action.from(data.getString("custom_id"));
            var member = request.getJSONObject("member");
            String actor = id(member.getJSONObject("user").getString("id"));
            if (!channel.equals(prefs.getString("staff-panel-channel:" + guild, "")))
                throw new IllegalArgumentException("Ce panneau a été remplacé. Ouvre le panneau actif de modération.");
            if (!commandAllowed(guild, actor, member))
                throw new IllegalArgumentException("Cette commande est réservée aux membres autorisés.");
            if (request.getInt("type") == 3) {
                call("POST", callback, obj("type", 9, "data", ModerationPanel.modal(action)), false, "");
                return;
            }
            call("POST", callback, obj("type", 5, "data", obj("flags", 64)), false, "");
            deferred = true;
            var fields = ModerationPanel.fields(data);
            if (action.confirmation() && !"OUI".equalsIgnoreCase(fields.optString("confirmation")))
                throw new IllegalArgumentException("Action annulée. Saisis OUI pour confirmer.");
            if (action == ModerationPanel.Action.CLEAN) {
                String target = id(fields.getString("salon"));
                var resolved = data.optJSONObject("resolved");
                var channels = resolved == null ? null : resolved.optJSONObject("channels");
                var selected = channels == null ? null : channels.optJSONObject(target);
                long targetPermissions = selected == null ? 0 : Long.parseUnsignedLong(selected.optString("permissions", "0"));
                if (!allows(targetPermissions, VIEW))
                    throw new IllegalArgumentException("Tu dois pouvoir voir ce salon.");
                int removed = purge(guild, target, ModerationPanel.number(fields, "nombre"), actor);
                reply = removed + " message(s) supprimé(s).";
            } else {
                String target = id(fields.getString("membre"));
                if (action != ModerationPanel.Action.UNBAN) checkHierarchy(guild, actor, target);
                int minutes = action == ModerationPanel.Action.TIMEOUT ? ModerationPanel.number(fields, "minutes") : 0;
                moderate(guild, action.key, target, minutes, fields.optString("motif"), actor);
                reply = "Action enregistrée dans le journal MXRP.";
            }
        } catch (IllegalArgumentException | Error error) { reply = error.getMessage(); }
        catch (Exception error) { reply = "Action interrompue. Vérifie la connexion et les permissions du bot."; }
        try {
            var response = obj("content", reply, "allowed_mentions", obj("parse", array()));
            if (deferred) {
                call("PATCH", "/webhooks/" + id(request.getString("application_id")) + "/" + token + "/messages/@original",
                    response, false, "");
            } else {
                call("POST", callback, obj("type", 4, "data", response.put("flags", 64)), false, "");
            }
        } catch (Exception ignored) {}
    }

    private String staffLog(String guild, String action, String target, String actor, String reason) {
        try {
            String journal = id(prefs.getString("alerts:" + guild, ""));
            String content = "**" + action + "** · " + target + "\nPar <@" + actor + ">";
            if (!reason.isEmpty()) content += "\nMotif : " + reason;
            String path = "/channels/" + journal + "/messages";
            var mentions = obj("parse", array());
            var embed = obj("title", action, "description", target + "\nPar <@" + actor + ">" + (reason.isEmpty() ? "" : "\nMotif : " + reason),
                "color", 0xb9b9b9, "timestamp", Instant.now().toString());
            if (target.matches("<@[0-9]{16,22}>")) {
                try {
                    String user = target.substring(2, target.length() - 1);
                    var profile = (JSONObject)rest("GET", "/users/" + user, null);
                    String avatar = imageUrl("avatars", user, profile.optString("avatar"));
                    if (!avatar.isEmpty()) embed.put("thumbnail", obj("url", avatar));
                } catch (Exception ignored) {}
            }
            try { rest("POST", path, obj("embeds", array(embed), "allowed_mentions", mentions)); }
            catch (Error error) {
                if (error.code != 403) throw error;
                rest("POST", path, obj("content", content, "allowed_mentions", mentions));
            }
            return "";
        } catch (Exception error) {
            return " L’entrée figure dans le journal du tableau de bord. Le journal Discord est indisponible.";
        }
    }

    private void checkHierarchy(String guild, String actor, String target) throws Exception {
        String root = "/guilds/" + guild;
        String owner = ((JSONObject)rest("GET", root, null)).getString("owner_id");
        if (actor.equals(target) || target.equals(owner) || target.equals(botId))
            throw new IllegalArgumentException("Ce membre ne peut pas être modéré par cette commande.");
        if (actor.equals(owner)) return;
        var roles = (JSONArray)rest("GET", root + "/roles", null);
        var source = (JSONObject)rest("GET", root + "/members/" + actor, null);
        var destination = (JSONObject)rest("GET", root + "/members/" + target, null);
        if (rank(roles, source) <= rank(roles, destination)) throw new IllegalArgumentException("Le rôle du membre est trop élevé.");
    }
    private int rank(JSONArray roles, JSONObject member) throws JSONException {
        var assigned = member.getJSONArray("roles");
        int rank = 0;
        for (int i = 0; i < roles.length(); i++) {
            var role = roles.getJSONObject(i);
            for (int j = 0; j < assigned.length(); j++)
                if (role.getString("id").equals(assigned.getString(j))) rank = Math.max(rank, role.getInt("position"));
        }
        return rank;
    }
    void moderate(String guild, String action, String target, int minutes, String reason, String actor) throws Exception {
        if (reason.length() > 250) throw new IllegalArgumentException("Motif limité à 250 caractères.");
        String root = "/guilds/" + guild;
        String audit = reason.isEmpty() ? "MXRP Host" : reason;
        switch (action) {
            case "avertir": rest("GET", root + "/members/" + target, null); break;
            case "timeout":
                if (minutes < 1 || minutes > 40320) throw new IllegalArgumentException("Timeout de 1 à 40 320 minutes.");
                call("PATCH", root + "/members/" + target, obj("communication_disabled_until", Instant.now().plusSeconds(minutes * 60L).toString()), true, audit); break;
            case "lever-timeout":
                call("PATCH", root + "/members/" + target, obj("communication_disabled_until", JSONObject.NULL), true, audit); break;
            case "expulser": call("DELETE", root + "/members/" + target, null, true, audit); break;
            case "bannir": call("PUT", root + "/bans/" + target, obj("delete_message_seconds", 0), true, audit); break;
            case "debannir": call("DELETE", root + "/bans/" + target, null, true, audit); break;
            default: throw new IllegalArgumentException("Action inconnue.");
        }
        log(guild, action, target, actor, reason);
        staffLog(guild, action, "<@" + target + ">", actor, reason);
    }
    int purge(String guild, String channel, int count, String actor) throws Exception {
        if (count < 1 || count > 100) throw new IllegalArgumentException("Choisis 1 à 100 messages.");
        var info = (JSONObject)rest("GET", "/channels/" + channel, null);
        if (!guild.equals(info.optString("guild_id"))) throw new IllegalArgumentException("Salon hors du serveur sélectionné.");
        var messages = (JSONArray)rest("GET", "/channels/" + channel + "/messages?limit=" + count, null);
        var recent = array();
        Instant cutoff = Instant.now().minusSeconds(14 * 86400L - 60);
        for (int i = 0; i < messages.length(); i++) {
            var entry = messages.getJSONObject(i);
            if (Instant.parse(entry.getString("timestamp")).isAfter(cutoff)) recent.put(entry.getString("id"));
        }
        if (recent.length() == 1) rest("DELETE", "/channels/" + channel + "/messages/" + recent.getString(0), null);
        if (recent.length() > 1) rest("POST", "/channels/" + channel + "/messages/bulk-delete", obj("messages", recent));
        log(guild, "nettoyer", channel, actor, recent.length() + " message(s)");
        staffLog(guild, "Nettoyage", "<#" + channel + ">", actor, recent.length() + " message(s)");
        return recent.length();
    }
    synchronized void log(String guild, String action, String target, String actor, String reason) throws JSONException {
        var previous = new JSONArray(prefs.getString("journal:" + guild, "[]"));
        var next = array(obj("date", Instant.now().toString(), "action", action, "target", target, "actor", actor, "reason", reason));
        for (int i = 0; i < Math.min(previous.length(), 199); i++) next.put(previous.get(i));
        prefs.edit().putString("journal:" + guild, next.toString()).apply();
    }

    private static JSONObject overwrite(String id, int type, long allow, long deny) throws JSONException {
        return obj("id", id, "type", type, "allow", String.valueOf(allow), "deny", String.valueOf(deny));
    }
    private String connectedBot() throws Exception {
        return botId.isEmpty() ? ((JSONObject)rest("GET", "/users/@me", null)).getString("id") : botId;
    }
    private String openTicket(String guild, String actor, String subject) throws Exception {
        synchronized (tickets) {
            String category = prefs.getString("tickets:" + guild, "");
            String role = prefs.getString("staff:" + guild, "");
            if (category.isEmpty() || role.isEmpty()) throw new IllegalArgumentException("Le support doit être configuré dans le tableau de bord.");
            String root = "/guilds/" + guild + "/channels";
            var channels = (JSONArray)rest("GET", root, null);
            for (int i = 0; i < channels.length(); i++) {
                var channel = channels.getJSONObject(i);
                if (category.equals(channel.optString("parent_id")) && channel.optString("topic").startsWith("MXRP:open:" + actor + "\n"))
                    return channel.getString("id");
            }
            var rules = array(overwrite(guild, 0, 0, VIEW), overwrite(role, 0, CHAT, 0),
                overwrite(actor, 1, CHAT, 0), overwrite(connectedBot(), 1, CHAT, 0));
            String channel = ((JSONObject)rest("POST", root, obj("name", "ticket-" + actor,
                "type", 0, "parent_id", category, "permission_overwrites", rules,
                "topic", "MXRP:open:" + actor + "\n" + subject))).getString("id");
            log(guild, "ouvrir ticket", channel, actor, "");
            return channel;
        }
    }
    private void closeTicket(String guild, String channel, String actor) throws Exception {
        synchronized (tickets) {
            String root = "/channels/" + channel;
            var info = (JSONObject)rest("GET", root, null);
            String topic = info.optString("topic");
            java.util.regex.Matcher match = java.util.regex.Pattern.compile("^MXRP:open:([0-9]{16,22})\n").matcher(topic);
            String category = prefs.getString("tickets:" + guild, "");
            if (!info.optString("guild_id").equals(guild) || category.isEmpty() ||
                !category.equals(info.optString("parent_id")) || !match.find())
                throw new IllegalArgumentException("Cette commande s’utilise dans un ticket ouvert.");
            String owner = match.group(1);
            rest("PUT", root + "/permissions/" + owner, obj("type", 1, "allow", "0", "deny", String.valueOf(VIEW)));
            rest("PATCH", root, obj("name", "ferme-" + owner, "topic", topic.replaceFirst("MXRP:open:", "MXRP:closed:")));
            log(guild, "fermer ticket", channel, actor, "");
        }
    }
    synchronized void configure(String guild, JSONObject input) throws Exception {
        String staff = input.optString("staff");
        String category = input.optString("tickets");
        String alerts = input.optString("alerts");
        var channels = category.isEmpty() && alerts.isEmpty() ? new JSONArray() :
            (JSONArray)rest("GET", "/guilds/" + guild + "/channels", null);
        if (!staff.isEmpty()) {
            var roles = (JSONArray)rest("GET", "/guilds/" + guild + "/roles", null);
            id(staff);
            boolean valid = false;
            for (int i = 0; i < roles.length(); i++) {
                var role = roles.getJSONObject(i);
                if (role.optString("id").equals(staff) && !role.optBoolean("managed") && !staff.equals(guild)) valid = true;
            }
            if (!valid) throw new IllegalArgumentException("Choisis un rôle staff de ce serveur.");
        }
        if (!category.isEmpty() && !containsChannel(channels, id(category), 4))
            throw new IllegalArgumentException("Choisis une catégorie de tickets de ce serveur.");
        if (!alerts.isEmpty() && !containsChannel(channels, id(alerts), 0))
            throw new IllegalArgumentException("Choisis un salon d’alertes textuel de ce serveur.");
        var update = prefs.edit();
        if (input.has("staff")) {
            syncCommandStaff(guild, staff);
            update.putString("staff:" + guild, staff);
        }
        if (input.has("tickets")) update.putString("tickets:" + guild, category);
        if (input.has("alerts")) update.putString("alerts:" + guild, alerts);
        update.apply();
    }
    private boolean containsChannel(JSONArray collection, String id, int type) throws JSONException {
        for (int i = 0; i < collection.length(); i++) {
            var c = collection.getJSONObject(i);
            if (c.optString("id").equals(id) && c.optInt("type") == type) return true;
        }
        return false;
    }
    synchronized void configureDiscordProtection(String guild, String journal, String spam) throws Exception {
        String root = "/guilds/" + guild + "/auto-moderation/rules";
        var rules = (JSONArray)rest("GET", root, null);
        for (int trigger : new int[]{3, 5}) {
            JSONObject existing = null;
            for (int i = 0; i < rules.length(); i++) {
                var rule = rules.getJSONObject(i);
                if (rule.optInt("trigger_type") == trigger) {
                    existing = rule;
                    break;
                }
            }
            var alert = obj("type", 2, "metadata", obj("channel_id", journal));
            if (existing != null) {
                var actions = array();
                var currentActions = existing.getJSONArray("actions");
                for (int i = 0; i < currentActions.length(); i++) {
                    var action = currentActions.getJSONObject(i);
                    if (action.optInt("type") != 2) actions.put(action);
                }
                actions.put(alert);
                rest("PATCH", root + "/" + existing.getString("id"), obj("enabled", true, "actions", actions));
            } else {
                var body = obj("name", trigger == 3 ? "MXRP • Spam Discord" : POLICY, "event_type", 1,
                    "trigger_type", trigger, "actions", array(obj("type", 1), alert), "enabled", true);
                if (trigger == 5) body.put("trigger_metadata", obj("mention_total_limit", 5, "mention_raid_protection_enabled", true));
                rest("POST", root, body);
            }
        }
        String linksName = "MXRP • Liens hors spam-pubs";
        var links = obj("name", linksName, "event_type", 1, "trigger_type", 1, "enabled", true,
            "trigger_metadata", obj("regex_patterns", array("(?i)(?:https?://|www\\.|discord\\.gg/|discord(?:app)?\\.com/invite/)")),
            "actions", array(obj("type", 1, "metadata", obj("custom_message", "Les liens se publient dans spam-pubs.")),
                obj("type", 2, "metadata", obj("channel_id", journal))), "exempt_channels", array(spam));
        String existingLinks = "";
        for (int i = 0; i < rules.length(); i++) {
            var rule = rules.getJSONObject(i);
            if (rule.optInt("trigger_type") != 1) continue;
            if (linksName.equals(rule.optString("name"))) existingLinks = rule.getString("id");
            if (!WORDS.equals(rule.optString("name"))) continue;
            var prior = rule.optJSONArray("exempt_channels");
            var exempt = new JSONArray();
            for (int j = 0; prior != null && j < prior.length(); j++) {
                String channel = prior.getString(j);
                if (!channel.equals(spam)) exempt.put(channel);
            }
            if (exempt.length() < 50) exempt.put(spam);
            rest("PATCH", root + "/" + rule.getString("id"), obj("exempt_channels", exempt));
        }
        if (existingLinks.isEmpty()) rest("POST", root, links);
        else {
            links.remove("trigger_type");
            rest("PATCH", root + "/" + existingLinks, links);
        }
    }

    synchronized void autoMod(String guild, JSONObject body) throws Exception {
        int mentions = body.optInt("mentions", 0);
        if (mentions < 0 || mentions > 50) throw new IllegalArgumentException("Maximum de 50 mentions.");
        var filters = new LinkedHashSet<String>();
        if (body.optBoolean("invites")) Collections.addAll(filters, "*discord.gg/*", "*discord.com/invite/*", "*discordapp.com/invite/*");
        for (String line : body.optString("keywords").split("\\R")) {
            String word = line.trim();
            if (word.length() > 60) throw new IllegalArgumentException("Chaque filtre est limité à 60 caractères.");
            if (!word.isEmpty()) filters.add(word);
        }
        if (filters.size() > 200) throw new IllegalArgumentException("Maximum de 200 filtres.");
        String root = "/guilds/" + guild + "/auto-moderation/rules";
        var rules = (JSONArray)rest("GET", root, null);
        var actions = array(obj("type", 1, "metadata", obj("custom_message", "Message bloqué par la modération MXRP.")));
        String alert = prefs.getString("alerts:" + guild, "");
        if (!alert.isEmpty()) actions.put(obj("type", 2, "metadata", obj("channel_id", alert)));
        saveRule(root, rules, POLICY, 5, mentions > 0, obj("mention_total_limit", Math.max(1, mentions), "mention_raid_protection_enabled", true), actions);
        saveRule(root, rules, WORDS, 1, !filters.isEmpty(), obj("keyword_filter", new JSONArray(filters)), actions);
    }
    private void saveRule(String root, JSONArray rules, String name, int type, boolean enabled, JSONObject meta, JSONArray actions) throws Exception {
        for (int i = 0; i < rules.length(); i++) {
            var rule = rules.getJSONObject(i);
            if (rule.getInt("trigger_type") == type && name.equals(rule.getString("name"))) {
                var update = obj("enabled", enabled);
                if (enabled) update = obj("enabled", true, "trigger_metadata", meta, "actions", actions);
                rest("PATCH", root + "/" + rule.getString("id"), update);
                return;
            }
        }
        if (enabled) rest("POST", root, obj("name", name, "event_type", 1, "trigger_type", type,
            "trigger_metadata", meta, "actions", actions, "enabled", true));
    }
}
