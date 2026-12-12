package com.techverse.focusmode;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import java.util.TimeZone;

/**
 * The "Time to Focus!" screen. It appears in front of an app the student chose to block while a study session is running, and goes away by
 * itself when the session ends. It shows only what the schedule says (the subject, the end time) — nothing from the blocked app.
 *
 * Back and "Go to Home screen" lead to the home screen, never back into the blocked app. "Open Tech Verse Exam" leads to this app.
 * A preview (from Settings) shows the same screen with sample times and blocks nothing.
 */
public class BlockActivity extends AppCompatActivity implements FocusEngine.Listener {
    static final String EXTRA_PACKAGE = "tvf.package";
    static final String EXTRA_PREVIEW = "tvf.preview";

    // The same navy palette as the app's dark theme (src/ui/theme.css), so the screen feels like part of Tech Verse.
    private static final int BG = Color.parseColor("#0B1220");
    private static final int SURFACE = Color.parseColor("#121B2E");
    private static final int LINE = Color.parseColor("#26324F");
    private static final int INK = Color.parseColor("#E8EEFB");
    private static final int INK_2 = Color.parseColor("#C0CCE4");
    private static final int MUTED = Color.parseColor("#93A3C4");
    private static final int ACCENT = Color.parseColor("#6A98FF");
    private static final int ACCENT_INK = Color.parseColor("#08142E");

    private static final long REFRESH_MS = 20_000L;

    /** Intent for a real block (started by the service). */
    static Intent intentFor(Context context, String blockedPackage) {
        return new Intent(context, BlockActivity.class)
            .putExtra(EXTRA_PACKAGE, blockedPackage)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
    }

    /** Intent for the preview shown from Settings. */
    static Intent previewIntent(Context context) {
        return new Intent(context, BlockActivity.class)
            .putExtra(EXTRA_PREVIEW, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable refresher = new Runnable() {
        @Override
        public void run() {
            render();
            handler.postDelayed(this, REFRESH_MS);
        }
    };

    private FocusEngine engine;
    private boolean preview;
    private boolean closing;

    private ScrollView root;
    private TextView previewBadge;
    private TextView scheduled;
    private TextView blockedLine;
    private LinearLayout appRow;
    private ImageView appIcon;
    private TextView appName;
    private TextView endsAt;
    private TextView left;
    private Button openApp;
    private Button goHome;
    private String shownPackage;

    // ---------------------------------------------------------------------------------------------------------- lifecycle
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        engine = FocusEngine.get(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                leaveToHome();                                                    // never back into the blocked app
            }
        });
        setContentView(buildView());
    }

    @Override
    public void onNewIntent(Intent intent) {                                      // public: some androidx versions declare it so; widening is always allowed
        super.onNewIntent(intent);
        setIntent(intent);
        closing = false;
        render();
    }

    @Override
    protected void onStart() {
        super.onStart();
        engine.addListener(this);
        FocusAccessibilityService.blockScreenShown();
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.removeCallbacks(refresher);
        refresher.run();
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(refresher);
        super.onPause();
    }

    @Override
    protected void onStop() {
        engine.removeListener(this);
        super.onStop();
    }

    /** The session ended (or the blocker was switched off): the screen leaves, and the app underneath is free again. */
    @Override
    public void onDecisionChanged(FocusPolicy.Decision decision) {
        if (!preview && !decision.active) closeQuietly();
        else render();
    }

    private void closeQuietly() {
        if (closing) return;
        closing = true;
        finish();
    }

    // ---------------------------------------------------------------------------------------------------------- content
    private void render() {
        if (closing) return;
        Intent in = getIntent();
        preview = in != null && in.getBooleanExtra(EXTRA_PREVIEW, false);

        String label;
        int endsAtMin;
        long secondsLeft;
        Civil.Moment now = Civil.moment(TimeZone.getDefault(), System.currentTimeMillis());
        if (preview) {
            label = "Mathematics";
            endsAtMin = Math.min(1439, now.sec / 60 + 45);                         // a sample: "45 minutes from now"
            secondsLeft = endsAtMin * 60L - now.sec;
        } else {
            FocusPolicy.Decision d = engine.decide();
            if (!d.active) {                                                      // nothing to block (any more): do not leave a stale screen behind
                closeQuietly();
                return;
            }
            label = d.label;
            endsAtMin = d.endsAtMin;
            secondsLeft = endsAtMin * 60L - now.sec;
        }

        previewBadge.setVisibility(preview ? View.VISIBLE : View.GONE);
        scheduled.setText(label == null || label.isEmpty()
            ? "You are currently in a scheduled study session."
            : "You are currently scheduled to study " + label + ".");
        blockedLine.setText("Your selected distracting application is temporarily blocked.");
        endsAt.setText("Study Session Ends At: " + FocusPolicy.formatTime(endsAtMin));
        left.setText(FocusPolicy.formatLeft(secondsLeft));

        String pkg = in == null ? null : in.getStringExtra(EXTRA_PACKAGE);
        showBlockedApp(preview ? null : pkg);
    }

    /** The blocked app's name and icon, as the phone itself knows them (nothing is read from inside the app). */
    private void showBlockedApp(String pkg) {
        if (pkg == null || !FocusPolicy.isPackageName(pkg)) {
            appRow.setVisibility(View.GONE);
            shownPackage = null;
            return;
        }
        if (pkg.equals(shownPackage)) return;
        PackageManager pm = getPackageManager();
        try {
            CharSequence name = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0));
            Drawable icon = pm.getApplicationIcon(pkg);
            appName.setText(name == null ? pkg : name.toString());
            appIcon.setImageDrawable(icon);
            appRow.setVisibility(View.VISIBLE);
            shownPackage = pkg;
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            appRow.setVisibility(View.GONE);                                       // unknown app: the generic sentence above says enough
            shownPackage = null;
        }
    }

    // ---------------------------------------------------------------------------------------------------------- actions
    private void leaveToHome() {
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(home);
        } catch (RuntimeException ignored) {
            // no home screen app answered (practically never): closing this screen is all that is left to do
        }
        closeQuietly();
    }

    private void openTechVerse() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            try {
                startActivity(launch);
            } catch (RuntimeException ignored) {
                // the app is always installed, so this is not expected
            }
        }
        closeQuietly();
    }

    // ---------------------------------------------------------------------------------------------------------- views
    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private TextView text(float sp, int color, boolean bold) {
        TextView t = new TextView(this);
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

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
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

    private View buildView() {
        root = new ScrollView(this);
        root.setFillViewport(true);
        root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int l, t, r, b;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    l = bars.left;
                    t = bars.top;
                    r = bars.right;
                    b = bars.bottom;
                } else {
                    l = insets.getSystemWindowInsetLeft();
                    t = insets.getSystemWindowInsetTop();
                    r = insets.getSystemWindowInsetRight();
                    b = insets.getSystemWindowInsetBottom();
                }
                v.setPadding(l, t, r, b);                                           // content stays clear of the status and navigation bars
                return insets;
            }
        });

        FrameLayout frame = new FrameLayout(this);
        root.addView(frame, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(24), dp(32), dp(24), dp(32));
        int maxWidth = Math.min(dp(560), getResources().getDisplayMetrics().widthPixels);   // a phone-width column on tablets too
        frame.addView(col, new FrameLayout.LayoutParams(maxWidth, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        previewBadge = text(12, ACCENT, true);
        previewBadge.setText("PREVIEW — nothing is blocked right now");
        col.addView(previewBadge, column(0));

        View mark = new FocusMark(this);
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

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(20), dp(18), dp(20), dp(18));
        GradientDrawable cardShape = new GradientDrawable();
        cardShape.setColor(SURFACE);
        cardShape.setCornerRadius(dp(18));
        cardShape.setStroke(dp(1), LINE);
        card.setBackground(cardShape);
        col.addView(card, column(24));

        appRow = new LinearLayout(this);
        appRow.setOrientation(LinearLayout.HORIZONTAL);
        appRow.setGravity(Gravity.CENTER_VERTICAL);
        appIcon = new ImageView(this);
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

        openApp = button("Open Tech Verse Exam", true);
        openApp.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openTechVerse();
            }
        });
        col.addView(openApp, column(24));

        goHome = button("Go to Home screen", false);
        goHome.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                leaveToHome();
            }
        });
        col.addView(goHome, column(10));

        return root;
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
