package com.techverse.focusmode;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Starts the blocker again after the phone was restarted or the app was updated (Android stops every service in both cases). It does
 * nothing unless the student has chosen apps and both switches are still on — {@link FocusMonitorService#sync} decides that.
 */
public class FocusBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            FocusMonitorService.sync(context);
        }
    }
}
