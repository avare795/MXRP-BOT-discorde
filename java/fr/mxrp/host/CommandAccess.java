package fr.mxrp.host;

import org.json.*;
import java.io.IOException;
import java.nio.file.*;
import java.util.Set;

final class CommandAccess {
    private static final Set<String> STAFF_NAMES = Set.of("Owner", "Staff", "Staff MXB", "Staff boutique");
    private final Path directory;

    CommandAccess(Path directory) { this.directory = directory; }

    private Path file(String guild) { return directory.resolve("command-access-" + Discord.id(guild) + ".json"); }

    JSONObject read(String guild) throws IOException, JSONException {
        try { return new JSONObject(new String(Files.readAllBytes(file(guild)), java.nio.charset.StandardCharsets.UTF_8)); }
        catch (NoSuchFileException absent) { return new JSONObject(); }
    }

    private void write(String guild, JSONObject policy) throws IOException {
        Files.createDirectories(directory);
        var temporary = Files.createTempFile(directory, "command-access-", ".tmp");
        try {
            Files.write(temporary, policy.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            Files.move(temporary, file(guild), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally { Files.deleteIfExists(temporary); }
    }

    synchronized void setStaff(String guild, String staff) throws Exception {
        var policy = read(guild);
        if (!policy.optString("staff").equals(staff)) write(guild, policy.put("staff", staff));
    }

    static boolean allows(String guild, String staff, JSONArray assigned, JSONArray roles) {
        for (int i = 0; i < roles.length(); i++) {
            var role = roles.optJSONObject(i);
            String id = role.optString("id");
            if (id.equals(guild) || (!id.equals(staff) && !STAFF_NAMES.contains(role.optString("name")))) continue;
            for (int j = 0; j < assigned.length(); j++)
                if (id.equals(assigned.optString(j))) return true;
        }
        return false;
    }
}
