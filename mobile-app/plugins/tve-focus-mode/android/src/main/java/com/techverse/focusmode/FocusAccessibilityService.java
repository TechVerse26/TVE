package com.techverse.focusmode;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityManager;
import android.widget.Toast;

import java.util.List;

/**
 * The blocker. Android tells it, and nothing else, which window came to the front (the app's package name and window class — it is not
 * allowed to read any screen content, see res/xml/tvf_accessibility_service.xml). When that app is one the student chose, and a study session
 * is running, and the app isn't protected, the "Time to Focus!" screen is put in front of it.
 *
 * What it does not do: read, record or send anything from other apps; stop the student from switching the permission off in Settings
 * (Settings is never blocked); or block anything while Focus Mode is off, no app is chosen, automation is off, or no session is running.
 */
public class FocusAccessibilityService extends AccessibilityService implements FocusEngine.Listener {
    private static final String TAG = FocusEngine.TAG;

    /** If the blocking screen has not appeared this long after it was requested, the student is sent to the home screen instead. */
    private static final long FALLBACK_MS = 1200L;
    /** Window events for one app often come in bursts; this is the least time between two blocking screens for the same app. */
    private static final long DEBOUNCE_MS = 300L;

    private static volatile FocusAccessibilityService running;

    /** True from the moment Android connects the service until it is switched off or stopped. */
    static boolean isRunning() {
        return running != null;
    }

    /** The block screen calls this once it is really on screen, so the "go home instead" fallback is cancelled. */
    static void blockScreenShown() {
        FocusAccessibilityService s = running;
        if (s != null) s.main.removeCallbacks(s.fallback);
    }

    /**
     * Is the service switched on in Android's Accessibility settings? Answered from Android's own records (the enabled-services list and
     * the setting behind it), never from our own flags — the status the app shows must not claim more than Android confirms.
     */
    static boolean isEnabledInSettings(Context context) {
        ComponentName me = new ComponentName(context, FocusAccessibilityService.class);
        try {
            AccessibilityManager am = (AccessibilityManager) context.getSystemService(Context.ACCESSIBILITY_SERVICE);
            if (am != null) {
                List<AccessibilityServiceInfo> on = am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK);
                if (on != null) {
                    for (AccessibilityServiceInfo info : on) {
                        ServiceInfo si = info.getResolveInfo() == null ? null : info.getResolveInfo().serviceInfo;
                        if (si != null && me.getPackageName().equals(si.packageName) && me.getClassName().equals(si.name)) return true;
                    }
                }
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "accessibility manager not readable", e);
        }
        try {
            String flat = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (flat != null) {
                for (String part : flat.split(":")) {
                    ComponentName c = ComponentName.unflattenFromString(part.trim());
                    if (me.equals(c)) return true;
                }
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "accessibility setting not readable", e);
        }
        return false;
    }

    // ---------------------------------------------------------------------------------------------------------- instance
    private final Handler main = new Handler(Looper.getMainLooper());
    private FocusEngine engine;
    /** The last real app seen in front (not the notification shade, a keyboard or a system dialog). */
    private String foreground;
    private String lastBlockedPackage;
    private long lastBlockAt;
    private boolean receiversOn;

    private final Runnable fallback = new Runnable() {
        @Override
        public void run() {
            sendHome();
        }
    };

    private final BroadcastReceiver clockReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent == null ? null : intent.getAction();
            if (action == null || engine == null) return;
            if (Intent.ACTION_TIMEZONE_CHANGED.equals(action)) engine.timeZoneChanged();
            else engine.refresh();                                              // clock set, date changed, screen on, unlocked
            if (Intent.ACTION_SCREEN_ON.equals(action) || Intent.ACTION_USER_PRESENT.equals(action)) recheckForeground();
        }
    };

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        engine = FocusEngine.get(this);
        running = this;
        engine.addListener(this);
        registerClockReceivers();
        engine.start();
        Log.i(TAG, "Focus Mode service connected");
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || engine == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence name = event.getPackageName();
        if (name == null) return;
        String pkg = name.toString();
        if (FocusPolicy.isOverlay(pkg, engine.keyboards())) return;           // notification shade, keyboards, system dialogs: not "the app in front"
        foreground = pkg;
        maybeBlock(pkg);
    }

    @Override
    public void onInterrupt() {
        // nothing to interrupt: the service gives no feedback of its own
    }

    @Override
    public boolean onUnbind(Intent intent) {
        shutDown();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        shutDown();
        super.onDestroy();
    }

    private void shutDown() {
        if (running == this) running = null;
        main.removeCallbacks(fallback);
        if (engine != null) {
            engine.removeListener(this);
            engine.stop();
        }
        if (receiversOn) {
            try {
                unregisterReceiver(clockReceiver);
            } catch (RuntimeException ignored) {
                // already gone
            }
            receiversOn = false;
        }
    }

    private void registerClockReceivers() {
        if (receiversOn) return;
        IntentFilter f = new IntentFilter();
        f.addAction(Intent.ACTION_SCREEN_ON);
        f.addAction(Intent.ACTION_USER_PRESENT);
        f.addAction(Intent.ACTION_TIME_CHANGED);
        f.addAction(Intent.ACTION_TIMEZONE_CHANGED);
        f.addAction(Intent.ACTION_DATE_CHANGED);
        // All five are broadcasts that only the system can send. Android 13+ lets a receiver say it is not open to other apps, and Android 14+
        // insists on that for receivers that are not purely for system broadcasts, so it is stated outright where the flag exists.
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(clockReceiver, f, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(clockReceiver, f);
        receiversOn = true;
    }

    // ---------------------------------------------------------------------------------------------------------- blocking
    /** A session just started (or the screen came back on): an app that was already in front is covered at once. */
    @Override
    public void onDecisionChanged(FocusPolicy.Decision decision) {
        if (decision.active) {
            if (foreground != null) maybeBlock(foreground);
        } else {
            main.removeCallbacks(fallback);                                         // the session is over: no "go home" for a block that is no longer needed
        }
    }

    private void recheckForeground() {
        if (foreground != null && engine.decide().active) maybeBlock(foreground);
    }

    /** The whole rule, in one place: chosen by the student, a session is running, and not protected. */
    private void maybeBlock(String pkg) {
        FocusPolicy.Snapshot snap = engine.snapshot();
        if (!snap.blocked.contains(pkg)) return;                                   // cheap check first: most apps are not chosen
        FocusPolicy.Decision d = engine.decide();
        if (!FocusPolicy.shouldBlock(snap, d, pkg, getPackageName(), engine.dynamicProtected())) return;
        long now = SystemClock.elapsedRealtime();
        if (pkg.equals(lastBlockedPackage) && now - lastBlockAt < DEBOUNCE_MS) return;
        lastBlockedPackage = pkg;
        lastBlockAt = now;
        showBlockScreen(pkg, d);
    }

    private void showBlockScreen(String pkg, FocusPolicy.Decision d) {
        try {
            startActivity(BlockActivity.intentFor(this, pkg));
        } catch (RuntimeException e) {                                              // Android refused to start it from the background
            Log.w(TAG, "block screen could not be started, going home instead", e);
            sendHome();
            return;
        }
        main.removeCallbacks(fallback);
        main.postDelayed(fallback, FALLBACK_MS);                                   // cancelled by BlockActivity.onStart via blockScreenShown()
    }

    /** Plan B: the block screen could not be shown, so the chosen app is at least taken off the screen. */
    private void sendHome() {
        FocusPolicy.Decision d = engine.decide();
        if (!d.active) return;
        performGlobalAction(GLOBAL_ACTION_HOME);
        Toast.makeText(getApplicationContext(), "Focus Mode: this app is blocked until " + FocusPolicy.formatTime(d.endsAtMin) + ".", Toast.LENGTH_LONG).show();
    }
}
