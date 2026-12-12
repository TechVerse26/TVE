package com.techverse.focusmode;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;

/**
 * The bridge between the app's screens (TypeScript, src/core/focus/native.ts) and the native blocker. It reports what is true — what Android
 * says about the permission, whether the service is really running, which plan it holds — and never what would be nice to be true.
 *
 * Methods: getStatus, setSnapshot, clearSnapshot, listApps, getIcons, openAccessibilitySettings, openAppSettings, previewBlockScreen.
 * Event: "statusChanged" (Focus became active or inactive).
 */
@CapacitorPlugin(name = "FocusMode")
public class FocusModePlugin extends Plugin {
    private static final int ICON_PX = 96;
    private static final int MAX_ICONS_PER_CALL = 40;

    private FocusEngine engine;
    private ExecutorService worker;

    private final FocusEngine.Listener listener = new FocusEngine.Listener() {
        @Override
        public void onDecisionChanged(FocusPolicy.Decision decision) {
            notifyListeners("statusChanged", status());
        }
    };

    @Override
    public void load() {
        engine = FocusEngine.get(getContext());
        engine.addListener(listener);
    }

    @Override
    protected void handleOnDestroy() {
        if (engine != null) engine.removeListener(listener);
        if (worker != null) worker.shutdownNow();
        super.handleOnDestroy();
    }

    /** Reading the app list and drawing icons takes a while; it must not hold up the bridge's one shared thread. */
    private synchronized ExecutorService worker() {
        if (worker == null || worker.isShutdown()) {
            worker = Executors.newSingleThreadExecutor(new ThreadFactory() {
                @Override
                public Thread newThread(Runnable r) {
                    Thread t = new Thread(r, "tve-focus-apps");
                    t.setDaemon(true);
                    return t;
                }
            });
        }
        return worker;
    }

    // ---------------------------------------------------------------------------------------------------------- status
    private JSObject status() {
        Context ctx = getContext();
        boolean enabled = FocusAccessibilityService.isEnabledInSettings(ctx);
        boolean running = FocusAccessibilityService.isRunning();
        FocusPolicy.Decision d = engine.decide();
        JSObject o = new JSObject();
        o.put("available", true);
        o.put("permissionEnabled", enabled);                                    // what Android's settings say
        o.put("serviceRunning", running);                                       // whether the service is really connected right now
        o.put("active", enabled && running && d.active);                        // a session is running AND the blocker can act on it
        o.put("armed", engine.snapshot().armed());
        o.put("rules", engine.ruleCount());
        o.put("apps", engine.appCount());
        o.put("fingerprint", engine.fingerprint());                             // of the plan text held; the app compares it with what it sent
        o.put("ownPackage", ctx.getPackageName());
        o.put("sdk", Build.VERSION.SDK_INT);
        if (d.active) {
            o.put("label", d.label);
            o.put("endsAtMin", d.endsAtMin);
        }
        return o;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    // ---------------------------------------------------------------------------------------------------------- the plan
    @PluginMethod
    public void setSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("The plan is missing.", "BAD_SNAPSHOT");
            return;
        }
        if (!engine.setPlan(json)) {
            call.reject("The plan could not be read or saved on this phone.", "BAD_SNAPSHOT");
            return;
        }
        call.resolve(status());
    }

    @PluginMethod
    public void clearSnapshot(PluginCall call) {
        engine.clearPlan();
        call.resolve(status());
    }

    // ---------------------------------------------------------------------------------------------------------- apps
    @PluginMethod
    public void listApps(final PluginCall call) {
        worker().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    List<AppCatalog.Entry> list = AppCatalog.list(getContext(), engine);
                    JSArray apps = new JSArray();
                    for (AppCatalog.Entry e : list) {
                        JSObject o = new JSObject();
                        o.put("packageName", e.packageName);
                        o.put("label", e.label);
                        o.put("category", e.category);
                        o.put("system", e.system);
                        o.put("blockable", e.blockable);
                        apps.put(o);
                    }
                    JSArray extra = new JSArray();
                    for (String p : engine.dynamicProtected()) extra.put(p);
                    JSObject res = new JSObject();
                    res.put("apps", apps);
                    res.put("ownPackage", getContext().getPackageName());
                    res.put("protectedExtra", extra);
                    call.resolve(res);
                } catch (RuntimeException ex) {
                    call.reject("The list of apps could not be read.", "LIST_FAILED", ex);
                }
            }
        });
    }

    @PluginMethod
    public void getIcons(final PluginCall call) {
        final JSArray wanted = call.getArray("packages");
        if (wanted == null) {
            call.reject("packages is required.");
            return;
        }
        worker().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    JSObject icons = new JSObject();
                    int n = Math.min(wanted.length(), MAX_ICONS_PER_CALL);
                    for (int i = 0; i < n; i++) {
                        String pkg = wanted.optString(i, null);
                        if (!FocusPolicy.isPackageName(pkg)) continue;
                        String png = AppCatalog.iconPng(getContext(), pkg, ICON_PX);
                        if (png != null) icons.put(pkg, png);
                    }
                    JSObject res = new JSObject();
                    res.put("icons", icons);
                    call.resolve(res);
                } catch (RuntimeException ex) {
                    call.reject("Icons could not be read.", "ICONS_FAILED", ex);
                }
            }
        });
    }

    // ---------------------------------------------------------------------------------------------------------- navigation
    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        call.resolve(opened(open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))));
    }

    /** The app's own page in Android's Settings — where Android 13+ keeps "Allow restricted settings" for apps installed outside a store. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        call.resolve(opened(open(i)));
    }

    /** Shows the "Time to Focus!" screen with sample times; blocks nothing. */
    @PluginMethod
    public void previewBlockScreen(PluginCall call) {
        call.resolve(opened(open(BlockActivity.previewIntent(getContext()))));
    }

    private boolean open(Intent intent) {
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            return true;
        } catch (RuntimeException e) {                                          // includes ActivityNotFoundException
            return false;
        }
    }

    private static JSObject opened(boolean ok) {
        JSObject o = new JSObject();
        o.put("opened", ok);
        return o;
    }
}
