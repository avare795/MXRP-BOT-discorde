package fr.mxrp.host;

import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.Base64;
import java.security.*;
import java.util.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

final class DashboardAuth {
    static final String COOKIE = "mxrp_session";
    private static final String VERIFIER = "dashboardPasswordV1";
    private static final long SESSION_MS = 8 * 60 * 60 * 1000L;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final SharedPreferences prefs;
    private final Map<String, Long> sessions = new LinkedHashMap<>();
    private String currentVerifier;
    private long nextAttempt;

    DashboardAuth(SharedPreferences prefs) { this.prefs = prefs; }

    static boolean configured(SharedPreferences prefs) { return prefs.contains(VERIFIER); }

    static void setPassword(SharedPreferences prefs, String password) throws GeneralSecurityException {
        if (password.length() < 8 || password.length() > 128 || password.trim().isEmpty())
            throw new IllegalArgumentException("Choisis un mot de passe de 8 à 128 caractères.");
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        prefs.edit().remove("key").putString(VERIFIER, encode(salt) + "." + encode(hash(password, salt))).apply();
    }

    private static byte[] hash(String password, byte[] salt) throws GeneralSecurityException {
        var spec = new PBEKeySpec(password.toCharArray(), salt, 120000, 256);
        try { return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded(); }
        finally { spec.clearPassword(); }
    }

    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE);
    }

    private String loadVerifier() {
        String stored = prefs.getString(VERIFIER, "");
        if (!stored.equals(currentVerifier)) {
            currentVerifier = stored;
            sessions.clear();
            nextAttempt = 0;
        }
        return stored;
    }

    synchronized String login(String password) throws GeneralSecurityException, Denied {
        String stored = loadVerifier();
        if (stored.isEmpty()) throw new Denied("Choisis d’abord un mot de passe dans l’application MXRP Host.");
        long now = SystemClock.elapsedRealtime();
        if (now < nextAttempt) throw new Denied("Réessaie dans quelques secondes.");
        if (password.length() < 8 || password.length() > 128) {
            nextAttempt = now + 1500;
            throw new Denied("Mot de passe incorrect.");
        }
        String[] parts = stored.split("\\.", 2);
        byte[] salt = Base64.decode(parts[0], Base64.URL_SAFE);
        byte[] expected = Base64.decode(parts[1], Base64.URL_SAFE);
        if (!MessageDigest.isEqual(expected, hash(password, salt))) {
            nextAttempt = SystemClock.elapsedRealtime() + 1500;
            throw new Denied("Mot de passe incorrect.");
        }
        if (!stored.equals(loadVerifier())) throw new Denied("Le mot de passe a changé. Réessaie.");
        sessions.values().removeIf(expiry -> expiry <= now);
        if (sessions.size() >= 32) sessions.remove(sessions.keySet().iterator().next());
        byte[] secret = new byte[32];
        RANDOM.nextBytes(secret);
        String session = encode(secret);
        sessions.put(session, now + SESSION_MS);
        return session;
    }

    synchronized boolean allowed(String session) {
        loadVerifier();
        Long expiry = sessions.get(session);
        return expiry != null && expiry > SystemClock.elapsedRealtime();
    }

    synchronized void logout(String session) { sessions.remove(session); }

    static final class Denied extends Exception {
        Denied(String message) { super(message); }
    }
}
