package fr.mxrp.host;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import java.io.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.*;
import java.net.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final int PICK_UPDATE = 81;
    private static final int ALLOW_INSTALL = 82;
    private SharedPreferences prefs;
    private Button updateButton;
    private File pendingInstall;
    private EditText token;
    private CheckBox lan, boot, stayAwake;
    private TextView status;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable refresh = new Runnable() {
        public void run() {
            status.setText(HostService.state + "\n\nSur le téléphone\nhttps://127.0.0.1:8765/" +
                (prefs.getBoolean("lan", false) ? "\n\nSur le PC (même Wi-Fi)\n" + address() : "") +
                "\n\nTableau de bord • " + (DashboardAuth.configured(prefs) ? "mot de passe configuré" : "choisis un mot de passe ci-dessus") +
                "\n\n" + HostService.botState +
                (HostService.fingerprint.isEmpty() ? "" : "\n\nEmpreinte SHA-256 du certificat local\n" + HostService.fingerprint));
            timer.postDelayed(this, 1500);
        }
    };
    public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("host", MODE_PRIVATE);
        if (prefs.contains("key")) prefs.edit().remove("key").apply();
        if (!prefs.getBoolean("localSetup03", false)) {
            prefs.edit().putBoolean("localSetup03", true)
                .putBoolean("lan", true).putBoolean("boot", true).putBoolean("running", true).apply();
        }
        if (prefs.getBoolean("running", false) && !HostService.state.equals("Hébergement actif"))
            startForegroundService(new Intent(this, HostService.class));
        var scroll = new ScrollView(this);
        var page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        int inset = (int)(24 * getResources().getDisplayMetrics().density);
        page.setPadding(inset, inset * 2, inset, inset * 2);
        scroll.setFillViewport(true);
        scroll.addView(page);
        setContentView(scroll);
        var title = new TextView(this);
        title.setText("MXRP BOT discorde");
        title.setTextSize(34);
        page.addView(title);
        var password = new EditText(this);
        password.setSingleLine();
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        password.setHint("Mot de passe du tableau de bord");
        page.addView(password);
        button(page, "Enregistrer le mot de passe", () -> {
            try {
                DashboardAuth.setPassword(prefs, password.getText().toString());
                password.setText("");
                Toast.makeText(this, "Mot de passe du tableau de bord enregistré", Toast.LENGTH_SHORT).show();
            } catch (IllegalArgumentException e) {
                password.setError(e.getMessage());
            } catch (java.security.GeneralSecurityException e) {
                android.util.Log.e("MXRPHost", "Impossible de préparer le mot de passe", e);
                Toast.makeText(this, "Impossible d’enregistrer le mot de passe", Toast.LENGTH_LONG).show();
            }
        });
        status = new TextView(this);
        status.setTextSize(16);
        status.setTextIsSelectable(true);
        status.setPadding(0, inset, 0, inset);
        token = new EditText(this);
        token.setSingleLine();
        token.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        token.setHint(prefs.contains("token") ? "Jeton enregistré • saisir pour remplacer" : "Jeton du bot Discord");
        page.addView(token, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        lan = new CheckBox(this);
        lan.setText("Autoriser l’accès PC sur le réseau local de confiance");
        lan.setChecked(prefs.getBoolean("lan", false));
        page.addView(lan);
        boot = new CheckBox(this);
        boot.setText("Reprendre après redémarrage du téléphone");
        boot.setChecked(prefs.getBoolean("boot", false));
        page.addView(boot);
        stayAwake = new CheckBox(this);
        stayAwake.setText("Maintenir l’hébergement actif écran éteint");
        stayAwake.setChecked(prefs.getBoolean("stayAwake", true));
        page.addView(stayAwake);
        button(page, "Enregistrer et démarrer", () -> {
            String secret = token.getText().toString().trim();
            try {
                if (!secret.isEmpty()) secret = BotToken.fromClipboard(secret);
            } catch (IllegalArgumentException error) {
                token.setError(error.getMessage());
                return;
            }
            String stored = prefs.getString("token", "");
            if (stored.isEmpty() || secret.isEmpty() || secret.equals(stored)) {
                saveHostOptions(stored.isEmpty() ? secret : "");
                return;
            }
            String replacement = secret;
            new android.app.AlertDialog.Builder(this)
                .setTitle("Remplacer le jeton enregistré ?")
                .setMessage(prefs.getString("verifiedBotName", "Bot principal"))
                .setNegativeButton("Annuler", null)
                .setPositiveButton("Vérifier et remplacer", (dialog, chosen) -> verifyReplacement(stored, replacement))
                .show();
        });
        page.addView(status);
        button(page, "Ouvrir le tableau de bord", () -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://127.0.0.1:8765/"))));
        updateButton = new Button(this);
        updateButton.setText("Mettre à jour MXRP");
        updateButton.setOnClickListener(view -> new android.app.AlertDialog.Builder(this)
            .setTitle("Mettre à jour MXRP")
            .setMessage("MXRP peut télécharger la dernière version de son dépôt GitHub privé. Android confirme ensuite l’installation.")
            .setNeutralButton("Accès GitHub", (dialog, button) -> configureGithub())
            .setNegativeButton("Choisir un APK", (dialog, button) -> chooseUpdate())
            .setPositiveButton("Rechercher la mise à jour", (dialog, button) -> downloadUpdate())
            .show());
        page.addView(updateButton);
        button(page, "Arrêter l’hébergement", () -> {
            prefs.edit().putBoolean("running", false).apply();
            stopService(new Intent(this, HostService.class));
        });
        button(page, "Optimisation de la batterie Android", () ->
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        button(page, "Paramètres Android de l’application", () ->
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
    }
    private void configureGithub() {
        var input = new EditText(this);
        input.setSingleLine();
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        input.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setHint("Jeton GitHub à permissions fines");
        var dialog = new android.app.AlertDialog.Builder(this).setTitle("Accès GitHub")
            .setMessage("Limite le jeton au dépôt MXRP-BOT-discorde, avec la permission Contents en lecture seule.")
            .setView(input).setNegativeButton("Annuler", null).setPositiveButton("Enregistrer", null).create();
        dialog.show();
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            try {
                GithubUpdate.saveToken(this, input.getText().toString().trim());
                input.setText("");
                dialog.dismiss();
                downloadUpdate();
            } catch (Exception error) {
                input.setError(error instanceof IllegalArgumentException ? error.getMessage() :
                    "Impossible d’enregistrer le jeton dans le stockage sécurisé.");
            }
        });
    }

    private void downloadUpdate() {
        prepareUpdate(null);
    }

    private void chooseUpdate() {
        try {
            if (!getPackageManager().canRequestPackageInstalls()) {
                startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())), ALLOW_INSTALL);
                return;
            }
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .setType(UpdateApkProvider.APK_TYPE).addCategory(Intent.CATEGORY_OPENABLE), PICK_UPDATE);
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, "Android ne propose pas de sélecteur d’APK.", Toast.LENGTH_LONG).show();
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == ALLOW_INSTALL) {
            var apk = pendingInstall;
            pendingInstall = null;
            if (getPackageManager().canRequestPackageInstalls()) {
                if (apk == null) chooseUpdate();
                else launchInstaller(apk);
            }
        } else if (request == PICK_UPDATE && result == RESULT_OK && data != null && data.getData() != null) {
            prepareUpdate(data.getData());
        }
    }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private void prepareUpdate(Uri selected) {
        updateButton.setEnabled(false);
        new Thread(() -> {
            File directory = new File(getCacheDir(), "updates");
            File apk = new File(directory, "mxrp-" + UUID.randomUUID() + ".apk");
            try {
                if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cache indisponible.");
                File[] staged = directory.listFiles();
                if (staged != null) for (File old : staged)
                    if (old.lastModified() < System.currentTimeMillis() - 24 * 60 * 60 * 1000L) old.delete();
                var manager = getPackageManager();
                var installed = manager.getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
                if (selected == null) {
                    String token = GithubUpdate.token(this);
                    if (token.isEmpty()) {
                        runOnUiThread(() -> {
                            updateButton.setEnabled(true);
                            if (!isFinishing() && !isDestroyed()) configureGithub();
                        });
                        return;
                    }
                    if (!GithubUpdate.download(installed.versionName, token, apk)) {
                        updateMessage("MXRP est déjà à jour.");
                        return;
                    }
                } else {
                    try (var source = getContentResolver().openInputStream(selected); var output = new FileOutputStream(apk)) {
                        GithubUpdate.copy(source, output, GithubUpdate.MAX_APK);
                    }
                }
                var candidate = manager.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNATURES);
                if (candidate == null || !getPackageName().equals(candidate.packageName))
                    throw new IllegalArgumentException("Ce fichier n’est pas un APK MXRP.");
                if (candidate.signatures == null || installed.signatures == null ||
                    !new HashSet<>(Arrays.asList(candidate.signatures)).equals(new HashSet<>(Arrays.asList(installed.signatures))))
                    throw new IllegalArgumentException("La signature de cet APK ne correspond pas à MXRP.");
                if (versionCode(candidate) <= versionCode(installed))
                    throw new IllegalArgumentException("Cet APK n’est pas plus récent que la version installée.");
                runOnUiThread(() -> {
                    updateButton.setEnabled(true);
                    if (isFinishing() || isDestroyed()) return;
                    if (selected == null) {
                        launchInstaller(apk);
                        return;
                    }
                    new android.app.AlertDialog.Builder(this).setTitle("Mettre à jour MXRP")
                        .setMessage("Installer la version " + candidate.versionName + " ? Android demandera une confirmation.")
                        .setNegativeButton("Annuler", (dialog, button) -> apk.delete())
                        .setPositiveButton("Continuer", (dialog, button) -> launchInstaller(apk)).show();
                });
            } catch (Exception error) {
                apk.delete();
                updateMessage(error instanceof IllegalArgumentException || error instanceof IOException && error.getMessage() != null
                    ? error.getMessage() : "Impossible de préparer cet APK.");
            }
        }, "mxrp-update-check").start();
    }

    private void updateMessage(String message) {
        runOnUiThread(() -> {
            updateButton.setEnabled(true);
            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        });
    }

    private void launchInstaller(File apk) {
        if (!getPackageManager().canRequestPackageInstalls()) {
            pendingInstall = apk;
            try {
                startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())), ALLOW_INSTALL);
            } catch (ActivityNotFoundException error) {
                pendingInstall = null;
                updateMessage("Autorise MXRP à ouvrir l’installateur dans les réglages Android.");
            }
            return;
        }
        Uri uri = Uri.parse("content://" + getPackageName() + ".updates/" + apk.getName());
        var install = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, UpdateApkProvider.APK_TYPE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivity(install); }
        catch (ActivityNotFoundException | SecurityException error) {
            Toast.makeText(this, "Android n’a pas pu ouvrir l’installateur.", Toast.LENGTH_LONG).show();
        }
    }

    private void verifyReplacement(String stored, String replacement) {
        token.setEnabled(false);
        new Thread(() -> {
            try {
                var identity = Discord.verifyToken(replacement);
                runOnUiThread(() -> {
                    token.setEnabled(true);
                    try {
                        synchronized (prefs) {
                            if (!stored.equals(prefs.getString("token", "")))
                                throw new IllegalArgumentException("Le jeton a changé. Recommence le remplacement.");
                            BotToken.requireSameBot(prefs.getString("verifiedBotId", ""), stored, identity.optString("id"));
                            saveHostOptions(replacement);
                        }
                    } catch (IllegalArgumentException error) { token.setError(error.getMessage()); }
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    token.setEnabled(true);
                    token.setError(error instanceof Discord.Error ? error.getMessage() : "Impossible de vérifier le jeton auprès de Discord.");
                });
            }
        }, "mxrp-token-verification").start();
    }

    private void saveHostOptions(String secret) {
        var edit = prefs.edit().putBoolean("lan", lan.isChecked()).putBoolean("boot", boot.isChecked())
            .putBoolean("stayAwake", stayAwake.isChecked()).putBoolean("running", true);
        if (!secret.isEmpty()) edit.putString("token", secret)
            .remove("verifiedBotId").remove("verifiedBotName").remove("verifiedBotAvatar");
        edit.apply();
        token.setText("");
        token.setHint(prefs.contains("token") ? "Jeton enregistré • saisir pour remplacer" : "Jeton du bot Discord");
        startForegroundService(new Intent(this, HostService.class));
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4);
    }

    private void button(LinearLayout page, String label, Runnable action) {
        var b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setOnClickListener(v -> action.run());
        page.addView(b);
    }
    @Override protected void onResume() { super.onResume(); timer.post(refresh); }
    @Override protected void onPause() { timer.removeCallbacks(refresh); super.onPause(); }
    private String address() {
        try {
            var addresses = new ArrayList<String>();
            for (var nic : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (var ip : Collections.list(nic.getInetAddresses())) {
                    if (ip instanceof Inet4Address && ip.isSiteLocalAddress())
                        addresses.add("https://" + ip.getHostAddress() + ":8765/");
                }
            }
            return addresses.isEmpty() ? "Adresse Wi-Fi indisponible" : String.join("\n", addresses);
        } catch (Exception e) { return "Adresse Wi-Fi indisponible"; }
    }
}
