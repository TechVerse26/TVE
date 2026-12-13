package com.techverse.focusmode;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.widget.Toast;

import java.util.Set;

/**
 * The blocker. A small foreground service (with the "Focus Mode is on" notice) that, only while a study session is running and the screen is
 * on, asks Android every half second which app came to the front. Android answers with the app's package name and the time — nothing else;
 * this service cannot read what an app shows. When that app is one the student chose, and a session is running, and the app isn't protected,
 * the "Time to Focus!" screen (BlockOverlay) is put in front of it, and it goes away again when the student leaves or the session ends.
 *
 * It needs two switches the student turns on in Android Settings — "Usage access" and "Display over other apps" — and nothing else. It is
 * deliberately not an Accessibility Service, a notification listener or an SMS reader: Google Play Protect refuses to install apps from
 * outside the Play Store that ask for those.
 *
 * What it does not do: read, record or send anything from other apps; stop the student from switching a permission off or stopping the service
 * in Settings (Settings is never blocked); or block anything while Focus Mode is off, no app is chosen, automation is off, or no session is
 * running. While nothing needs watching it only waits for the next session start.
 */
public class FocusMonitorService extends Service implements FocusEngine.Listener, BlockOverlay.Callback {
    private static final String TAG = FocusEngine.TAG;

    private static final String CHANNEL_ID = "tve_focus_mode";
    private static final int NOTIFICATION_ID = 4101;

    /** How often "which app is in front?" is asked while a session is running and the screen is on. */
    private static final long POLL_MS = 500L;
    /** How often the service double-checks itself (permissions still on, plan still armed, notice up to date). */
    private static final long WATCHDOG_MS = 20_000L;
    /** The first question looks this far back, to learn which app has been in front since before the service started. */
    private static final long FIRST_LOOKBACK_MS = 12L * 60L * 60L * 1000L;
    /** Each question starts a little before the last one ended, so a record that Android wrote late is not missed. */
    private static final long OVERLAP_MS = 1_500L;
    /** After a start was requested, "starting" is reported this long before it counts as "not running". */
    private static final long START_GRACE_MS = 5_000L;
    /** Two start requests are never closer than this. */
    private static final long START_THROTTLE_MS = 3_000L;
    /** After the student pressed a button on the block screen, the same app is not covered again for this long (Android needs a moment to switch). */
    private static final long LEAVE_GRACE_MS = 1_500L;
    /** If the block screen cannot be drawn, "go home instead" happens at most this often. */
    private static final long FALLBACK_DEBOUNCE_MS = 5_000L;

    private static volatile FocusMonitorService running;
    private static volatile long startRequestedAt;                                    // SystemClock.elapsedRealtime(); 0 = no start pending

    /** True from the moment the service is up and watching until it stops. */
    static boolean isRunning() {
        return running != null;
    }

    /** A start was just requested and has not finished yet (so "not running" would be premature). */
    static boolean isStarting() {
        long at = startRequestedAt;
        return running == null && at != 0 && SystemClock.elapsedRealtime() - at < START_GRACE_MS;
    }

    /**
     * Brings the service in line with the situation: running when an app is chosen and both switches are on, stopped otherwise. Safe to call
     * any time, from any thread; Android only allows a start while the app is in front (or at boot / after an update), and a refused start is
     * simply tried again the next time the app is opened.
     */
    static void sync(Context context) {
        Context app = context.getApplicationContext();
        boolean want;
        try {
            want = FocusEngine.get(app).snapshot().armed() && FocusPermissions.required(app);
        } catch (RuntimeException e) {
            Log.w(TAG, "could not tell whether the monitor is needed", e);
            return;
        }
        if (want) {
            if (running != null) return;
            long now = SystemClock.elapsedRealtime();
            long last = startRequestedAt;
            if (last != 0 && now - last < START_THROTTLE_MS) return;
            startRequestedAt = now;
            try {
                Intent i = new Intent(app, FocusMonitorService.class);
                if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(i);
                else app.startService(i);
            } catch (RuntimeException e) {                                            // not allowed from the background right now
                Log.w(TAG, "monitor service could not be started", e);
                startRequestedAt = 0;
            }
        } else if (running != null || startRequestedAt != 0) {
            startRequestedAt = 0;
            try {
                app.stopService(new Intent(app, FocusMonitorService.class));
            } catch (RuntimeException e) {
                Log.w(TAG, "monitor service could not be stopped", e);
            }
        }
    }

    // ---------------------------------------------------------------------------------------------------------- instance
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ForegroundTracker tracker = new ForegroundTracker();
    private FocusEngine engine;
    private BlockOverlay overlay;
    private Icon smallIcon;

    private boolean begun;
    private boolean receiversOn;
    private boolean pollScheduled;
    private long queriedUpTo;                                                          // end of the last successful question; 0 = ask from the start
    private String leftPackage;
    private long leftUntil;
    private long lastFallbackAt;
    private String noticeKey;

    private final Runnable poller = new Runnable() {
        @Override
        public void run() {
            pollScheduled = false;
            pollOnce();
        }
    };

    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            if (!begun) return;
            if (!wanted()) {                                                            // a switch was turned off, or no app is chosen any more
                stopSelf();
                return;
            }
            engine.refresh();
            if (engine.decide().active && !pollScheduled && isScreenOn()) rescan();      // safety net: the watching must be running
            updateNotice();
            handler.postDelayed(this, WATCHDOG_MS);
        }
    };

    private final BroadcastReceiver clockReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent == null ? null : intent.getAction();
            if (action == null || !begun) return;
            if (Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
                engine.timeZoneChanged();
            } else {
                if (Intent.ACTION_TIME_CHANGED.equals(action)) resetScan();            // Android's records use the old clock
                engine.refresh();                                                       // clock set, date changed, screen on, unlocked
            }
            if (Intent.ACTION_SCREEN_ON.equals(action) || Intent.ACTION_USER_PRESENT.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action)) rescan();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        engine = FocusEngine.get(this);
        overlay = new BlockOverlay(this, this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // A service started with startForegroundService must show its notice within seconds, so this comes first — even if it then stops.
        if (!enterForeground()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!wanted()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        begin();
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        if (running == this) running = null;
        startRequestedAt = 0;
        handler.removeCallbacksAndMessages(null);
        pollScheduled = false;
        if (overlay != null) overlay.hide();
        if (begun) {
            begun = false;
            engine.removeListener(this);
            unregisterClockReceivers();
            engine.stop();
        }
        super.onDestroy();
        Log.i(TAG, "Focus Mode monitor stopped");
    }

    private boolean wanted() {
        return engine.snapshot().armed() && FocusPermissions.required(this);
    }

    private void begin() {
        if (begun) {                                                                    // started again: the plan changed, or the app was opened
            rescan();
            return;
        }
        begun = true;
        running = this;
        engine.addListener(this);
        registerClockReceivers();
        engine.start();                                                                 // the engine's timer; it also tells the app the service is up
        handler.removeCallbacks(watchdog);
        handler.postDelayed(watchdog, WATCHDOG_MS);
        rescan();
        Log.i(TAG, "Focus Mode monitor started");
    }

    // ---------------------------------------------------------------------------------------------------------- the clock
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

    private void unregisterClockReceivers() {
        if (!receiversOn) return;
        try {
            unregisterReceiver(clockReceiver);
        } catch (RuntimeException ignored) {
            // already gone
        }
        receiversOn = false;
    }

    /** A session started or ended (the engine's timer, or the plan changed). */
    @Override
    public void onDecisionChanged(FocusPolicy.Decision decision) {
        if (!begun) return;
        if (decision.active) rescan();                                                  // an app that is already in front is covered at once
        else overlay.hide();                                                            // the session is over: the app underneath is free again
        updateNotice();
    }

    // ---------------------------------------------------------------------------------------------------------- watching
    /** Looks now, then keeps looking every {@link #POLL_MS} while a session runs and the screen is on. */
    private void rescan() {
        if (!begun) return;
        handler.removeCallbacks(poller);
        pollScheduled = true;
        handler.post(poller);
    }

    private void schedulePoll() {
        if (pollScheduled || !begun) return;
        pollScheduled = true;
        handler.postDelayed(poller, POLL_MS);
    }

    private void resetScan() {
        tracker.reset();
        queriedUpTo = 0;
    }

    private void pollOnce() {
        if (!begun) return;
        FocusPolicy.Decision d = engine.decide();
        if (!d.active) {                                                                // no session: nothing is watched, nothing is covered
            overlay.hide();
            return;
        }
        if (!isScreenOn()) return;                                                      // the screen-on broadcast starts the watching again
        readFront();
        applyFront(d);
        schedulePoll();
    }

    /** Asks Android for the "an app came to the front" records since the last question and lets the tracker apply them by their time. */
    private void readFront() {
        long now = System.currentTimeMillis();
        if (queriedUpTo > now) resetScan();                                             // the clock went backwards
        long from = queriedUpTo == 0 ? now - FIRST_LOOKBACK_MS : queriedUpTo - OVERLAP_MS;
        UsageEvents events;
        try {
            UsageStatsManager usm = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return;
            events = usm.queryEvents(from, now);                                        // only the event log: package names and times
        } catch (RuntimeException e) {                                                  // usage access was switched off a moment ago
            Log.w(TAG, "usage events not readable", e);
            return;
        }
        if (events == null) return;
        Set<String> keyboards = engine.keyboards();
        UsageEvents.Event ev = new UsageEvents.Event();
        while (events.hasNextEvent()) {
            events.getNextEvent(ev);
            if (ev.getEventType() != UsageEvents.Event.ACTIVITY_RESUMED) continue;      // only "came to the front"; see ForegroundTracker
            String p = ev.getPackageName();
            tracker.onResumed(p, ev.getTimeStamp(), p != null && FocusPolicy.isOverlay(p, keyboards));
        }
        queriedUpTo = now;
    }

    /** The whole rule, in one place: chosen by the student, a session is running, and not protected. */
    private void applyFront(FocusPolicy.Decision d) {
        String pkg = tracker.current();
        FocusPolicy.Snapshot snap = engine.snapshot();
        boolean block = pkg != null
            && snap.blocked.contains(pkg)                                               // cheap check first: most apps are not chosen
            && FocusPolicy.shouldBlock(snap, d, pkg, getPackageName(), engine.dynamicProtected());
        if (block && pkg.equals(leftPackage) && SystemClock.elapsedRealtime() < leftUntil) block = false;
        if (!block) {
            overlay.hide();
            return;
        }
        if (!overlay.show(false, pkg, d.label, d.endsAtMin)) screenRefused(d);
    }

    /** The student pressed a button (or Back) on the block screen; it is gone, and Android is switching to the home screen or this app. */
    @Override
    public void onLeft(String blockedPackage) {
        leftPackage = blockedPackage;
        leftUntil = SystemClock.elapsedRealtime() + LEAVE_GRACE_MS;
    }

    /** Plan B: the block screen could not be drawn, so the chosen app is at least taken off the screen. */
    private void screenRefused(FocusPolicy.Decision d) {
        long now = SystemClock.elapsedRealtime();
        if (now - lastFallbackAt < FALLBACK_DEBOUNCE_MS) return;
        lastFallbackAt = now;
        BlockOverlay.launchHome(this);
        try {
            Toast.makeText(getApplicationContext(), "Focus Mode: this app is blocked until " + FocusPolicy.formatTime(d.endsAtMin) + ".", Toast.LENGTH_LONG).show();
        } catch (RuntimeException ignored) {
            // a missing toast is not worth more than a log line
        }
    }

    private boolean isScreenOn() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isInteractive();
        } catch (RuntimeException e) {
            return true;
        }
    }

    // ---------------------------------------------------------------------------------------------------------- the notice
    private boolean enterForeground() {
        try {
            createChannel();
            FocusPolicy.Decision d = engine.decide();
            Notification n = buildNotice(d);
            noticeKey = keyOf(d);
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTIFICATION_ID, n);
            return true;
        } catch (RuntimeException e) {                                                  // includes "not allowed to start in the background" (Android 12+)
            Log.w(TAG, "could not become a foreground service", e);
            return false;
        }
    }

    private static String keyOf(FocusPolicy.Decision d) {
        return d.active ? "active:" + d.endsAtMin : "idle";
    }

    /** Keeps the notice in step with the session (changes only when its words change). */
    private void updateNotice() {
        if (!begun) return;
        FocusPolicy.Decision d = engine.decide();
        String key = keyOf(d);
        if (key.equals(noticeKey)) return;
        noticeKey = key;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, buildNotice(d));
        } catch (RuntimeException e) {
            Log.w(TAG, "notice not updated", e);
        }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Focus Mode", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Shows that Focus Mode is on, so you can see that your study sessions are being watched.");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotice(FocusPolicy.Decision d) {
        String title = d.active ? "Focus is active" : "Focus Mode is on";
        String text = d.active
            ? "Blocking your chosen apps until " + FocusPolicy.formatTime(d.endsAtMin) + "."
            : "Waiting for your next study session.";
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_ID) : new Notification.Builder(this);
        b.setSmallIcon(icon())
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setColor(BlockOverlay.ACCENT);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            b.setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        return b.build();
    }

    /** The status-bar symbol (two rings and a dot, white on clear — Android tints it). Drawn here so the service needs no image files. */
    private Icon icon() {
        if (smallIcon == null) {
            int px = 96;
            Bitmap bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(bmp);
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
            p.setColor(Color.WHITE);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(px * 0.09f);
            float mid = px / 2f;
            c.drawCircle(mid, mid, mid * 0.82f, p);
            c.drawCircle(mid, mid, mid * 0.50f, p);
            p.setStyle(Paint.Style.FILL);
            c.drawCircle(mid, mid, mid * 0.16f, p);
            smallIcon = Icon.createWithBitmap(bmp);
        }
        return smallIcon;
    }
}
