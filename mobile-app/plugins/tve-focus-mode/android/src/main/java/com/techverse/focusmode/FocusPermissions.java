package com.techverse.focusmode;

import android.app.AppOpsManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import android.util.Log;

/**
 * What Android itself says about the access Focus Mode needs. Every answer is read from Android at the moment it is asked — never remembered,
 * never assumed — because the status the app shows must not claim more than Android confirms.
 *
 * Two switches are needed to block an app. Both are special-access pages in Android Settings that the student turns on by hand:
 *   • "Usage access"            lets the app learn which app is in front (the app's name only — no screen content, no messages);
 *   • "Display over other apps" lets the app put the "Time to Focus!" screen in front of that app.
 * Notifications are optional: without them blocking still works and only the "Focus Mode is on" notice stays hidden.
 */
final class FocusPermissions {
    private static final String TAG = FocusEngine.TAG;

    private FocusPermissions() {}

    /** "Usage access" is on for this app. */
    static boolean usageAccess(Context context) {
        try {
            AppOpsManager ops = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
            if (ops == null) return false;
            String pkg = context.getPackageName();
            int mode = Build.VERSION.SDK_INT >= 29
                ? ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), pkg)
                : ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), pkg);
            if (mode == AppOpsManager.MODE_DEFAULT) {                              // "no explicit choice": the manifest permission decides
                return context.checkSelfPermission("android.permission.PACKAGE_USAGE_STATS") == PackageManager.PERMISSION_GRANTED;
            }
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (RuntimeException e) {
            Log.w(TAG, "usage access not readable", e);
            return false;
        }
    }

    /** "Display over other apps" is on for this app. */
    static boolean overlay(Context context) {
        try {
            return Settings.canDrawOverlays(context);
        } catch (RuntimeException e) {
            Log.w(TAG, "overlay access not readable", e);
            return false;
        }
    }

    /** Notifications are on for this app (the "Focus Mode is on" notice can be seen). Optional. */
    static boolean notifications(Context context) {
        if (Build.VERSION.SDK_INT < 24) return true;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            return nm == null || nm.areNotificationsEnabled();
        } catch (RuntimeException e) {
            Log.w(TAG, "notification setting not readable", e);
            return true;
        }
    }

    /** Everything blocking needs (the notification is not part of it). */
    static boolean required(Context context) {
        return usageAccess(context) && overlay(context);
    }
}
