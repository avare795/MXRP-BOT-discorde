package fr.mxrp.host;

import android.app.*;
import android.content.*;
import android.os.IBinder;
import android.os.PowerManager;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public final class HostService extends Service {
    static volatile String state = "Hébergement arrêté";
    static volatile String fingerprint = "";
    static volatile String botState = "Discord déconnecté";
    private static final java.util.concurrent.ScheduledExecutorService WORKERS = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean destroyed;
    private Dashboard dashboard;
    private DashboardAuth auth;
    private Discord bot;
    private DiscordEngine engine;
    private BotProfiles profiles;
    private boolean lan;
    private PowerManager.WakeLock hostWakeLock;

    @Override public IBinder onBind(Intent intent) { return null; }

    void reloadAfterTokenChange() {
        WORKERS.schedule(() -> {
            if (!destroyed && getSharedPreferences("host", MODE_PRIVATE).getBoolean("running", false))
                refreshWorkers(true);
        }, 750, TimeUnit.MILLISECONDS);
    }

    void reloadProfile(BotProfiles owner, String profile) {
        if (BotProfiles.MAIN.equals(profile)) {
            reloadAfterTokenChange();
            return;
        }
        WORKERS.schedule(() -> {
            if (!destroyed && profiles == owner) owner.reload(profile);
        }, 500, TimeUnit.MILLISECONDS);
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        var prefs = getSharedPreferences("host", MODE_PRIVATE);
        if (!prefs.getBoolean("running", false)) { stopSelf(); return START_NOT_STICKY; }
        var manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("host", "Hébergement MXRP", NotificationManager.IMPORTANCE_LOW));
        var open = PendingIntent.getActivity(this, 1, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        startForeground(1, new Notification.Builder(this, "host")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("MXRP BOT discorde")
            .setContentText("Hébergement Discord actif")
            .setContentIntent(open).setOngoing(true).build());
        WORKERS.execute(() -> {
            if (!destroyed && prefs.getBoolean("running", false)) refreshWorkers(intent != null);
        });
        return START_STICKY;
    }

    private void refreshWorkers(boolean force) {
        var prefs = getSharedPreferences("host", MODE_PRIVATE);
        String token = prefs.getString("token", "");
        boolean requestedLan = prefs.getBoolean("lan", false);
        try {
            if (force || bot == null || !bot.token.equals(token) || lan != requestedLan || dashboard == null) {
                close();
                lan = requestedLan;
                bot = new Discord(prefs, token);
                var tls = new LocalTls();
                if (auth == null) auth = new DashboardAuth(prefs);
                profiles = new BotProfiles(this, prefs, auth);
                engine = new DiscordEngine(this, token, prefs, BotProfiles.MAIN);
                dashboard = new Dashboard(this, bot, lan, auth, engine, profiles, BotProfiles.MAIN);
                dashboard.makeSecure(tls.sockets, new String[]{"TLSv1.2"});
                dashboard.start(5000, false);
                fingerprint = tls.fingerprint;
                bot.start();
                engine.start();
                profiles.startAll();
            }
            if (prefs.getBoolean("stayAwake", true)) {
                if (hostWakeLock == null) {
                    hostWakeLock = getSystemService(PowerManager.class)
                        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MXRPHost:hosting");
                    hostWakeLock.setReferenceCounted(false);
                }
                if (!hostWakeLock.isHeld()) hostWakeLock.acquire();
            } else releaseWakeLock();
            state = "Hébergement actif";
        } catch (Exception e) {
            close();
            android.util.Log.e("MXRPHost", "Impossible de démarrer HTTPS", e);
            state = "Impossible de démarrer le serveur HTTPS sur le port 8765";
            stopSelf();
        }
    }
    private void close() {
        if (dashboard != null) { dashboard.stop(); dashboard = null; }
        if (bot != null) { bot.shutdown(); bot = null; }
        if (engine != null) { engine.close(); engine = null; }
        if (profiles != null) { profiles.close(); profiles = null; }
    }
    private void releaseWakeLock() {
        if (hostWakeLock != null && hostWakeLock.isHeld()) hostWakeLock.release();
    }
    @Override public void onDestroy() {
        destroyed = true;
        WORKERS.execute(() -> {
            releaseWakeLock();
            close();
            if (state.equals("Hébergement actif")) state = "Hébergement arrêté";
            botState = "Discord déconnecté";
        });
        super.onDestroy();
    }
}

