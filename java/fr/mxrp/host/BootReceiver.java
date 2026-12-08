package fr.mxrp.host;

import android.content.*;

public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        var prefs = context.getSharedPreferences("host", Context.MODE_PRIVATE);
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) &&
            prefs.getBoolean("boot", false) && prefs.getBoolean("running", false))
            context.startForegroundService(new Intent(context, HostService.class));
    }
}
