package fr.mxrp.host;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;

/** Replaces Android 8 features so MXRP also runs on Android 7 TV boxes. */
final class Compat {
    private Compat() {}

    // Files
    static byte[] read(File file) throws IOException {
        try (var input = new FileInputStream(file)) {
            var output = new ByteArrayOutputStream();
            copy(input, output);
            return output.toByteArray();
        }
    }
    static String readText(File file) throws IOException { return new String(read(file), StandardCharsets.UTF_8); }
    static void copy(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[16384];
        for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
    }
    static void directory(File folder) throws IOException {
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory())
            throw new IOException("Dossier impossible à créer : " + folder.getName());
    }
    /** Writes a complete file, then puts it in place in one step. */
    static void replace(File target, String text) throws IOException {
        directory(target.getParentFile());
        File temporary = File.createTempFile("mxrp-", ".tmp", target.getParentFile());
        try {
            try (var output = new FileOutputStream(temporary)) {
                output.write(text.getBytes(StandardCharsets.UTF_8));
                output.getFD().sync();
            }
            if (!temporary.renameTo(target)) throw new IOException("Fichier impossible à remplacer : " + target.getName());
        } finally { temporary.delete(); }
    }
    static boolean link(File file) throws IOException {
        var place = new File(file.getParentFile().getCanonicalFile(), file.getName());
        return !place.getCanonicalFile().equals(place.getAbsoluteFile());
    }

    // Processes
    static boolean alive(Process process) {
        try { process.exitValue(); return false; }
        catch (IllegalThreadStateException running) { return true; }
    }
    static void stop(Process process) {
        if (Build.VERSION.SDK_INT >= 26) process.destroyForcibly();
        else process.destroy();
    }
    /** Android 7 cannot redirect a process to a file, so a small thread copies its output. */
    static void log(Process process, File file) {
        var writer = new Thread(() -> {
            try (var input = process.getInputStream(); var output = new FileOutputStream(file, true)) {
                copy(input, output);
            } catch (IOException ended) {
                android.util.Log.i("MXRPHost", "Journal du moteur fermé");
            }
        }, "mxrp-journal");
        writer.setDaemon(true);
        writer.start();
    }

    // Dates, always in UTC
    private static SimpleDateFormat format(String pattern) {
        var format = new SimpleDateFormat(pattern, Locale.ROOT);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format;
    }
    static String isoTime(long time) { return format("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").format(new Date(time)); }
    static String now() { return isoTime(System.currentTimeMillis()); }
    /** Discord always sends UTC dates, such as 2026-12-29T16:07:30.234000+00:00. */
    static long time(String value) {
        try { return format("yyyy-MM-dd'T'HH:mm:ss").parse(value.substring(0, 19)).getTime(); }
        catch (java.text.ParseException | StringIndexOutOfBoundsException invalid) {
            throw new IllegalArgumentException("Date Discord invalide.");
        }
    }

    // Android
    static void startHosting(Context context) {
        var intent = new Intent(context, HostService.class);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }
    @SuppressWarnings("deprecation")
    static Notification.Builder notification(Context context, String channel, String name, int importance) {
        if (Build.VERSION.SDK_INT < 26) return new Notification.Builder(context);
        context.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(channel, name, importance));
        return new Notification.Builder(context, channel);
    }
    static boolean canInstall(Context context) {
        if (Build.VERSION.SDK_INT >= 26) return context.getPackageManager().canRequestPackageInstalls();
        try { return Settings.Secure.getInt(context.getContentResolver(), Settings.Secure.INSTALL_NON_MARKET_APPS, 0) == 1; }
        catch (SecurityException unavailable) { return true; }
    }
    static Intent installSettings(Context context) {
        return Build.VERSION.SDK_INT >= 26
            ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()))
            : new Intent(Settings.ACTION_SECURITY_SETTINGS);
    }
}
