package fr.mxrp.host;

import org.json.*;
import java.io.*;
import java.util.Set;

final class CommandAccess {
    private static final Set<String> STAFF_NAMES = Set.of("Owner", "Staff", "Staff MXB", "Staff boutique");
    private final File directory;

    CommandAccess(File directory) { this.directory = directory; }

    private File file(String guild) { return new File(directory, "command-access-" + Discord.id(guild) + ".json"); }

    JSONObject read(String guild) throws IOException, JSONException {
        File policy = file(guild);
        return policy.isFile() ? new JSONObject(Compat.readText(policy)) : new JSONObject();
    }

    private void write(String guild, JSONObject policy) throws IOException {
        Compat.replace(file(guild), policy.toString());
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
