package fr.mxrp.host;

import android.content.Context;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.concurrent.*;
import java.util.zip.ZipInputStream;

final class DiscordEngine {
    private static final String VERSION = "01640";
    private final Context app;
    private final android.content.SharedPreferences prefs;
    private final File home, runtime, panel;
    private final CommandAccess commands;
    private final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor();
    private volatile Process process;
    private volatile boolean closed;
    private boolean bridgeVerified;
    private String token;
    private volatile String status = "Préparation du moteur MXRP";
    DiscordEngine(Context app, String token, android.content.SharedPreferences prefs, String profile) {
        this.app = app;
        this.prefs = prefs;
        this.token = token;
        // Keep the installed data path so existing Discord settings survive app updates.
        var shared = new File(app.getFilesDir(), "moto");
        home = BotProfiles.MAIN.equals(profile) ? shared : new File(app.getFilesDir(), "m-" + profile);
        runtime = new File(shared, "runtime-" + VERSION);
        panel = new File(home, ".bot-dashboard");
        commands = new CommandAccess(panel.toPath());
    }
    CommandAccess commandAccess() { return commands; }
    void start() {
        executor.execute(() -> {
            for (var entry : prefs.getAll().entrySet()) {
                if (!entry.getKey().startsWith("staff:") || !(entry.getValue() instanceof String)) continue;
                try { commandAccess().setStaff(entry.getKey().substring(6), (String)entry.getValue()); }
                catch (Exception error) { android.util.Log.w("MXRP", "Impossible de synchroniser un rôle staff.", error); }
            }
            launch();
        });
    }
    private boolean advancedEnabled() { return prefs.getBoolean("motoEnabled", true); }
    void control(String action) {
        if (!action.equals("start") && !action.equals("stop") && !action.equals("restart"))
            throw new IllegalArgumentException("Action inconnue.");
        prefs.edit().putBoolean("motoEnabled", !action.equals("stop")).apply();
        executor.execute(() -> {
            synchronized (this) {
                if (process != null) {
                    process.destroyForcibly();
                    process = null;
                }
            }
            launch();
        });
    }
    private static final Object INSTALL_LOCK = new Object();
    private void unpack() throws IOException {
        synchronized (INSTALL_LOCK) { unpackOnce(); }
    }
    private void unpackOnce() throws IOException {
        File installed = new File(runtime, ".installed");
        if (installed.exists()) return;
        Files.createDirectories(runtime.toPath());
        String prefix = runtime.getCanonicalPath() + File.separator;
        try (var zip = new ZipInputStream(app.getAssets().open("discord-runtime.zip"))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                File target = new File(runtime, entry.getName());
                if (!target.getCanonicalPath().startsWith(prefix)) throw new IOException("Entrée de programme invalide");
                if (entry.isDirectory()) Files.createDirectories(target.toPath());
                else {
                    Files.createDirectories(target.getParentFile().toPath());
                    Files.copy(zip, target.toPath(), StandardCopyOption.REPLACE_EXISTING);
                }
            }
        }
        Files.createFile(installed.toPath());
        // Each version unpacks its own copy. Remove the previous ones to free the phone's storage.
        File[] folders = runtime.getParentFile().listFiles((parent, name) -> name.startsWith("runtime-") && !name.equals(runtime.getName()));
        if (folders != null) for (File folder : folders) deleteTree(folder);
    }
    private static void deleteTree(File target) {
        if (!Files.isSymbolicLink(target.toPath())) {
            File[] children = target.listFiles();
            if (children != null) for (File child : children) deleteTree(child);
        }
        if (!target.delete()) android.util.Log.w("MXRPHost", "Ancien moteur non supprimé : " + target.getName());
    }
    private void launch() {
        if (closed || liveProcess()) return;
        try {
            unpack();
            synchronized (this) {
            if (closed || liveProcess()) return;
            Files.createDirectories(panel.toPath());
            File launcher = new File(app.getApplicationInfo().nativeLibraryDir, "libmxrpnode.so");
            File log = new File(panel, "moteur.log");
            if (log.length() > 262144) Files.deleteIfExists(log.toPath());
            var builder = new ProcessBuilder(launcher.getPath(), new File(runtime, "modules/host-entry.cjs").getPath());
            builder.directory(runtime);
            builder.environment().put("LD_LIBRARY_PATH", launcher.getParent());
            builder.environment().put("MXRP_DATA", home.getPath());
            builder.redirectErrorStream(true);
            builder.redirectOutput(ProcessBuilder.Redirect.appendTo(log));
            var tokenFile = new File(panel, "discord-bot-token.json");
            var staging = new File(panel, "discord-bot-token.tmp");
            Files.write(staging.toPath(), Discord.obj("token", advancedEnabled() ? token : "").toString().getBytes(StandardCharsets.UTF_8));
            Files.move(staging.toPath(), tokenFile.toPath(), StandardCopyOption.REPLACE_EXISTING);
            process = builder.start();
            bridgeVerified = false;
            android.util.Log.i("MXRPHost", "Moteur Discord lancé");
            status = token.isEmpty() ? "Jeton Discord à configurer" : "Moteur MXRP lancé";
            Process started = process;
            executor.schedule(() -> watch(started), 5, TimeUnit.SECONDS);
            }
        } catch (Exception e) {
            status = "Moteur MXRP indisponible";
            android.util.Log.e("MXRPHost", "Impossible de lancer le moteur Discord", e);
            if (!closed) executor.schedule(this::launch, 30, TimeUnit.SECONDS);
        }
    }
    private synchronized void watch(Process started) {
        if (closed || process != started ) return;
        if (!started.isAlive()) {
            android.util.Log.w("MXRPHost", "Moteur Discord arrêté, code " + started.exitValue());
            status = "Moteur MXRP • relance";
            executor.schedule(this::launch, 10, TimeUnit.SECONDS);
        } else {
            if (!bridgeVerified && !token.isEmpty() && advancedEnabled()) {
                try {
                    localRequest("/health", null);
                    bridgeVerified = true;
                    android.util.Log.i("MXRPHost", "Liaison locale des modules Discord vérifiée");
                } catch (Exception ignored) {}
            }
            int delay = bridgeVerified || token.isEmpty() || !advancedEnabled() ? 30 : 5;
            executor.schedule(() -> watch(started), delay, TimeUnit.SECONDS);
        }
    }
    synchronized void close() {
        closed = true;
        executor.shutdownNow();
        if (process != null) process.destroyForcibly();
    }
    String status() { return status; }
    private boolean liveProcess() {
        Process active = process;
        return active != null && active.isAlive();
    }
    boolean running() { return advancedEnabled() && liveProcess(); }
    private File webhooksFile() { return new File(panel, "ragdoll-webhooks.json"); }
    private JSONObject readWebhooks() throws Exception {
        File path = webhooksFile();
        return path.isFile() ? new JSONObject(new String(Files.readAllBytes(path.toPath()), StandardCharsets.UTF_8))
            : Discord.obj("active", true, "channels", Discord.array());
    }
    private void saveWebhooks(JSONObject settings) throws Exception {
        Files.createDirectories(panel.toPath());
        var temp = new File(panel, "ragdoll-webhooks.tmp");
        Files.write(temp.toPath(), settings.toString().getBytes(StandardCharsets.UTF_8));
        Files.move(temp.toPath(), webhooksFile().toPath(), StandardCopyOption.REPLACE_EXISTING);
    }
    synchronized JSONObject webhookStatus() throws Exception {
        var settings = readWebhooks();
        var channels = settings.getJSONArray("channels");
        var listed = Discord.array();
        for (int i = 0; i < channels.length(); i++) {
            var c = channels.getJSONObject(i);
            listed.put(Discord.obj("id", c.getString("id"), "label", c.getString("label"),
                "mention", c.getString("mention"), "role", c.getString("role")));
        }
        return Discord.obj("name", "mxrp-ragdoll", "state", liveProcess() && settings.getBoolean("active") ? "running" : "stopped",
            "boot", prefs.getBoolean("boot", true) && settings.getBoolean("active"), "destinations", listed);
    }
    synchronized void webhookAction(String action) throws Exception {
        if (!action.equals("start") && !action.equals("stop") && !action.equals("restart"))
            throw new IllegalArgumentException("Action inconnue.");
        saveWebhooks(readWebhooks().put("active", !action.equals("stop")));
        if (action.equals("restart")) control(advancedEnabled() ? "restart" : "stop");
    }
    synchronized Object webhookEdit(JSONObject input) throws Exception {
        var settings = readWebhooks();
        var channels = settings.getJSONArray("channels");
        String id = input.optString("id");
        int index = -1;
        for (int i = 0; i < channels.length(); i++) if (id.equals(channels.getJSONObject(i).getString("id"))) index = i;
        if (!id.isEmpty() && index == -1) throw new IllegalArgumentException("Salon introuvable.");
        if (input.optString("action").equals("remove")) {
            if (index < 0) throw new IllegalArgumentException("Salon introuvable.");
            channels.remove(index);
            saveWebhooks(settings);
            return Discord.obj("ok", true);
        }
        var previous = index < 0 ? new JSONObject() : channels.getJSONObject(index);
        String url = input.optString("url").trim();
        if (url.isEmpty()) url = previous.optString("url");
        if (!url.matches("https://discord\\.com/api(?:/v10)?/webhooks/[0-9]{16,22}/[A-Za-z0-9_-]{30,200}"))
            throw new IllegalArgumentException("Colle une URL HTTPS de webhook Discord.");
        String label = input.optString("label").trim();
        if (label.isEmpty() || label.length() > 80) throw new IllegalArgumentException("Saisis un nom de 1 à 80 caractères.");
        String mention = input.optString("mention");
        if (!java.util.Arrays.asList("none", "everyone", "role").contains(mention))
            throw new IllegalArgumentException("Choisis un type de mention.");
        String role = mention.equals("role") ? Discord.id(input.optString("role")) : "";
        String webhookId = url.split("/")[url.split("/").length - 2];
        for (int i = 0; i < channels.length(); i++) {
            if (i != index && channels.getJSONObject(i).getString("url").contains("/webhooks/" + webhookId + "/"))
                throw new IllegalArgumentException("Ce webhook est déjà utilisé.");
        }
        if (index < 0 && channels.length() >= 30) throw new IllegalArgumentException("Limite de 30 salons.");
        var payload = Discord.obj("label", label, "url", url, "mention", mention, "role", role,
            "since", previous.optString("since", java.time.Instant.now().toString()),
            "id", previous.optString("id", java.util.UUID.randomUUID().toString()));
        if (index < 0) channels.put(payload);
        else channels.put(index, payload);
        saveWebhooks(settings);
        return Discord.obj("ok", true);
    }
    JSONObject invite() throws Exception {
        File file = new File(panel, "discord-app.json");
        return file.isFile() ? new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8)) : new JSONObject();
    }
    JSONObject connections() throws Exception {
        var lines = new JSONArray();
        long pid = 0;
        for (String name : new String[]{"discord-connection.jsonl.previous", "discord-connection.jsonl"}) {
            var file = new File(panel, name);
            if (!file.isFile()) continue;
            try (var buffer = new RandomAccessFile(file, "r")) {
                buffer.seek(Math.max(0, buffer.length() - 128000));
                byte[] data = new byte[(int)(buffer.length() - buffer.getFilePointer())];
                buffer.readFully(data);
                for (String line : new String(data, StandardCharsets.UTF_8).split("\\n")) {
                    try {
                        var entry = new JSONObject(line);
                        pid = entry.optLong("pid", pid);
                        lines.put(entry);
                    } catch (JSONException ignored) {}
                }
            }
        }
        var result = new JSONArray();
        for (int i = Math.max(0, lines.length() - 150); i < lines.length(); i++) result.put(lines.get(i));
        return Discord.obj("pid", running() && pid != 0 ? pid : JSONObject.NULL, "events", result);
    }
    String log() throws IOException {
        File file = new File(panel, "moteur.log");
        if (!file.isFile()) return "";
        try (var buffer = new RandomAccessFile(file, "r")) {
            buffer.seek(Math.max(0, buffer.length() - 12000));
            byte[] data = new byte[(int)(buffer.length() - buffer.getFilePointer())];
            buffer.readFully(data);
            return new String(data, StandardCharsets.UTF_8);
        }
    }
    Object configuration(String suffix, JSONObject body, boolean local) throws Exception {
        if (!suffix.matches("[0-9]{16,22}(/(ready|releases|roadmap|tickets|members|logs|social|self-roles|honeypot|automod|stats|temp-voice|giveaways))?"))
            throw new IllegalArgumentException("Configuration introuvable.");
        if (token.isEmpty()) throw new IllegalArgumentException("Enregistre le jeton du bot dans le tableau de bord.");
        if (!advancedEnabled()) throw new IllegalArgumentException("Démarre le moteur MXRP depuis les réglages des services.");
        if (body != null && suffix.endsWith("/social")) body.put("local", local);
        try { return localRequest("/guild/" + suffix, body); }
        catch (IOException e) {
            String message = liveProcess() ? "Les modules de publication MXRP attendent leur connexion à Discord."
                : "Le moteur des modules MXRP est arrêté. Vérifie les services dans le tableau de bord.";
            throw new IllegalArgumentException(message);
        }
    }

    private Object localRequest(String route, JSONObject body) throws Exception {
        try (var socket = new LocalSocket()) {
            socket.connect(new LocalSocketAddress(new File(panel, "config.sock").getPath(), LocalSocketAddress.Namespace.FILESYSTEM));
            socket.setSoTimeout(18000);
            byte[] content = body == null ? new byte[0] : body.toString().getBytes(StandardCharsets.UTF_8);
            var output = socket.getOutputStream();
            output.write(((body == null ? "GET" : "POST") + " " + route + " HTTP/1.1\r\n" +
                "Host: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: " +
                content.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            output.write(content);
            output.flush();
            var input = new BufferedInputStream(socket.getInputStream());
            String[] response = readLine(input).split(" ", 3);
            int length = -1;
            for (String line; !(line = readLine(input)).isEmpty();) {
                if (line.toLowerCase(java.util.Locale.ROOT).startsWith("content-length:"))
                    length = Integer.parseInt(line.substring(15).trim());
            }
            if (length < 0 || length > 2 * 1024 * 1024) throw new IOException("Réponse locale invalide.");
            byte[] bytes = new byte[length];
            new DataInputStream(input).readFully(bytes);
            Object result = new JSONTokener(new String(bytes, StandardCharsets.UTF_8)).nextValue();
            if (!response[1].equals("200")) {
                var error = result instanceof JSONObject ? (JSONObject)result : new JSONObject();
                throw new IllegalArgumentException(error.optString("error", "Le moteur MXRP a refusé la configuration."));
            }
            return result;
        }
    }
    private String readLine(InputStream input) throws IOException {
        var buffer = new ByteArrayOutputStream();
        for (int value; (value = input.read()) != -1;) {
            if (value == '\n') return buffer.toString("US-ASCII").trim();
            if (buffer.size() > 8192) break;
            buffer.write(value);
        }
        throw new IOException("Réponse locale tronquée.");
    }
}
