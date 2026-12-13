package com.techverse.focusmode;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.TypedValue;
import android.view.ContextThemeWrapper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.TimeZone;

/**
 * The "Time to Focus!" screen. It is a window that Android lets this app draw over other apps ("Display over other apps"), put in front of an
 * app the student chose to block while a study session is running, and taken away again when the session ends or the student leaves.
 * It shows only what the schedule says (the subject, the end time) — nothing from the blocked app.
 *
 * Back and "Go to Home screen" lead to the home screen, never back into the blocked app. "Open Tech Verse Exam" leads to this app.
 * A preview (from Settings) shows the same screen with sample times and blocks nothing.
 *
 * Everything here runs on the main thread. The window needs no image or layout files: every view is built in code.
 */
final class BlockOverlay {
    /** Told when the student left the screen with a button or Back. The screen is already gone when this is called. */
    interface Callback {
        void onLeft(String blockedPackage);
    }

    private static final String TAG = FocusEngine.TAG;

    // The same navy palette as the app's dark theme (src/ui/theme.css), so the screen feels like part of Tech Verse.
    private static final int BG = Color.parseColor("#0B1220");
    private static final int SURFACE = Color.parseColor("#121B2E");
    private static final int LINE = Color.parseColor("#26324F");
    private static final int INK = Color.parseColor("#E8EEFB");
    private static final int INK_2 = Color.parseColor("#C0CCE4");
    private static final int MUTED = Color.parseColor("#93A3C4");
    static final int ACCENT = Color.parseColor("#6A98FF");
    private static final int ACCENT_INK = Color.parseColor("#08142E");

    /** The "time left" line is recalculated this often while the screen is up. */
    private static final long REFRESH_MS = 20_000L;

    private final Context app;
    private final Context themed;
    private final Callback callback;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable refresher = new Runnable() {
        @Override
        public void run() {
            if (root == null) return;
            render();
            handler.postDelayed(this, REFRESH_MS);
        }
    };

    /** Non-null exactly while the window is on screen. */
    private OverlayRoot root;
    private boolean preview;
    private String pkg;
    private String label;
    private int endsAtMin;
    private String shownPackage;

    private TextView previewBadge;
    private TextView scheduled;
    private TextView blockedLine;
    private LinearLayout appRow;
    private ImageView appIcon;
    private TextView appName;
    private TextView endsAt;
    private TextView left;

    BlockOverlay(Context context, Callback callback) {
        this.app = context.getApplicationContext();
        this.themed = new ContextThemeWrapper(app, android.R.style.Theme_DeviceDefault_NoActionBar);
        this.callback = callback;
    }

    boolean isShowing() {
        return root != null;
    }

    // ---------------------------------------------------------------------------------------------------------- show / hide
    /**
     * Puts the screen in front (or, when it is already up, updates it).
     *
     * @return false when Android refused the window (for example "Display over other apps" was just switched off) — nothing is on screen then
     */
    boolean show(boolean preview, String pkg, String label, int endsAtMin) {
        boolean unchanged = root != null && this.preview == preview && eq(this.pkg, pkg) && eq(this.label, label) && this.endsAtMin == endsAtMin;
        this.preview = preview;
        this.pkg = pkg;
        this.label = label;
        this.endsAtMin = endsAtMin;
        if (root != null) {
            if (!unchanged) render();
            return true;
        }
        try {
            root = build();
            render();
            ((WindowManager) app.getSystemService(Context.WINDOW_SERVICE)).addView(root, params());
        } catch (RuntimeException e) {                                              // BadTokenException, SecurityException, IllegalStateException
            Log.w(TAG, "block screen could not be shown", e);
            root = null;
            shownPackage = null;
            return false;
        }
        handler.removeCallbacks(refresher);
        handler.postDelayed(refresher, REFRESH_MS);
        return true;
    }

    /** The preview from Settings: sample subject, "45 minutes from now". Blocks nothing. */
    boolean showPreview() {
        Civil.Moment now = Civil.moment(TimeZone.getDefault(), System.currentTimeMillis());
        int end = Math.min(1439, now.sec / 60 + 45);
        return show(true, null, "Mathematics", end);
    }

    void hide() {
        handler.removeCallbacks(refresher);
        OverlayRoot r = root;
        root = null;
        shownPackage = null;
        if (r == null) return;
        try {
            ((WindowManager) app.getSystemService(Context.WINDOW_SERVICE)).removeViewImmediate(r);
        } catch (RuntimeException e) {                                              // already gone, e.g. Android removed it with the permission
            Log.w(TAG, "block screen was already gone", e);
        }
    }

    private static boolean eq(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    private static WindowManager.LayoutParams params() {
        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        // Focusable and touch-modal (the defaults), so touches and the Back key stay on this screen and never reach the blocked app.
        // Laid out over the whole display; the status and navigation bars stay on top of it, so the student can always use them.
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
            type,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_INSET_DECOR
                | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.setTitle("Tech Verse Focus");
        return lp;
    }

    // ---------------------------------------------------------------------------------------------------------- content
    private void render() {
        if (root == null) return;
        Civil.Moment now = Civil.moment(TimeZone.getDefault(), System.currentTimeMillis());
        long secondsLeft = endsAtMin * 60L - now.sec;
        previewBadge.setVisibility(preview ? View.VISIBLE : View.GONE);
        scheduled.setText(label == null || label.isEmpty()
            ? "You are currently in a scheduled study session."
            : "You are currently scheduled to study " + label + ".");
        blockedLine.setText("Your selected distracting application is temporarily blocked.");
        endsAt.setText("Study Session Ends At: " + FocusPolicy.formatTime(endsAtMin));
        left.setText(FocusPolicy.formatLeft(secondsLeft));
        showBlockedApp(preview ? null : pkg);
    }

    /** The blocked app's name and icon, as the phone itself knows them (nothing is read from inside the app). */
    private void showBlockedApp(String blocked) {
        if (blocked == null || !FocusPolicy.isPackageName(blocked)) {
            appRow.setVisibility(View.GONE);
            shownPackage = null;
            return;
        }
        if (blocked.equals(shownPackage)) return;
        PackageManager pm = app.getPackageManager();
        try {
            CharSequence name = pm.getApplicationLabel(pm.getApplicationInfo(blocked, 0));
            Drawable icon = pm.getApplicationIcon(blocked);
            appName.setText(name == null ? blocked : name.toString());
            appIcon.setImageDrawable(icon);
            appRow.setVisibility(View.VISIBLE);
            shownPackage = blocked;
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            appRow.setVisibility(View.GONE);                                         // unknown app: the generic sentence above says enough
            shownPackage = null;
        }
    }

    // ---------------------------------------------------------------------------------------------------------- actions
    /** Home screen, or this app. The screen stays up if Android would not switch — covering the app is better than uncovering it. */
    private void leave(boolean home) {
        if (root == null) return;
        String blocked = preview ? null : pkg;
        boolean ok = home ? launchHome(app) : launchOwnApp(app);
        if (!ok) {
            Toast.makeText(app, "Please use your phone's Home button.", Toast.LENGTH_LONG).show();
            return;
        }
        hide();
        if (callback != null) callback.onLeft(blocked);
    }

    /** Starts the phone's home screen. False when Android would not do it. */
    static boolean launchHome(Context context) {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(home);
            return true;
        } catch (RuntimeException e) {
            Log.w(TAG, "home screen could not be started", e);
            return false;
        }
    }

    /** Brings this app to the front. False when it could not be started. */
    static boolean launchOwnApp(Context context) {
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch == null) return false;
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        try {
            context.startActivity(launch);
            return true;
        } catch (RuntimeException e) {
            Log.w(TAG, "the app could not be started", e);
            return false;
        }
    }

    // ---------------------------------------------------------------------------------------------------------- views
    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, themed.getResources().getDisplayMetrics()));
    }

    private TextView text(float sp, int color, boolean bold) {
        TextView t = new TextView(themed);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setTypeface(Typeface.DEFAULT, bold ? Typeface.BOLD : Typeface.NORMAL);
        t.setGravity(Gravity.CENTER_HORIZONTAL);
        t.setLineSpacing(0f, 1.15f);
        return t;
    }

    private LinearLayout.LayoutParams column(int topDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(topDp);
        return lp;
    }

    private Button button(String text, boolean primary) {
        Button b = new Button(themed);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        b.setMinHeight(dp(52));                                                     // comfortable touch target
        b.setMinimumHeight(dp(52));
        b.setStateListAnimator(null);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(14));
        if (primary) {
            shape.setColor(ACCENT);
            b.setTextColor(ACCENT_INK);
        } else {
            shape.setColor(Color.TRANSPARENT);
            shape.setStroke(dp(1), LINE);
            b.setTextColor(ACCENT);
        }
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), shape, null));
        return b;
    }

    private OverlayRoot build() {
        OverlayRoot r = new OverlayRoot(themed, new Runnable() {
            @Override
            public void run() {
                leave(true);                                                        // Back never goes into the blocked app
            }
        });
        r.setBackgroundColor(BG);
        r.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int l, t, rt, b;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    l = bars.left;
                    t = bars.top;
                    rt = bars.right;
                    b = bars.bottom;
                } else {
                    l = insets.getSystemWindowInsetLeft();
                    t = insets.getSystemWindowInsetTop();
                    rt = insets.getSystemWindowInsetRight();
                    b = insets.getSystemWindowInsetBottom();
                }
                v.setPadding(l, t, rt, b);                                          // content stays clear of the status and navigation bars
                return insets;
            }
        });
        if (Build.VERSION.SDK_INT >= 28) r.setAccessibilityPaneTitle("Time to Focus");

        ScrollView scroll = new ScrollView(themed);
        scroll.setFillViewport(true);
        r.addView(scroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        FrameLayout frame = new FrameLayout(themed);
        scroll.addView(frame, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        Column col = new Column(themed, dp(560));                                   // a phone-width column on tablets and in landscape too
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(24), dp(32), dp(24), dp(32));
        frame.addView(col, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        previewBadge = text(12, ACCENT, true);
        previewBadge.setText("PREVIEW — nothing is blocked right now");
        col.addView(previewBadge, column(0));

        View mark = new FocusMark(themed);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);     // decorative
        LinearLayout.LayoutParams markLp = new LinearLayout.LayoutParams(dp(96), dp(96));
        markLp.topMargin = dp(16);
        col.addView(mark, markLp);

        TextView title = text(32, INK, true);
        title.setText("Time to Focus!");
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        col.addView(title, column(20));

        scheduled = text(18, INK, false);
        col.addView(scheduled, column(12));

        blockedLine = text(16, INK_2, false);
        col.addView(blockedLine, column(8));

        LinearLayout card = new LinearLayout(themed);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(20), dp(18), dp(20), dp(18));
        GradientDrawable cardShape = new GradientDrawable();
        cardShape.setColor(SURFACE);
        cardShape.setCornerRadius(dp(18));
        cardShape.setStroke(dp(1), LINE);
        card.setBackground(cardShape);
        col.addView(card, column(24));

        appRow = new LinearLayout(themed);
        appRow.setOrientation(LinearLayout.HORIZONTAL);
        appRow.setGravity(Gravity.CENTER_VERTICAL);
        appIcon = new ImageView(themed);
        appIcon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        appRow.addView(appIcon, new LinearLayout.LayoutParams(dp(36), dp(36)));
        appName = text(16, INK_2, true);
        appName.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nameLp.leftMargin = dp(12);
        appRow.addView(appName, nameLp);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowLp.bottomMargin = dp(14);
        card.addView(appRow, rowLp);

        endsAt = text(20, INK, true);
        card.addView(endsAt, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        left = text(14, MUTED, false);
        LinearLayout.LayoutParams leftLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        leftLp.topMargin = dp(4);
        card.addView(left, leftLp);

        TextView tagline = text(17, ACCENT, true);
        tagline.setText("Stay Focused. Achieve More.");
        col.addView(tagline, column(28));

        Button openApp = button("Open Tech Verse Exam", true);
        openApp.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                leave(false);
            }
        });
        col.addView(openApp, column(24));

        Button goHome = button("Go to Home screen", false);
        goHome.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                leave(true);
            }
        });
        col.addView(goHome, column(10));

        return r;
    }

    /** The window's root. It keeps the Back key on this screen: Back means "go home", never "back into the blocked app". */
    private static final class OverlayRoot extends FrameLayout {
        private final Runnable onBack;

        OverlayRoot(Context context, Runnable onBack) {
            super(context);
            this.onBack = onBack;
            setFocusable(true);
            setFocusableInTouchMode(true);
        }

        @Override
        public boolean dispatchKeyEvent(KeyEvent event) {
            if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) onBack.run();
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
    }

    /** A vertical column that is never wider than a phone-width cap, whatever the screen (it re-measures itself when the phone is rotated). */
    private static final class Column extends LinearLayout {
        private final int maxWidth;

        Column(Context context, int maxWidth) {
            super(context);
            this.maxWidth = maxWidth;
        }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            int mode = MeasureSpec.getMode(widthSpec);
            if (mode != MeasureSpec.UNSPECIFIED && MeasureSpec.getSize(widthSpec) > maxWidth) {
                widthSpec = MeasureSpec.makeMeasureSpec(maxWidth, mode);
            }
            super.onMeasure(widthSpec, heightSpec);
        }
    }

    /** A small target: two rings and a dot. Drawn here so the screen needs no image files. */
    private static final class FocusMark extends View {
        private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);

        FocusMark(Context context) {
            super(context);
            ring.setStyle(Paint.Style.STROKE);
            ring.setColor(ACCENT);
            dot.setStyle(Paint.Style.FILL);
            dot.setColor(ACCENT);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float cx = getWidth() / 2f, cy = getHeight() / 2f, r = Math.min(getWidth(), getHeight()) / 2f;
            ring.setStrokeWidth(r * 0.09f);
            ring.setAlpha(110);
            canvas.drawCircle(cx, cy, r * 0.88f, ring);
            ring.setAlpha(200);
            canvas.drawCircle(cx, cy, r * 0.58f, ring);
            canvas.drawCircle(cx, cy, r * 0.2f, dot);
        }
    }
}
