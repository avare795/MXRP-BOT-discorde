package fr.mxrp.host;

import android.content.Context;
import fi.iki.elonen.NanoHTTPD;
import org.json.*;
import java.io.*;
import java.util.*;

final class Dashboard extends NanoHTTPD {
    private final Context app;
    private final Discord bot;
    private final Templates templates;
    private final DashboardAuth auth;
    private final DiscordEngine engine;
    private final Announcements announcements;
    private final java.util.concurrent.Semaphore requests = new java.util.concurrent.Semaphore(6);
    private final BotProfiles profiles;
    private final String profile;

    Dashboard(Context context, Discord bot, boolean lan, DashboardAuth auth, DiscordEngine engine, BotProfiles profiles, String profile) {
        super(lan ? "0.0.0.0" : "127.0.0.1", 8765);
        this.app = context;
        this.bot = bot;
        this.templates = new Templates(bot, engine);
        this.auth = auth;
        this.engine = engine;
        bot.commandAccess = engine.commandAccess();
        this.profiles = profiles;
        this.profile = profile;
        this.announcements = new Announcements(bot);
    }

    private Response headers(Response result) {
        result.addHeader("Cache-Control", "no-store");
        result.addHeader("X-Content-Type-Options", "nosniff");
        result.addHeader("X-Frame-Options", "DENY");
        result.addHeader("Referrer-Policy", "no-referrer");
        result.addHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob: https://cdn.discordapp.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        return result;
    }
    private Response json(Response.Status status, String body) { return headers(newFixedLengthResponse(status, "application/json; charset=utf-8", body)); }
    private Response error(Response.Status status, String message) {
        try { return json(status, Discord.obj("error", message).toString()); }
        catch (JSONException e) { return json(status, "{}"); }
    }
    @Override public Response serve(IHTTPSession request) {
        try {
            if (!requests.tryAcquire(3, java.util.concurrent.TimeUnit.SECONDS))
                return error(Response.Status.SERVICE_UNAVAILABLE, "Tableau de bord occupé. Réessaie dans un instant.");
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            return error(Response.Status.SERVICE_UNAVAILABLE, "Hébergement en cours d’arrêt.");
        }
        try { return handle(request); }
        finally { requests.release(); }
    }
    private Response handle(IHTTPSession request) {
        String path = request.getUri();
        Method method = request.getMethod();
        if (method == Method.GET && path.matches("/(|host\\.js|mxrp/(|app\\.js|editor\\.js|configuration\\.js|language\\.js|(?:en|es|de|it)\\.json|style\\.css|logo\\.png))")) {
            String file = path.endsWith("/") ? "mxrp-index.html" : path.equals("/host.js") ? "app.js" : "mxrp-" + path.substring(6);
            String mime = path.endsWith("/") ? "text/html" : path.endsWith(".js") ? "application/javascript" : path.endsWith(".png") ? "image/png" : path.endsWith(".json") ? "application/json" : "text/css";
            try (var input = app.getAssets().open(file); var output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[4096];
                for (int size; (size = input.read(buffer)) != -1;) output.write(buffer, 0, size);
                byte[] data = output.toByteArray();
                if (path.endsWith("/")) {
                    String version = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
                    String safeVersion = version == null ? "—" : version.replaceAll("[^0-9A-Za-z.+_-]", "");
                    data = new String(data, java.nio.charset.StandardCharsets.UTF_8)
                        .replace("{{MXRP_VERSION}}", safeVersion)
                        .replace("{{MXRP_UI_LANGUAGE}}", savedLanguage("interfaceLanguage"))
                        .replace("{{MXRP_TEMPLATE_LANGUAGE}}", savedLanguage("templateLanguage"))
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                }
                return headers(newFixedLengthResponse(Response.Status.OK, mime.equals("image/png") ? mime : mime + "; charset=utf-8", new ByteArrayInputStream(data), data.length));
            } catch (IOException | android.content.pm.PackageManager.NameNotFoundException e) {
                return error(Response.Status.NOT_FOUND, "Page indisponible.");
            }
        }
        boolean legacy = path.startsWith("/mxrp/api/");
        if (legacy) path = path.substring(5);
        if (!path.startsWith("/api/")) return error(Response.Status.NOT_FOUND, "Page inconnue.");
        String session = request.getCookies().read(DashboardAuth.COOKIE);
        boolean allowed = session != null && auth.allowed(session);
        if (legacy && method == Method.GET && path.equals("/api/session")) {
            boolean configured = DashboardAuth.configured(bot.prefs);
            try { return json(Response.Status.OK, Discord.obj("authenticated", allowed, "setup", !configured, "local", configured).toString()); }
            catch (JSONException e) { return error(Response.Status.SERVICE_UNAVAILABLE, "Session indisponible."); }
        }
        boolean login = method == Method.POST && path.equals("/api/login");
        if (!login && !allowed)
            return error(Response.Status.UNAUTHORIZED, "Connecte-toi au tableau de bord.");
        try {
            String selected = request.getHeaders().getOrDefault("x-mxrp-bot", BotProfiles.MAIN);
            if (BotProfiles.MAIN.equals(profile) && allowed && !BotProfiles.MAIN.equals(selected) &&
                !path.equals("/api/device-power") && !path.equals("/api/device-update") && !path.equals("/api/bot-profiles") && !path.equals("/api/ui-preferences") && !path.equals("/api/session") && !path.equals("/api/logout") && !login)
                return profiles.api(selected).handle(request);
            JSONObject body = new JSONObject();
            if (method == Method.POST) {
                String mime = request.getHeaders().getOrDefault("content-type", "");
                long length = Long.parseLong(request.getHeaders().getOrDefault("content-length", "0"));
                long max = legacy && path.equals("/api/annonces/publier") ? 11210000 :
                    legacy && path.endsWith("/automod") ? 160000 : 65536;
                if (!mime.startsWith("application/json") || length < 2 || length > max)
                    return error(Response.Status.BAD_REQUEST, "Requête JSON invalide ou trop volumineuse.");
                // NanoHTTPD reads JSON as ASCII when the charset is missing, which breaks accents.
                request.getHeaders().put("content-type", "application/json; charset=utf-8");
                var files = new HashMap<String, String>();
                request.parseBody(files);
                body = new JSONObject(files.getOrDefault("postData", ""));
            }
            if (login) {
                String created = auth.login(body.getString("password"));
                return sessionCookie(created, 28800);
            }
            if (method == Method.POST && path.equals("/api/logout")) {
                auth.logout(session);
                return sessionCookie("", 0);
            }
            if (method == Method.POST && path.equals("/api/ui-preferences"))
                return json(Response.Status.OK, saveLanguages(body).toString());
            Object result;
            if (legacy) result = moduleRoute(path, method, body);
            else if (method == Method.GET) result = get(path, request.getParms());
            else if (method == Method.POST) result = post(path, body);
            else return error(Response.Status.METHOD_NOT_ALLOWED, "Méthode inconnue.");
            if (result == null) return error(Response.Status.NOT_FOUND, "Fonction inconnue.");
            return json(Response.Status.OK, result.toString());
        } catch (DashboardAuth.Denied e) {
            return error(Response.Status.UNAUTHORIZED, e.getMessage());
        } catch (Discord.Error e) {
            return error(e.code >= 500 ? Response.Status.SERVICE_UNAVAILABLE : Response.Status.BAD_REQUEST, e.getMessage());
        } catch (JSONException | IllegalArgumentException e) {
            return error(Response.Status.BAD_REQUEST, e.getMessage());
        } catch (Exception e) {
            return error(Response.Status.SERVICE_UNAVAILABLE, "Action interrompue. Vérifie la connexion du téléphone et l’état du bot.");
        }
    }
    private static boolean supportedLanguage(String field, String value) {
        return value.matches(field.equals("templateLanguage") ? "en|fr" : "en|fr|es|de|it");
    }
    private String savedLanguage(String field) {
        String value = bot.prefs.getString(field, "");
        return supportedLanguage(field, value) ? value : "";
    }
    private JSONObject saveLanguages(JSONObject body) throws JSONException {
        var settings = bot.prefs.edit();
        for (String field : new String[]{"interfaceLanguage", "templateLanguage"}) {
            if (!body.has(field)) continue;
            String value = body.getString(field);
            if (!supportedLanguage(field, value)) throw new IllegalArgumentException("Langue non prise en charge.");
            settings.putString(field, value);
        }
        if (!settings.commit()) throw new IllegalStateException("Impossible de sauvegarder les langues.");
        return Discord.obj("ok", true);
    }
    private Object moduleRoute(String path, Method method, JSONObject body) throws Exception {
        if (method == Method.GET) {
            if (path.startsWith("/api/configuration/")) return engine.configuration(path.substring(19), null, true);
            if (path.startsWith("/api/annonces/")) return announcements.get(path.substring(14));
            if (path.equals("/api/connexions")) return engine.connections();
            if (path.equals("/api/logs/mxrp-application") || path.equals("/api/logs/mxrp-ragdoll")) return Discord.obj("log", engine.log());
            if (path.equals("/api/bots")) {
                var serviceStatus = Discord.obj("name", "mxrp-application", "state", engine.running() ? "running" : "stopped",
                    "boot", bot.prefs.getBoolean("boot", true), "tokenConfigured", !bot.token.isEmpty(),
                    "discordInvite", engine.invite().optString("invite"));
                return Discord.obj("bots", Discord.array(serviceStatus, engine.webhookStatus()));
            }
        }
        if (method == Method.POST) {
            if (path.startsWith("/api/configuration/")) return engine.configuration(path.substring(19), body, true);
            if (path.equals("/api/annonces/publier")) return announcements.publish(body);
            if (path.equals("/api/annonces/modifier")) return announcements.edit(body);
            if (path.equals("/api/mxrp-token")) return post("/api/bot-token", body);
            if (path.equals("/api/mxrp-webhook")) return engine.webhookEdit(body);
            if (path.equals("/api/bots") && body.optString("name").equals("mxrp-ragdoll")) {
                engine.webhookAction(body.getString("action"));
                return Discord.obj("ok", true);
            }
            if (path.equals("/api/bots") && body.optString("name").equals("mxrp-application")) {
                engine.control(body.getString("action"));
                return Discord.obj("ok", true);
            }
        }
        return null;
    }
    private Response sessionCookie(String value, int seconds) {
        var response = json(Response.Status.OK, "{\"ok\":true}");
        response.addHeader("Set-Cookie", DashboardAuth.COOKIE + "=" + value +
            "; Path=/; Max-Age=" + seconds + "; HttpOnly; Secure; SameSite=Strict");
        return response;
    }
    private JSONObject devicePower() throws JSONException {
        var battery = app.registerReceiver(null, new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED));
        if (battery == null) return new JSONObject();
        var result = new JSONObject();
        int level = battery.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1);
        int scale = battery.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 0);
        if (level >= 0 && scale > 0) result.put("level", Math.round(100.0 * level / scale));
        if (battery.hasExtra(android.os.BatteryManager.EXTRA_TEMPERATURE))
            result.put("temperature", battery.getIntExtra(android.os.BatteryManager.EXTRA_TEMPERATURE, 0) / 10.0);
        int state = battery.getIntExtra(android.os.BatteryManager.EXTRA_STATUS, -1);
        if (state >= 0) result.put("charge", state);
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            var power = app.getSystemService(android.os.PowerManager.class);
            if (power != null) result.put("thermal", power.getCurrentThermalStatus());
        }
        return result;
    }

    private Object get(String path, Map<String, String> query) throws Exception {
        switch (path) {
            case "/api/device-update": return DeviceUpdate.status(app);
            case "/api/device-power": return devicePower();
            case "/api/bot-profiles": return profiles.list();
            case "/api/status":
                boolean configured = !bot.prefs.getString("token", "").isEmpty();
                boolean connected = configured && bot.token.equals(bot.prefs.getString("token", "")) &&
                    bot.connection().equals("Discord • connecté");
                return Discord.obj("state", HostService.state, "discord", bot.connection(),
                    "configured", configured, "connected", connected,
                    "bot", configured ? bot.prefs.getString("verifiedBotName", "") : "",
                    "invite", configured ? Discord.invitation(bot.prefs.getString("verifiedBotId", "")) : "");
            case "/api/templates": return templates.all();
            case "/api/guilds": return bot.guilds();
            case "/api/template-targets": return templates.targets(Discord.id(query.getOrDefault("guild", "")));
            case "/api/member-search": return bot.searchMembers(Discord.id(query.getOrDefault("guild", "")), query.getOrDefault("q", ""));
            case "/api/details": return bot.details(Discord.id(query.getOrDefault("guild", "")));
            default: return null;
        }
    }
    private Object post(String path, JSONObject body) throws Exception {
        if (path.equals("/api/device-update")) {
            return DeviceUpdate.start(app);
        }
        if (path.equals("/api/bot-profiles")) {
            String secret = BotToken.fromClipboard(body.getString("token"));
            return profiles.add(secret, Discord.verifyToken(secret));
        }
        if (path.equals("/api/bot-token")) {
            String secret = BotToken.fromClipboard(body.getString("token"));
            var identity = Discord.verifyToken(secret);
            String username = identity.getString("username"), id = identity.getString("id");
            synchronized (bot.prefs) {
                String stored = bot.prefs.getString("token", "");
                if (!stored.isEmpty() && !stored.equals(secret)) {
                    if (!body.optBoolean("confirmReplacement"))
                        throw new IllegalArgumentException("Confirme le remplacement du jeton déjà enregistré.");
                    BotToken.requireSameBot(bot.prefs.getString("verifiedBotId", ""), stored, id);
                }
                profiles.checkIdentity(profile, id);
                if (!bot.prefs.edit().putString("token", secret)
                    .putString("verifiedBotName", username).putString("verifiedBotId", id)
                    .putString("verifiedBotAvatar", Discord.imageUrl("avatars", id, identity.optString("avatar", ""))).commit())
                    throw new Discord.Error(503, "Impossible d’enregistrer le jeton sur cet appareil.");
            }
            ((HostService)app).reloadProfile(profiles, profile);
            return Discord.obj("ok", true, "bot", username, "invite", Discord.invitation(id));
        }
        if (path.equals("/api/template-save")) {
            templates.save(body.getString("key"), body.getJSONObject("template"));
            return Discord.obj("ok", true);
        }
        if (path.equals("/api/template-delete")) {
            templates.remove(body.getString("key"));
            return Discord.obj("ok", true);
        }
        String guild = Discord.id(body.optString("guild"));
        switch (path) {
            case "/api/template-preview": return templates.preview(guild, body);
            case "/api/template-recruitment": return templates.publishRecruitment(guild, body.optBoolean("english"));
            case "/api/template-apply": return templates.apply(guild, body);
            case "/api/moderate":
                bot.moderate(guild, body.getString("action"), Discord.id(body.getString("target")),
                    body.optInt("minutes", 10), body.optString("reason"), "tableau de bord"); break;
            case "/api/purge":
                return Discord.obj("deleted", bot.purge(guild, Discord.id(body.getString("channel")), body.getInt("count"), "tableau de bord"));
            case "/api/options": bot.configure(guild, body); break;
            case "/api/automod": bot.autoMod(guild, body); break;
            case "/api/commands": bot.installCommands(guild); break;
            default: return null;
        }
        return Discord.obj("ok", true);
    }
}
