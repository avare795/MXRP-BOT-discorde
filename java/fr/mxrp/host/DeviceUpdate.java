package fr.mxrp.host;

import android.app.*;
import android.content.*;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONObject;
import java.io.*;
import java.util.*;

final class DeviceUpdate {
    private static final String CHANNEL = "mxrp-update";
    static final String INSTALL_EXTRA = "mxrp.prepared.update";
    private static boolean running;
    private static String message = "";

    private static SharedPreferences prefs(Context app) {
        return app.getSharedPreferences("device-updates", Context.MODE_PRIVATE);
    }

    static File prepared(Context app) {
        var settings = prefs(app);
        String name = settings.getString("file", "");
        if (!name.matches("mxrp-[0-9a-f-]{36}\\.apk")) return null;
        File file = new File(new File(app.getCacheDir(), "updates"), name);
        try {
            var installed = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            if (file.isFile() && settings.getLong("code", 0) > versionCode(installed)) return file;
        } catch (PackageManager.NameNotFoundException ignored) {}
        return null;
    }

    static synchronized JSONObject status(Context app) throws Exception {
        File file = prepared(app);
        boolean configured;
        try { configured = !GithubUpdate.token(app).isEmpty(); }
        catch (Exception incorrectKey) { configured = false; }
        return Discord.obj("configured", configured, "running", running, "ready", file != null,
            "version", file == null ? "" : prefs(app).getString("version", ""), "message", message);
    }

    static synchronized JSONObject start(Context app) throws Exception {
        if (running) return status(app);
        final var context = app.getApplicationContext();
        final String token = GithubUpdate.token(context);
        if (token.isEmpty()) throw new IllegalArgumentException("Enregistre d’abord un jeton GitHub en lecture.");
        running = true;
        message = "Recherche et téléchargement sur le téléphone…";
        new Thread(() -> stage(context, token), "mxrp-web-update").start();
        return status(app);
    }

    private static void stage(Context app, String token) {
        File directory = new File(app.getCacheDir(), "updates");
        File apk = new File(directory, "mxrp-" + UUID.randomUUID() + ".apk");
        boolean keep = false;
        String outcome = "Impossible de préparer la mise à jour GitHub.";
        try {
            var installed = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
            if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cache indisponible.");
            if (!GithubUpdate.download(installed.versionName, token, apk)) {
                outcome = "MXRP est déjà à jour.";
                return;
            }
            var candidate = validate(app, apk);
            File old = prepared(app);
            if (!prefs(app).edit().putString("file", apk.getName()).putString("version", candidate.versionName)
                .putLong("code", versionCode(candidate)).commit()) throw new IOException("Cache indisponible.");
            keep = true;
            if (old != null && !old.equals(apk)) old.delete();
            outcome = "APK vérifié. Confirme l’installation sur le téléphone.";
            notifyReady(app, apk, candidate.versionName);
        } catch (IllegalArgumentException error) {
            outcome = error.getMessage();
        } catch (Exception error) {
            android.util.Log.w("MXRP", "Échec de préparation de la mise à jour");
        } finally {
            if (!keep) apk.delete();
            synchronized (DeviceUpdate.class) {
                running = false;
                message = outcome;
            }
        }
    }

    private static void notifyReady(Context app, File apk, String version) {
        var notifications = app.getSystemService(NotificationManager.class);
        if (notifications == null || !notifications.areNotificationsEnabled()) return;
        try {
            notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Mises à jour MXRP",
                NotificationManager.IMPORTANCE_DEFAULT));
            var intent = new Intent(app, MainActivity.class).putExtra(INSTALL_EXTRA, apk.getName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            var open = PendingIntent.getActivity(app, 24, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            notifications.notify(240, new Notification.Builder(app, CHANNEL).setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle("MXRP " + version + " prêt à installer").setContentText("Touche pour ouvrir l’installateur Android.")
                .setAutoCancel(true).setContentIntent(open).build());
        } catch (SecurityException ignored) {}
    }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    static PackageInfo validate(Context app, File apk) throws Exception {
        var manager = app.getPackageManager();
        var candidate = manager.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNATURES);
        var installed = manager.getPackageInfo(app.getPackageName(), PackageManager.GET_SIGNATURES);
        if (candidate == null || !app.getPackageName().equals(candidate.packageName))
            throw new IllegalArgumentException("Ce fichier n’est pas un APK MXRP.");
        if (candidate.signatures == null || installed.signatures == null ||
            !new HashSet<>(Arrays.asList(candidate.signatures)).equals(new HashSet<>(Arrays.asList(installed.signatures))))
            throw new IllegalArgumentException("La signature de cet APK ne correspond pas à MXRP.");
        if (versionCode(candidate) <= versionCode(installed))
            throw new IllegalArgumentException("Cet APK n’est pas plus récent que la version installée.");
        return candidate;
    }
}
