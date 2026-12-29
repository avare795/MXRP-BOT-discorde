package fr.mxrp.host;

import org.json.*;

final class ModerationPanel {
    static final String PREFIX = "mxrp-staff:";

    enum Action {
        WARN("avertir", "Avertir", "⚠️", 1L << 40),
        TIMEOUT("timeout", "Mettre en timeout", "⏳", 1L << 40),
        UNTIMEOUT("lever-timeout", "Lever le timeout", "🔊", 1L << 40),
        KICK("expulser", "Expulser", "👢", 2),
        BAN("bannir", "Bannir", "⛔", 4),
        UNBAN("debannir", "Débannir", "🔓", 4),
        CLEAN("nettoyer", "Nettoyer des messages", "🧹", 8192);

        final String key, label, emoji;
        final long permission;

        Action(String key, String label, String emoji, long permission) {
            this.key = key;
            this.label = label;
            this.emoji = emoji;
            this.permission = permission;
        }

        boolean confirmation() { return this == KICK || this == BAN || this == CLEAN; }

        static Action from(String id) {
            for (Action action : values()) if ((PREFIX + action.key).equals(id)) return action;
            throw new IllegalArgumentException("Cette commande du panneau est inconnue.");
        }
    }

    private static JSONObject button(Action action) throws JSONException {
        return Discord.obj("type", 2, "style", action.confirmation() ? 4 : 2,
            "custom_id", PREFIX + action.key, "label", action.label, "emoji", Discord.obj("name", action.emoji));
    }

    private static JSONObject row(JSONObject... components) throws JSONException {
        return Discord.obj("type", 1, "components", new JSONArray(java.util.Arrays.asList(components)));
    }

    static JSONArray buttons(String journalUrl, String ticketUrl) throws JSONException {
        return Discord.array(
            row(button(Action.WARN), button(Action.TIMEOUT), button(Action.UNTIMEOUT)),
            row(button(Action.KICK), button(Action.BAN), button(Action.UNBAN), button(Action.CLEAN)),
            row(Discord.obj("type", 2, "style", 5, "label", "Journal de modération", "url", journalUrl),
                Discord.obj("type", 2, "style", 5, "label", "Panneau de tickets", "url", ticketUrl),
                Discord.obj("type", 2, "style", 1, "label", "Réglages du bot", "custom_id", "mxrp-staff-settings")));
    }

    private static JSONObject label(String text, JSONObject input) throws JSONException {
        return Discord.obj("type", 18, "label", text, "component", input);
    }

    private static JSONObject text(String id, int limit, boolean required) throws JSONException {
        return Discord.obj("type", 4, "custom_id", id, "style", 1, "max_length", limit, "required", required);
    }

    static JSONObject modal(Action action) throws JSONException {
        var fields = Discord.array();
        if (action == Action.CLEAN) {
            fields.put(label("Salon à nettoyer", Discord.obj("type", 8, "custom_id", "salon", "channel_types", Discord.array(0, 5))));
            fields.put(label("Nombre de messages récents (1 à 100)", text("nombre", 3, true)));
        } else {
            var target = action == Action.UNBAN ? text("membre", 22, true) : Discord.obj("type", 5, "custom_id", "membre");
            fields.put(label(action == Action.UNBAN ? "Identifiant Discord du membre banni" : "Membre concerné", target));
            if (action == Action.TIMEOUT) fields.put(label("Durée en minutes (1 à 40 320)", text("minutes", 5, true)));
            fields.put(label("Motif pour le journal", text("motif", 250, false)));
        }
        if (action.confirmation()) fields.put(label("Écris OUI pour confirmer", text("confirmation", 3, true)));
        return Discord.obj("custom_id", PREFIX + action.key, "title", action.label, "components", fields);
    }

    static JSONObject fields(JSONObject submission) throws JSONException {
        var fields = new JSONObject();
        var components = submission.getJSONArray("components");
        for (int i = 0; i < components.length(); i++) {
            var component = components.getJSONObject(i).getJSONObject("component");
            var values = component.optJSONArray("values");
            fields.put(component.getString("custom_id"),
                (values == null ? component.optString("value") : values.optString(0)).trim());
        }
        return fields;
    }

    static int number(JSONObject fields, String key) {
        try { return Integer.parseInt(fields.optString(key)); }
        catch (NumberFormatException error) { throw new IllegalArgumentException("Saisis un nombre entier valide."); }
    }
}

