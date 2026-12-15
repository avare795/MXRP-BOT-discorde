package fr.mxrp.host;

import android.content.*;

public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        var prefs = context.getSharedPreferences("host", Context.MODE_PRIVATE);
        String action = intent.getAction();
        boolean restart = Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || Intent.ACTION_BOOT_COMPLETED.equals(action) && prefs.getBoolean("boot", false);
        if (restart && prefs.getBoolean("running", false))
            context.startForegroundService(new Intent(context, HostService.class));
    }
}
