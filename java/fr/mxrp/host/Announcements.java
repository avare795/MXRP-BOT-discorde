package fr.mxrp.host;

import org.json.*;
import java.io.IOException;
import okhttp3.*;
import java.util.*;
import java.util.regex.Pattern;

final class Announcements {
    private static final Set<Integer> TYPES = new HashSet<>(Arrays.asList(0, 5, 10, 11, 12));
    private static final Pattern LINK = Pattern.compile("https://(?:(?:ptb|canary)\\.)?discord(?:app)?\\.com/channels/([0-9]{16,22})/([0-9]{16,22})/([0-9]{16,22})/?");
    private final Discord bot;
    Announcements(Discord bot) { this.bot = bot; }

    Object get(String route) throws Exception {
        if (route.equals("serveurs")) return bot.token.isEmpty() ? Discord.array() : bot.guilds().getJSONArray("guilds");
        String[] parts = route.split("/", 2);
        if (parts.length != 2) throw new IllegalArgumentException("Choisis un serveur Discord.");
        String guild = Discord.id(parts[1]);
        String root = "/guilds/" + guild;
        if (parts[0].equals("salons")) {
            var list = (JSONArray)bot.rest("GET", root + "/channels", null);
            var parents = new HashMap<String, String>();
            for (int i = 0; i < list.length(); i++) {
                var channel = list.getJSONObject(i);
                parents.put(channel.getString("id"), channel.getString("name"));
            }
            var output = new ArrayList<JSONObject>();
            appendChannels(output, parents, list);
            try {
                var threads = (JSONObject)bot.rest("GET", root + "/threads/active", null);
                appendChannels(output, parents, threads.getJSONArray("threads"));
            } catch (Discord.Error error) {
                if (error.code != 403 && error.code != 404) throw error;
            }
            output.sort(Comparator.comparing((JSONObject item) -> item.optString("category"), String.CASE_INSENSITIVE_ORDER)
                .thenComparing(item -> item.optString("name"), String.CASE_INSENSITIVE_ORDER));
            return new JSONArray(output);
        }
        if (!parts[0].equals("roles") && !parts[0].equals("emojis")) throw new IllegalArgumentException("Option inconnue.");
        var list = (JSONArray)bot.rest("GET", root + "/" + parts[0], null);
        var output = Discord.array();
        for (int i = 0; i < list.length(); i++) {
            var item = list.getJSONObject(i);
            if (!item.optString("id").equals(guild) && item.optBoolean("available", true))
                output.put(Discord.obj("id", item.getString("id"), "name", item.getString("name"),
                    "animated", item.optBoolean("animated")));
        }
        return output;
    }
    private void appendChannels(List<JSONObject> output, Map<String, String> parents, JSONArray list) throws JSONException {
        for (int i = 0; i < list.length(); i++) {
            var item = list.getJSONObject(i);
            int type = item.getInt("type");
            if (TYPES.contains(type)) output.add(Discord.obj("id", item.getString("id"), "name", item.getString("name"),
                "category", parents.getOrDefault(item.optString("parent_id"), ""), "thread", type >= 10, "type", type));
        }
    }
    private void target(String guild, String channel) throws Exception {
        var info = (JSONObject)bot.rest("GET", "/channels/" + channel, null);
        if (!guild.equals(info.optString("guild_id")) || !TYPES.contains(info.optInt("type")))
            throw new IllegalArgumentException("Ce salon ne correspond pas au serveur sélectionné.");
    }
    private JSONObject mentions(JSONObject selected, String guild, String content) throws Exception {
        boolean everyone = selected.optBoolean("everyone") && Pattern.compile("(?<!\\w)@everyone\\b").matcher(content).find();
        var result = Discord.obj("parse", everyone ? Discord.array("everyone") : Discord.array());
        for (String key : new String[]{"roles", "users"}) {
            var values = selected.optJSONArray(key);
            var permitted = new LinkedHashSet<String>();
            if (values != null) {
                if (values.length() > 25) throw new IllegalArgumentException("Maximum de 25 rôles et 25 personnes.");
                for (int i = 0; i < values.length(); i++) {
                    String id = Discord.id(values.getString(i));
                    if (guild.equals(id)) throw new IllegalArgumentException("Utilise l’option @everyone pour le serveur.");
                    if (content.contains("<@" + (key.equals("roles") ? "&" : "") + id + ">")) permitted.add(id);
                }
            }
            result.put(key, new JSONArray(permitted));
        }
        return result;
    }
    JSONObject publish(JSONObject body) throws Exception {
        String guild = Discord.id(body.getString("guild"));
        String channel = Discord.id(body.getString("channel"));
        String nonce = body.getString("nonce");
        String content = body.optString("message").trim();
        boolean attachment = !body.isNull("image");
        if (!nonce.matches("[a-f0-9]{24}")) throw new IllegalArgumentException("Identifiant d’annonce invalide.");
        if (content.isEmpty() && !attachment) throw new IllegalArgumentException("Ajoute du texte ou une image.");
        var selected = body.optJSONObject("mentions");
        var mentions = mentions(selected == null ? new JSONObject() : selected, guild, content);
        if (mentions.getJSONArray("parse").length() > 0) content = content.replace("@here", "@\u200bhere");
        if (content.length() > 2000) throw new IllegalArgumentException("Le texte est limité à 2 000 caractères.");
        target(guild, channel);
        var payload = Discord.obj("allowed_mentions", mentions, "nonce", nonce, "enforce_nonce", true);
        if (!content.isEmpty()) payload.put("content", content);
        String path = "/channels/" + channel + "/messages";
        JSONObject message;
        if (attachment) {
            String encoded = body.getString("image");
            if (encoded.length() > 11184812) throw new IllegalArgumentException("Image limitée à 8 Mo.");
            byte[] data = android.util.Base64.decode(encoded, android.util.Base64.DEFAULT);
            if (data.length > 8 * 1024 * 1024) throw new IllegalArgumentException("Image limitée à 8 Mo.");
            String image = imageType(data);
            String filename = "annonce." + image.replace("jpeg", "jpg");
            payload.put("attachments", Discord.array(Discord.obj("id", 0, "filename", filename)));
            var form = new MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("payload_json", payload.toString())
                .addFormDataPart("files[0]", filename, RequestBody.create(MediaType.parse("image/" + image), data)).build();
            message = bot.attachment(path, form);
        } else message = (JSONObject)bot.rest("POST", path, payload);
        if (!channel.equals(message.optString("channel_id"))) throw new IOException("Discord n’a pas confirmé le salon.");
        var result = Discord.obj("url", "https://discord.com/channels/" + guild + "/" + channel + "/" + Discord.id(message.getString("id")));
        var confirmedUsers = new HashSet<String>();
        var users = message.optJSONArray("mentions");
        for (int i = 0; users != null && i < users.length(); i++) confirmedUsers.add(users.getJSONObject(i).getString("id"));
        var confirmedRoles = new HashSet<String>();
        var roles = message.optJSONArray("mention_roles");
        for (int i = 0; roles != null && i < roles.length(); i++) confirmedRoles.add(roles.getString(i));
        if (mentions.getJSONArray("parse").length() > 0 && !message.optBoolean("mention_everyone") ||
            !contains(confirmedUsers, mentions.getJSONArray("users")) || !contains(confirmedRoles, mentions.getJSONArray("roles")))
            result.put("warning", "Discord a publié le message sans confirmer toutes les mentions.");
        return result;
    }
    private boolean contains(Set<String> values, JSONArray expected) throws JSONException {
        for (int i = 0; i < expected.length(); i++) if (!values.contains(expected.getString(i))) return false;
        return true;
    }
    private String imageType(byte[] bytes) {
        if (bytes.length >= 12) {
            var first = new String(bytes, 0, 12, java.nio.charset.StandardCharsets.ISO_8859_1);
            if (first.startsWith("\u0089PNG\r\n\u001a\n")) return "png";
            if (first.startsWith("\u00ff\u00d8\u00ff")) return "jpeg";
            if (first.startsWith("GIF87a") || first.startsWith("GIF89a")) return "gif";
            if (first.startsWith("RIFF") && first.endsWith("WEBP")) return "webp";
        }
        throw new IllegalArgumentException("Formats acceptés : PNG, JPEG, GIF et WebP.");
    }
    JSONObject edit(JSONObject body) throws Exception {
        var match = LINK.matcher(body.getString("url").trim());
        if (!match.matches()) throw new IllegalArgumentException("Colle le lien Discord du message.");
        String guild = match.group(1), channel = match.group(2), id = match.group(3);
        target(guild, channel);
        String path = "/channels/" + channel + "/messages/" + id;
        var original = (JSONObject)bot.rest("GET", path, null);
        var user = (JSONObject)bot.rest("GET", "/users/@me", null);
        if (!original.getJSONObject("author").getString("id").equals(user.getString("id")) || !original.isNull("webhook_id"))
            throw new IllegalArgumentException("Seuls les messages envoyés par ce bot sont modifiables.");
        if (length(original, "components") > 0) throw new IllegalArgumentException("Modifie ce panneau dans sa rubrique.");
        if (body.has("message")) {
            String content = body.getString("message").trim();
            if (content.length() > 2000 || content.isEmpty() && length(original, "attachments") + length(original, "embeds") == 0)
                throw new IllegalArgumentException("Écris un message de 2 000 caractères maximum ou conserve un fichier.");
            original = (JSONObject)bot.rest("PATCH", path, Discord.obj("content", content, "allowed_mentions", Discord.obj("parse", Discord.array())));
        }
        return Discord.obj("url", "https://discord.com/channels/" + guild + "/" + channel + "/" + id,
            "message", original.optString("content"), "attachments", length(original, "attachments"));
    }
    private int length(JSONObject body, String key) {
        var array = body.optJSONArray(key);
        return array == null ? 0 : array.length();
    }
}
