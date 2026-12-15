package fr.mxrp.host;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Locale;

final class GithubUpdate {
    private static final String API = "https://api.github.com";
    private static final String REPOSITORY = "/repos/avare795/MXRP-BOT-discorde";
    private static final String KEY = "mxrp-github-release-reader";
    static final long MAX_APK = 200L * 1024 * 1024;

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(KEY)) {
            var generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            return generator.generateKey();
        }
        return (SecretKey)store.getKey(KEY, null);
    }

    static void saveToken(Context app, String token) throws Exception {
        if (!token.matches("github_pat_[A-Za-z0-9_]{20,250}"))
            throw new IllegalArgumentException("Utilise un jeton GitHub à permissions fines, limité à ce dépôt.");
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        var prefs = app.getSharedPreferences("github-updates", Context.MODE_PRIVATE);
        if (!prefs.edit().putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .putString("token", Base64.encodeToString(cipher.doFinal(token.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP)).commit())
            throw new IOException("Impossible d’enregistrer le jeton.");
    }

    static String token(Context app) throws Exception {
        var prefs = app.getSharedPreferences("github-updates", Context.MODE_PRIVATE);
        String encoded = prefs.getString("token", "");
        if (encoded.isEmpty()) return "";
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128,
            Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(encoded, Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    private static HttpURLConnection connect(URL url, String token, String accept) throws IOException {
        var connection = (HttpURLConnection)url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("User-Agent", "MXRP-Android");
        connection.setRequestProperty("Accept", accept);
        if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
        return connection;
    }

    private static void requireOk(HttpURLConnection connection) throws IOException {
        int status = connection.getResponseCode();
        if (status == 200) return;
        if (status == 401 || status == 403 || status == 404)
            throw new IllegalArgumentException("Vérifie le jeton GitHub et son accès en lecture aux Releases du dépôt privé.");
        throw new IOException("GitHub a répondu HTTP " + status + ".");
    }

    static boolean newer(String candidate, String installed) {
        if (!candidate.matches("[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}") ||
            !installed.matches("[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}"))
            throw new IllegalArgumentException("Numéro de version GitHub invalide.");
        String[] release = candidate.split("\\."), current = installed.split("\\.");
        for (int i = 0; i < 3; i++) {
            int order = Integer.compare(Integer.parseInt(release[i]), Integer.parseInt(current[i]));
            if (order != 0) return order > 0;
        }
        return false;
    }

    static boolean download(String installed, String token, File output) throws Exception {
        var releaseRequest = connect(new URL(API + REPOSITORY + "/releases/latest"), token, "application/vnd.github+json");
        JSONObject release;
        try {
            requireOk(releaseRequest);
            try (var source = releaseRequest.getInputStream(); var json = new ByteArrayOutputStream()) {
                copy(source, json, 1024 * 1024);
                release = new JSONObject(json.toString("UTF-8"));
            }
        } finally { releaseRequest.disconnect(); }

        String version = release.getString("tag_name").replaceFirst("^v", "");
        if (!newer(version, installed)) return false;
        String apkName = "MXRP-BOT-discorde-" + version + ".apk";
        var assets = release.getJSONArray("assets");
        JSONObject apk = null;
        for (int i = 0; i < assets.length(); i++) {
            var asset = assets.getJSONObject(i);
            if (apkName.equals(asset.optString("name")) && "uploaded".equals(asset.optString("state"))) {
                apk = asset;
                break;
            }
        }
        if (apk == null) throw new IllegalArgumentException("La release GitHub ne contient pas l’APK signé " + apkName + ".");
        long expectedBytes = apk.getLong("size");
        String expectedDigest = apk.optString("digest");
        long assetId = apk.getLong("id");
        if (expectedBytes <= 0 || expectedBytes > MAX_APK || assetId <= 0 ||
            !expectedDigest.matches("sha256:[0-9a-f]{64}"))
            throw new IllegalArgumentException("L’APK GitHub ne possède pas une taille et une empreinte valides.");

        var assetRequest = connect(new URL(API + REPOSITORY + "/releases/assets/" + assetId), token, "application/octet-stream");
        HttpURLConnection streamRequest = assetRequest;
        try {
            int status = assetRequest.getResponseCode();
            if (status == 302 || status == 307) {
                String location = assetRequest.getHeaderField("Location");
                if (location == null) throw new IOException("Adresse de téléchargement GitHub manquante.");
                var download = new URL(location);
                String host = download.getHost().toLowerCase(Locale.ROOT);
                if (!download.getProtocol().equals("https") || !host.endsWith(".githubusercontent.com") ||
                    download.getUserInfo() != null || (download.getPort() != -1 && download.getPort() != 443))
                    throw new IOException("Adresse de téléchargement GitHub inattendue.");
                streamRequest = connect(download, "", "application/octet-stream");
            }
            requireOk(streamRequest);
            var digest = MessageDigest.getInstance("SHA-256");
            try (var stream = new DigestInputStream(streamRequest.getInputStream(), digest); var file = new FileOutputStream(output)) {
                if (copy(stream, file, expectedBytes) != expectedBytes) throw new IOException("Téléchargement incomplet.");
            }
            if (!MessageDigest.isEqual(expectedDigest.getBytes(StandardCharsets.US_ASCII),
                ("sha256:" + hex(digest.digest())).getBytes(StandardCharsets.US_ASCII)))
                throw new IOException("L’empreinte de l’APK téléchargé est incorrecte.");
            return true;
        } finally {
            if (streamRequest != assetRequest) streamRequest.disconnect();
            assetRequest.disconnect();
        }
    }

    static long copy(InputStream source, OutputStream output, long limit) throws IOException {
        if (source == null) throw new IOException("Fichier inaccessible.");
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        for (int count; (count = source.read(buffer)) != -1;) {
            total += count;
            if (total > limit) throw new IOException("Fichier plus volumineux que prévu.");
            output.write(buffer, 0, count);
        }
        return total;
    }

    private static String hex(byte[] bytes) {
        var result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format(Locale.ROOT, "%02x", value & 255));
        return result.toString();
    }
}
