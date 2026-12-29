package fr.mxrp.host;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import java.io.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.*;
import java.net.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final int PICK_UPDATE = 81;
    private static final int ALLOW_INSTALL = 82;
    private static final int BACKGROUND = 0xff0e141d, SURFACE = 0xff17212e, LINE = 0xff2b3a4c, FIELD = 0xff111a25,
        TEXT = 0xffedf3f9, MUTED = 0xffa9b9ca, ACCENT = 0xff6ee1c1, ON_ACCENT = 0xff0c2a24, RAISED = 0xff202d3d,
        OK = 0xff62dca6, WARN = 0xfff2bd63, DANGER = 0xffff8a86;
    private SharedPreferences prefs;
    private Button updateButton, saveButton, openButton, copyButton, stopButton;
    private File pendingInstall;
    private Switch lan, boot, stayAwake;
    private TextView hostState, botState, address, fingerprint, passwordState;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable refresh = new Runnable() {
        public void run() {
            boolean active = HostService.state.equals("Hébergement actif");
            show(hostState, "●  " + HostService.state);
            hostState.setTextColor(active ? OK : WARN);
            show(botState, active ? HostService.botState : "Les bots sont hors ligne tant que l’hébergement est arrêté.");
            boolean network = prefs.getBoolean("lan", false);
            String addresses = network ? address() : "Accès PC désactivé dans les options ci-dessous.";
            show(address, addresses);
            copyButton.setEnabled(addresses.startsWith("https://"));
            show(fingerprint, HostService.fingerprint.isEmpty() ? "" : "Empreinte SHA-256 du certificat, à comparer si le navigateur affiche un avertissement\n" + HostService.fingerprint);
            boolean secured = DashboardAuth.configured(prefs);
            show(passwordState, secured ? "Mot de passe configuré. Saisis-en un nouveau pour le remplacer." : "Choisis un mot de passe de 8 caractères minimum pour ouvrir le tableau de bord.");
            passwordState.setTextColor(secured ? MUTED : WARN);
            openButton.setEnabled(active);
            openButton.setAlpha(active ? 1f : .5f);
            stopButton.setEnabled(active);
            stopButton.setAlpha(active ? 1f : .5f);
            show(saveButton, active ? "Enregistrer et relancer" : "Enregistrer et démarrer");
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
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(BACKGROUND);
        var scroll = new ScrollView(this);
        scroll.setBackgroundColor(BACKGROUND);
        scroll.setFitsSystemWindows(true);
        scroll.setFillViewport(true);
        var page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(16), dp(20), dp(16), dp(32));
        scroll.addView(page);
        setContentView(scroll);
        header(page);

        var status = card(page, null);
        hostState = text(status, "", 19, OK, true);
        botState = text(status, "", 15, MUTED, false);
        openButton = button(status, "Ouvrir le tableau de bord", ACCENT, ON_ACCENT, () ->
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://127.0.0.1:8765/"))));

        var computer = card(page, "Depuis un PC sur le même Wi-Fi");
        address = text(computer, "", 18, TEXT, true);
        address.setTextIsSelectable(true);
        copyButton = button(computer, "Copier l’adresse", RAISED, TEXT, this::copyAddress);
        button(computer, "Modifier l’adresse IP Wi-Fi", RAISED, TEXT, this::openWifiSettings);
        fingerprint = text(computer, "", 12, MUTED, false);
        fingerprint.setTextIsSelectable(true);

        var access = card(page, "Mot de passe du tableau de bord");
        passwordState = text(access, "", 14, MUTED, false);
        var password = new EditText(this);
        password.setSingleLine();
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        password.setHint("Nouveau mot de passe");
        password.setHintTextColor(0xff8395a9);
        password.setTextColor(TEXT);
        password.setBackground(shape(FIELD, 0xff4a5d74));
        password.setPadding(dp(14), dp(12), dp(14), dp(12));
        access.addView(password, spaced(12));
        button(access, "Enregistrer le mot de passe", RAISED, TEXT, () -> {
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

        var options = card(page, "Options d’hébergement");
        lan = option(options, "Accès depuis le PC, sur un réseau de confiance", "lan", false);
        boot = option(options, "Reprendre après un redémarrage du téléphone", "boot", false);
        stayAwake = option(options, "Rester actif quand l’écran est éteint", "stayAwake", true);
        saveButton = button(options, "Enregistrer et démarrer", RAISED, TEXT, this::saveHostOptions);

        var maintenance = card(page, "Entretien");
        updateButton = button(maintenance, "Mettre à jour MXRP", RAISED, TEXT, this::openUpdateMenu);
        button(maintenance, "Optimisation de la batterie Android", RAISED, TEXT, () ->
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        button(maintenance, "Paramètres Android de l’application", RAISED, TEXT, () ->
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        stopButton = button(maintenance, "Arrêter l’hébergement", 0xff3a2029, DANGER, this::confirmStop);
        openPreparedFromNotification(getIntent());
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private static void show(TextView view, String value) {
        // Rewriting identical text would clear the user's selection.
        if (!value.contentEquals(view.getText())) view.setText(value);
        view.setVisibility(value.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private GradientDrawable shape(int color, int border) {
        var shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(8));
        shape.setStroke(dp(1), border);
        return shape;
    }

    private LinearLayout.LayoutParams spaced(int top) {
        var params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(top);
        return params;
    }

    private void header(LinearLayout page) {
        var row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        var logo = new ImageView(this);
        logo.setImageResource(getResources().getIdentifier("mxrp_logo", "drawable", getPackageName()));
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(logo, new LinearLayout.LayoutParams(dp(56), dp(56)));
        var names = new LinearLayout(this);
        names.setOrientation(LinearLayout.VERTICAL);
        names.setPadding(dp(12), 0, 0, 0);
        text(names, "MXRP BOT discorde", 22, TEXT, true);
        try {
            text(names, "Version " + getPackageManager().getPackageInfo(getPackageName(), 0).versionName, 13, MUTED, false);
        } catch (PackageManager.NameNotFoundException e) {
            android.util.Log.w("MXRPHost", "Version installée introuvable", e);
        }
        row.addView(names);
        page.addView(row);
    }

    private LinearLayout card(LinearLayout page, String title) {
        var card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(shape(SURFACE, LINE));
        card.setPadding(dp(16), dp(14), dp(16), dp(16));
        page.addView(card, spaced(14));
        if (title != null) text(card, title, 16, TEXT, true);
        return card;
    }

    private TextView text(LinearLayout parent, String value, int size, int color, boolean strong) {
        var view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setLineSpacing(0, 1.15f);
        if (strong) view.setTypeface(Typeface.DEFAULT_BOLD);
        parent.addView(view, spaced(parent.getChildCount() == 0 ? 0 : 4));
        return view;
    }

    private Switch option(LinearLayout parent, String label, String key, boolean fallback) {
        var option = new Switch(this);
        option.setText(label);
        option.setTextSize(15);
        option.setTextColor(TEXT);
        option.setMinHeight(dp(52));
        option.setChecked(prefs.getBoolean(key, fallback));
        var states = new int[][]{{android.R.attr.state_checked}, {}};
        option.setThumbTintList(new ColorStateList(states, new int[]{ACCENT, MUTED}));
        option.setTrackTintList(new ColorStateList(states, new int[]{0xff2f6b62, 0xff4a5d74}));
        parent.addView(option, spaced(2));
        return option;
    }

    private void copyAddress() {
        String first = address.getText().toString().split("\n")[0];
        getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("MXRP", first));
        if (Build.VERSION.SDK_INT < 33) Toast.makeText(this, "Adresse copiée", Toast.LENGTH_SHORT).show();
    }

    private void confirmStop() {
        new android.app.AlertDialog.Builder(this)
            .setTitle("Arrêter l’hébergement ?")
            .setMessage("Tous les bots de ce téléphone passeront hors ligne et le tableau de bord sera inaccessible.")
            .setNegativeButton("Annuler", null)
            .setPositiveButton("Arrêter", (dialog, button) -> {
                prefs.edit().putBoolean("running", false).apply();
                stopService(new Intent(this, HostService.class));
            }).show();
    }

    private void openWifiSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Ouvre Wi-Fi depuis les paramètres Android.", Toast.LENGTH_LONG).show();
        }
    }

    private void openUpdateMenu() {
        File prepared = DeviceUpdate.prepared(this);
        if (prepared != null) {
            launchInstaller(prepared);
            return;
        }
        new android.app.AlertDialog.Builder(this)
            .setTitle("Mettre à jour MXRP")
            .setMessage("MXRP peut télécharger la dernière version depuis GitHub. Android confirme ensuite l’installation.")
            .setNegativeButton("Choisir un APK", (dialog, button) -> chooseUpdate())
            .setPositiveButton("Rechercher la mise à jour", (dialog, button) -> downloadUpdate())
            .show();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openPreparedFromNotification(intent);
    }

    private void openPreparedFromNotification(Intent intent) {
        File apk = DeviceUpdate.prepared(this);
        String name = intent.getStringExtra(DeviceUpdate.INSTALL_EXTRA);
        if (apk != null && apk.getName().equals(name)) {
            intent.removeExtra(DeviceUpdate.INSTALL_EXTRA);
            launchInstaller(apk);
        }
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
                    if (!GithubUpdate.download(installed.versionName, apk)) {
                        updateMessage("MXRP est déjà à jour.");
                        return;
                    }
                } else {
                    try (var source = getContentResolver().openInputStream(selected); var output = new FileOutputStream(apk)) {
                        GithubUpdate.copy(source, output, GithubUpdate.MAX_APK);
                    }
                }
                var candidate = DeviceUpdate.validate(this, apk);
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

    private void saveHostOptions() {
        prefs.edit().putBoolean("lan", lan.isChecked()).putBoolean("boot", boot.isChecked())
            .putBoolean("stayAwake", stayAwake.isChecked()).putBoolean("running", true).apply();
        startForegroundService(new Intent(this, HostService.class));
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4);
        Toast.makeText(this, "Options enregistrées", Toast.LENGTH_SHORT).show();
    }

    private Button button(LinearLayout parent, String label, int color, int textColor, Runnable action) {
        var b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTextColor(textColor);
        b.setStateListAnimator(null);
        b.setMinHeight(dp(50));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff), shape(color, color == RAISED ? 0xff4a5d74 : color), null));
        b.setOnClickListener(v -> action.run());
        parent.addView(b, spaced(10));
        return b;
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
