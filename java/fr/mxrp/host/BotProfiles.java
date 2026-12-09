package fr.mxrp.host;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.*;
import java.util.*;

final class BotProfiles {
    static final String MAIN = "main";
    private final HostService host;
    private final SharedPreferences primary;
    private final DashboardAuth auth;
    private final Map<String, Worker> workers = new HashMap<>();

    private static final class Worker {
        final Discord bot;
        final MotoEngine engine;
        final Dashboard api;

        Worker(Discord bot, MotoEngine engine, Dashboard api) {
            this.bot = bot;
            this.engine = engine;
            this.api = api;
        }

        void close() {
            bot.shutdown();
            engine.close();
        }
    }

    BotProfiles(HostService host, SharedPreferences primary, DashboardAuth auth) {
        this.host = host;
        this.primary = primary;
        this.auth = auth;
    }

    private Set<String> ids() { return new TreeSet<>(primary.getStringSet("botProfiles", Collections.emptySet())); }

    private SharedPreferences prefs(String id) {
        return id.equals(MAIN) ? primary : host.getSharedPreferences("bot-" + id, Context.MODE_PRIVATE);
    }

    synchronized JSONArray list() throws JSONException {
        var result = new JSONArray();
        var ids = new ArrayList<String>();
        ids.add(MAIN);
        ids.addAll(ids());
        for (String id : ids) {
            var settings = prefs(id);
            result.put(Discord.obj("id", id, "configured", !settings.getString("token", "").isEmpty(), "name",
                settings.getString("verifiedBotName", id.equals(MAIN) ? "Bot principal" : "Bot Discord"),
                "icon", settings.getString("verifiedBotAvatar", "")));
        }
        return result;
    }

    synchronized void checkIdentity(String profile, String discordId) {
        if (!MAIN.equals(profile) && discordId.equals(primary.getString("verifiedBotId", "")))
            throw new IllegalArgumentException("Ce bot est déjà enregistré comme bot principal.");
        for (String id : ids()) {
            if (!id.equals(profile) && discordId.equals(prefs(id).getString("verifiedBotId", "")))
                throw new IllegalArgumentException("Ce bot est déjà enregistré sur ce tableau de bord.");
        }
    }

    synchronized JSONObject add(String token, JSONObject identity) throws Exception {
        String discordId = identity.getString("id"), name = identity.getString("username");
        checkIdentity("", discordId);
        var ids = ids();
        if (ids.size() >= 3) throw new IllegalArgumentException("Cet hôte peut gérer jusqu’à quatre bots, bot principal inclus.");
        String id;
        do { id = UUID.randomUUID().toString().substring(0, 8); } while (ids.contains(id));
        if (!prefs(id).edit().putString("token", token).putString("verifiedBotId", discordId)
            .putString("verifiedBotName", name)
            .putString("verifiedBotAvatar", Discord.imageUrl("avatars", discordId, identity.optString("avatar", ""))).commit())
            throw new IllegalStateException("Impossible d’enregistrer le bot.");
        ids.add(id);
        if (!primary.edit().putStringSet("botProfiles", ids).commit())
            throw new IllegalStateException("Impossible d’enregistrer la liste des bots.");
        start(id);
        return Discord.obj("id", id, "name", name);
    }

    private void start(String id) {
        var settings = prefs(id);
        String token = settings.getString("token", "");
        var bot = new Discord(settings, token, false);
        var engine = new MotoEngine(host, token, settings, id);
        workers.put(id, new Worker(bot, engine, new Dashboard(host, bot, false, auth, engine, this, id)));
        bot.start();
        engine.start();
    }

    synchronized Dashboard api(String id) {
        var worker = workers.get(id);
        if (worker == null) throw new IllegalArgumentException("Ce bot n’est pas disponible.");
        return worker.api;
    }

    synchronized void startAll() {
        for (String id : ids()) if (!workers.containsKey(id)) start(id);
    }

    synchronized void reload(String id) {
        var previous = workers.remove(id);
        if (previous != null) previous.close();
        if (ids().contains(id)) start(id);
    }

    synchronized void close() {
        for (var worker : workers.values()) worker.close();
        workers.clear();
    }
}

