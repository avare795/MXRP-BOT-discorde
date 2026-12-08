package fr.mxrp.host;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.math.BigInteger;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.Date;
import javax.net.ssl.*;
import javax.security.auth.x500.X500Principal;

final class LocalTls {
    private static final String ALIAS = "mxrp-local-dashboard-1";
    final SSLServerSocketFactory sockets;
    final String fingerprint;

    LocalTls() throws GeneralSecurityException, java.io.IOException {
        KeyStore android = KeyStore.getInstance("AndroidKeyStore");
        android.load(null);
        if (!android.containsAlias(ALIAS)) {
            var generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_PKCS1)
                .setCertificateSubject(new X500Principal("CN=MXRP Host local"))
                .setCertificateSerialNumber(new BigInteger(128, new SecureRandom()).add(BigInteger.ONE))
                .setCertificateNotBefore(new Date(System.currentTimeMillis() - 86400000L))
                .setCertificateNotAfter(new Date(System.currentTimeMillis() + 315360000000L))
                .build());
            generator.generateKeyPair();
        }
        var certificate = (X509Certificate) android.getCertificate(ALIAS);
        certificate.verify(certificate.getPublicKey());
        var privateKey = (PrivateKey) android.getKey(ALIAS, null);
        X509KeyManager manager = new X509KeyManager() {
            @Override public String[] getClientAliases(String type, Principal[] issuers) { return null; }
            @Override public String chooseClientAlias(String[] types, Principal[] issuers, java.net.Socket socket) { return null; }
            @Override public String[] getServerAliases(String type, Principal[] issuers) {
                return "RSA".equals(type) ? new String[]{ALIAS} : null;
            }
            @Override public String chooseServerAlias(String type, Principal[] issuers, java.net.Socket socket) {
                return "RSA".equals(type) ? ALIAS : null;
            }
            @Override public X509Certificate[] getCertificateChain(String alias) {
                return ALIAS.equals(alias) ? new X509Certificate[]{certificate} : null;
            }
            @Override public PrivateKey getPrivateKey(String alias) { return ALIAS.equals(alias) ? privateKey : null; }
        };
        var ssl = SSLContext.getInstance("TLS");
        ssl.init(new KeyManager[]{manager}, null, null);
        sockets = ssl.getServerSocketFactory();
        var digest = MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
        var encoded = new StringBuilder();
        for (byte value : digest) {
            if (encoded.length() != 0) encoded.append(':');
            encoded.append(String.format(java.util.Locale.ROOT, "%02X", value & 255));
        }
        fingerprint = encoded.toString();
    }
}
