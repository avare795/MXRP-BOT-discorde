package fr.mxrp.host;

import java.util.regex.Pattern;

final class BotToken {
    private static final Pattern WRAPPER = Pattern.compile("(?i)^authorization\\s*:\\s*|^bot\\s+");
    private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+");

    static String fromClipboard(String input) {
        String token = input.replace("\ufeff", "").replace("\u200b", "").trim();
        for (int i = 0; i < 3; i++) {
            if (token.length() >= 2 && ("\"'`“".indexOf(token.charAt(0)) >= 0) &&
                matchesClosing(token.charAt(0), token.charAt(token.length() - 1))) {
                token = token.substring(1, token.length() - 1).trim();
            }
            token = WRAPPER.matcher(token).replaceFirst("").trim();
        }
        token = token.replaceAll("\\s+", "");
        if (token.length() < 30 || token.length() > 200 || !TOKEN.matcher(token).matches()) {
            throw new IllegalArgumentException("Copie le jeton depuis l’onglet Bot du portail Discord. Un identifiant ou un secret client ne permet pas de connecter le bot.");
        }
        return token;
    }

    static void requireSameBot(String verifiedId, String storedToken, String newId) {
        String expected = verifiedId;
        if (expected.isEmpty()) {
            int separator = storedToken.indexOf('.');
            if (separator > 0) {
                try {
                    byte[] decoded = android.util.Base64.decode(storedToken.substring(0, separator), android.util.Base64.URL_SAFE);
                    expected = new String(decoded, java.nio.charset.StandardCharsets.US_ASCII);
                } catch (IllegalArgumentException ignored) {}
            }
        }
        if (!expected.matches("[0-9]{16,22}") || !expected.equals(newId))
            throw new IllegalArgumentException("Ce jeton ne correspond pas au bot enregistré. Utilise Ajouter un bot pour une autre application Discord.");
    }

    private static boolean matchesClosing(char open, char close) {
        return open == close || open == '“' && close == '”';
    }
}
