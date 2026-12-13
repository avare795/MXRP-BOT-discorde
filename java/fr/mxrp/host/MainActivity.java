package fr.mxrp.host;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.*;
import java.net.*;
import java.util.*;

public final class MainActivity extends Activity {
    private SharedPreferences prefs;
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
        button(page, "Arrêter l’hébergement", () -> {
            prefs.edit().putBoolean("running", false).apply();
            stopService(new Intent(this, HostService.class));
        });
        button(page, "Optimisation de la batterie Android", () ->
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        button(page, "Paramètres Android de l’application", () ->
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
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
