package com.techverse.focusmode;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The apps the student can choose from, read from the phone at the moment the picker opens — there is no built-in list of apps anywhere.
 * Only apps that have a launcher icon are listed (the ones a person can open); Android 11+ shows exactly those to this app because of the
 * narrow &lt;queries&gt; entry in the plugin manifest — the app does not ask for the "see all apps" permission.
 */
final class AppCatalog {
    private AppCatalog() {}

    /** One launchable app. {@code category} is Android's own category name (see apps.ts); {@code blockable} is false for the protected ones. */
    static final class Entry {
        final String packageName;
        final String label;
        final String category;
        final boolean system;
        final boolean blockable;

        Entry(String packageName, String label, String category, boolean system, boolean blockable) {
            this.packageName = packageName;
            this.label = label;
            this.category = category;
            this.system = system;
            this.blockable = blockable;
        }
    }

    static List<Entry> list(Context context, FocusEngine engine) {
        PackageManager pm = context.getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> found = pm.queryIntentActivities(launcher, 0);
        Set<String> protectedByPhone = engine.dynamicProtected();
        String own = context.getPackageName();

        Map<String, Entry> byPackage = new LinkedHashMap<String, Entry>();
        if (found == null) return new ArrayList<Entry>();
        for (ResolveInfo ri : found) {
            ActivityInfo ai = ri.activityInfo;
            if (ai == null || ai.packageName == null) continue;
            String pkg = ai.packageName;
            if (byPackage.containsKey(pkg) || !FocusPolicy.isPackageName(pkg)) continue;

            String label;
            try {
                CharSequence l = ri.loadLabel(pm);                                       // the name under the icon on the home screen
                label = l == null ? "" : l.toString().trim();
            } catch (RuntimeException e) {
                label = "";
            }
            if (label.isEmpty()) label = pkg;

            ApplicationInfo app = ai.applicationInfo;
            boolean system = app != null && (app.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
            boolean blockable = !FocusPolicy.isProtected(pkg, own, protectedByPhone);
            byPackage.put(pkg, new Entry(pkg, label, categoryName(app), system, blockable));
        }
        return new ArrayList<Entry>(byPackage.values());
    }

    /** Android's category of the app (set by its developer or its store), as a plain word; "undefined" when it has none. */
    static String categoryName(ApplicationInfo app) {
        if (app == null || Build.VERSION.SDK_INT < 26) return "undefined";
        int c = app.category;
        if (c == ApplicationInfo.CATEGORY_GAME) return "game";
        if (c == ApplicationInfo.CATEGORY_AUDIO) return "audio";
        if (c == ApplicationInfo.CATEGORY_VIDEO) return "video";
        if (c == ApplicationInfo.CATEGORY_IMAGE) return "image";
        if (c == ApplicationInfo.CATEGORY_SOCIAL) return "social";
        if (c == ApplicationInfo.CATEGORY_NEWS) return "news";
        if (c == ApplicationInfo.CATEGORY_MAPS) return "maps";
        if (c == ApplicationInfo.CATEGORY_PRODUCTIVITY) return "productivity";
        if (Build.VERSION.SDK_INT >= 31 && c == ApplicationInfo.CATEGORY_ACCESSIBILITY) return "accessibility";
        return "undefined";
    }

    /** The app's real launcher icon as a square PNG, base64 (no line breaks); null when the app is gone or the icon can't be drawn. */
    static String iconPng(Context context, String packageName, int px) {
        try {
            Drawable d = context.getPackageManager().getApplicationIcon(packageName);
            Bitmap bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            d.setBounds(0, 0, px, px);
            d.draw(canvas);                                                              // adaptive, vector and bitmap icons are all drawn the same way
            ByteArrayOutputStream out = new ByteArrayOutputStream(8 * 1024);
            boolean ok = bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
            bitmap.recycle();
            return ok ? Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP) : null;
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        } catch (RuntimeException | OutOfMemoryError e) {
            return null;
        }
    }
}
