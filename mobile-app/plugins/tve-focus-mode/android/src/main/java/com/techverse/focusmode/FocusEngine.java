package com.techverse.focusmode;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.telecom.TelecomManager;
import android.util.Log;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The state of Focus Mode inside the phone: the plan the app handed over (kept on disk, so it survives a restart of the app, the phone, or
 * the process), the clock that decides "is a study session running?", and the timer that wakes the blocker at the next start or end.
 *
 * One instance per process. The monitor service, the blocking screen and the Capacitor plugin all talk to it. It never looks at what
 * other apps show — the only inputs are the plan and the clock (the monitor service adds the name of the app that came to the front).
 */
final class FocusEngine {
    static final String TAG = "TveFocus";

    /** Told (on the main thread) whenever "is Focus active, for what, until when" changes. */
    interface Listener {
        void onDecisionChanged(FocusPolicy.Decision decision);
    }

    private static final long PROTECTION_TTL_MS = 60_000L;

    private static FocusEngine instance;

    static synchronized FocusEngine get(Context any) {
        if (instance == null) instance = new FocusEngine(any.getApplicationContext());
        return instance;
    }

    private final Context app;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final CopyOnWriteArrayList<Listener> listeners = new CopyOnWriteArrayList<Listener>();

    /** Guards the plan, the decision last announced and the timer state. */
    private final Object lock = new Object();
    private FocusPolicy.Snapshot snapshot = FocusPolicy.Snapshot.EMPTY;
    private String planText = "";
    private FocusPolicy.Decision announced = FocusPolicy.NOT_ACTIVE;
    private boolean started;

    /** Guards the cached list of apps that are protected because of what the phone has installed. */
    private final Object protectionLock = new Object();
    private Set<String> dynamicProtected = Collections.emptySet();
    private Set<String> keyboards = Collections.emptySet();
    private long protectionAt = -1;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            refresh();
        }
    };

    private FocusEngine(Context app) {
        this.app = app;
        loadPlan();
    }

    // ---------------------------------------------------------------------------------------------------------- listeners
    void addListener(Listener l) {
        if (l != null && !listeners.contains(l)) listeners.add(l);
    }

    void removeListener(Listener l) {
        listeners.remove(l);
    }

    private void announce(final FocusPolicy.Decision d) {
        main.post(new Runnable() {
            @Override
            public void run() {
                for (Listener l : listeners) {
                    try {
                        l.onDecisionChanged(d);
                    } catch (RuntimeException e) {
                        Log.w(TAG, "listener failed", e);                  // one broken listener must not stop the others
                    }
                }
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- the plan
    private File planFile() {
        return new File(new File(app.getNoBackupFilesDir(), "tve-focus"), "plan.json");   // not part of any backup; removed with the app
    }

    private void loadPlan() {
        File f = planFile();
        if (!f.isFile()) return;
        String text = readText(f);
        FocusPolicy.Snapshot s = text == null ? null : SnapshotCodec.parse(text);
        if (s == null) {                                                         // unreadable or damaged: start from nothing rather than guess
            Log.w(TAG, "plan file unreadable, ignoring it");
            //noinspection ResultOfMethodCallIgnored
            f.delete();
            return;
        }
        snapshot = s;
        planText = text;
    }

    /**
     * Replaces the plan. The text is checked and saved to disk first; only then does it become the plan in use.
     * @return false when the text is not a usable plan or could not be saved — the previous plan stays in force.
     */
    boolean setPlan(String json) {
        FocusPolicy.Snapshot s = SnapshotCodec.parse(json);
        if (s == null) return false;
        synchronized (lock) {
            if (!writeText(planFile(), json)) return false;
            snapshot = s;
            planText = json;
        }
        refresh();
        return true;
    }

    /** Forgets the plan (sign-out, or the student cleared the Focus data): nothing is blocked afterwards. */
    void clearPlan() {
        synchronized (lock) {
            snapshot = FocusPolicy.Snapshot.EMPTY;
            planText = "";
            //noinspection ResultOfMethodCallIgnored
            planFile().delete();
        }
        refresh();
    }

    FocusPolicy.Snapshot snapshot() {
        synchronized (lock) {
            return snapshot;
        }
    }

    int ruleCount() {
        return snapshot().rules.size();
    }

    int appCount() {
        return snapshot().blocked.size();
    }

    /** Fingerprint of the plan text held now (see {@link FocusPolicy#fingerprint}); the app compares it with the text it last sent. */
    long fingerprint() {
        synchronized (lock) {
            return FocusPolicy.fingerprint(planText);
        }
    }

    // ---------------------------------------------------------------------------------------------------------- the decision
    /** Is Focus active right now? Answered from the phone's own clock and time zone, every time it is asked. */
    FocusPolicy.Decision decide() {
        FocusPolicy.Snapshot s = snapshot();
        Civil.Moment m = Civil.moment(TimeZone.getDefault(), System.currentTimeMillis());
        return FocusPolicy.evaluate(s, m.day, m.sec);
    }

    /** Looks at the clock now, tells the listeners if the answer changed, and sets the timer for the next look. */
    void refresh() {
        refresh(false);
    }

    /** As {@link #refresh()}; with {@code force} the listeners are told even when the answer is the same as the last time. */
    private void refresh(boolean force) {
        FocusPolicy.Decision d;
        boolean changed;
        synchronized (lock) {
            long nowMs = System.currentTimeMillis();
            Civil.Moment m = Civil.moment(TimeZone.getDefault(), nowMs);
            d = FocusPolicy.evaluate(snapshot, m.day, m.sec);
            changed = !d.sameAs(announced);
            announced = d;
            main.removeCallbacks(tick);
            if (started) main.postDelayed(tick, FocusPolicy.wakeDelayMillis(d.nextChangeSec, nowMs % 1000L));
        }
        if (changed || force) announce(d);
    }

    /** The monitor service is up: from now on the timer runs, and everyone listening is told the current answer (the app learns the service is up). */
    void start() {
        synchronized (lock) {
            started = true;
        }
        refresh(true);
    }

    /** The monitor service went away (a switch was turned off, or the app was stopped): no timer, and any open blocking screen is told to close. */
    void stop() {
        synchronized (lock) {
            started = false;
            main.removeCallbacks(tick);
            announced = FocusPolicy.NOT_ACTIVE;
        }
        announce(FocusPolicy.NOT_ACTIVE);
    }

    /** The phone's time zone changed: the cached default zone is dropped, then the clock is read again. */
    void timeZoneChanged() {
        TimeZone.setDefault(null);
        refresh();
    }

    // ---------------------------------------------------------------------------------------------------------- what is never blocked
    String ownPackage() {
        return app.getPackageName();
    }

    /** Apps that are protected because of this phone: its home screens, Settings, the default dialer, the enabled keyboards. */
    Set<String> dynamicProtected() {
        synchronized (protectionLock) {
            ensureProtection();
            return dynamicProtected;
        }
    }

    /** The enabled keyboards (their windows float over whatever app is in front, so they never count as "the app in front"). */
    Set<String> keyboards() {
        synchronized (protectionLock) {
            ensureProtection();
            return keyboards;
        }
    }

    private void ensureProtection() {
        long t = SystemClock.elapsedRealtime();
        if (protectionAt >= 0 && t - protectionAt < PROTECTION_TTL_MS) return;
        Set<String> prot = new HashSet<String>();
        Set<String> kb = new HashSet<String>();
        PackageManager pm = app.getPackageManager();

        try {                                                                    // home screens (every installed one, and the default)
            Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            for (ResolveInfo ri : pm.queryIntentActivities(home, 0)) {
                if (ri.activityInfo != null && ri.activityInfo.packageName != null) prot.add(ri.activityInfo.packageName);
            }
            ResolveInfo def = pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY);
            if (def != null && def.activityInfo != null && def.activityInfo.packageName != null) prot.add(def.activityInfo.packageName);
        } catch (RuntimeException e) {
            Log.w(TAG, "home screens not readable", e);
        }
        try {                                                                    // Settings: the permission must always be easy to switch off
            for (ResolveInfo ri : pm.queryIntentActivities(new Intent(Settings.ACTION_SETTINGS), 0)) {
                if (ri.activityInfo != null && ri.activityInfo.packageName != null) prot.add(ri.activityInfo.packageName);
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "settings not readable", e);
        }
        try {                                                                    // the phone app: calls, and with it emergency calls
            TelecomManager tm = (TelecomManager) app.getSystemService(Context.TELECOM_SERVICE);
            String dialer = tm == null ? null : tm.getDefaultDialerPackage();
            if (dialer != null) prot.add(dialer);
        } catch (RuntimeException e) {
            Log.w(TAG, "dialer not readable", e);
        }
        try {                                                                    // keyboards
            InputMethodManager imm = (InputMethodManager) app.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                for (InputMethodInfo info : imm.getEnabledInputMethodList()) {
                    prot.add(info.getPackageName());
                    kb.add(info.getPackageName());
                }
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "keyboards not readable", e);
        }
        dynamicProtected = prot;
        keyboards = kb;
        protectionAt = t;
    }

    // ---------------------------------------------------------------------------------------------------------- files
    private static String readText(File f) {
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > SnapshotCodec.MAX_CHARS * 4) return null;       // far larger than any real plan
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (IOException ignored) {
                    // nothing to do
                }
            }
        }
    }

    /** Write to a temporary file, flush it to disk, then rename over the old one: a power cut leaves either the old plan or the new one. */
    private static boolean writeText(File target, String text) {
        File dir = target.getParentFile();
        if (dir == null || (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory())) return false;
        File tmp = new File(dir, target.getName() + ".tmp");
        FileOutputStream out = null;
        boolean ok = false;
        try {
            out = new FileOutputStream(tmp);
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
            out.close();
            out = null;
            ok = tmp.renameTo(target);
        } catch (IOException e) {
            Log.w(TAG, "plan not saved", e);
        } finally {
            if (out != null) {
                try {
                    out.close();
                } catch (IOException ignored) {
                    // nothing to do
                }
            }
            if (!ok) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }
        return ok;
    }
}
