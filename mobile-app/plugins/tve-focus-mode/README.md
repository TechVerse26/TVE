# tve-focus-mode — the native app blocker behind Focus Mode

A local [Capacitor](https://capacitorjs.com/docs/plugins) plugin for the Tech Verse Exam **Android app**. It is what makes Focus Mode real:
while a study session from the Study Planner is running, a small *foreground service* notices when a **distracting app the student chose**
comes to the front (it asks Android's usage-events log) and draws the **"Time to Focus!"** screen over it. JavaScript timers cannot do
that — this is native code.

Nothing here touches the website. Everything lives inside `mobile-app/`.

> **No Accessibility service — on purpose.** An earlier version of this plugin used one. Google Play Protect refuses to install an APK from
> outside the Play Store when it declares `BIND_ACCESSIBILITY_SERVICE` (or `RECEIVE_SMS`, `READ_SMS`, `BIND_NOTIFICATION_LISTENER_SERVICE`) in
> some countries, and a student's phone did exactly that ("App blocked to protect your device"). This version needs only two switches in
> Android's settings — **Usage access** and **Display over other apps** — and `npm test` fails if any of the four names comes back.

## How it is wired in (and why it survives regeneration)

`mobile-app/android/` is *generated* (`npm run android:sync` → `npx cap add/sync`) and may be deleted and recreated at any time, so **no
generated file is edited by hand**. Instead this folder is a normal Capacitor plugin package:

* `package.json` has `"capacitor": { "android": { "src": "android" } }`, and the app lists it as `"tve-focus-mode": "file:plugins/tve-focus-mode"`.
* `npm install` links it into `node_modules`; `cap add` / `cap sync` then write it into the generated project by themselves
  (`capacitor.settings.gradle`, `app/capacitor.build.gradle`, `capacitor.plugins.json`) — the same way they handle `@capacitor/haptics`.
* The plugin's manifest (permissions, the foreground service, the boot receiver, `<queries>`) is merged into the app by Gradle. The plugin has
  **no resource files**: the block screen and the notice are built in code, so there is nothing else to keep in step.
* `node scripts/android.mjs verify-plugins` (also run at the end of `init` and `sync`) only *reads* the generated files and stops with a clear
  message if the link is missing — for example when `npm install` was skipped.

The plugin resolves the app's real package name at run time (`getPackageName()`), so a different `APP_ID` at build time still works.

## What it does

| Piece | File (`android/src/main/java/com/techverse/focusmode/`) | Job |
|---|---|---|
| Foreground service | `FocusMonitorService` | Runs while Focus is armed (Focus Mode and Automatic Study Schedule Integration on, apps chosen, and both Android switches on) and shows the *"Focus Mode is on"* notice. **Only while a session is running and the screen is on** it asks Android every 0.5 s which app came to the front, and shows or hides the block screen. Re-checks itself every 20 s. |
| Block screen | `BlockOverlay` | "Time to Focus!", the subject, when the session ends, "Stay Focused. Achieve More." — a full-screen window (`TYPE_APPLICATION_OVERLAY`) drawn by the service, with *Open Tech Verse Exam* and *Go to Home screen* buttons; Back goes home. |
| Foreground tracker | `ForegroundTracker` | Pure Java: applies the "app came to the front" records **by their time**, ignores floating windows (keyboards, overlays) and anything older than what it already knows. |
| Permission checks | `FocusPermissions` | Whether *Usage access*, *Display over other apps* and *Notifications* are on. |
| Boot receiver | `FocusBootReceiver` | Starts the service again after a restart (`BOOT_COMPLETED`) or an app update (`MY_PACKAGE_REPLACED`). |
| Rules | `FocusPolicy`, `Civil`, `SnapshotCodec`, `MiniJson` | Pure Java (no Android classes): *is a session running, until when, may this app be blocked*. |
| State | `FocusEngine` | Holds the plan, evaluates it against the phone's clock, schedules the next re-check, protects apps that must never be blocked. |
| Installed apps | `AppCatalog` | Real names, real icons and categories of the apps on the phone (launcher apps only). |
| Bridge | `FocusModePlugin` | The methods the app's screens call (see below). |

### The plan the blocker holds

The app (`src/core/focus/schedule.ts` → `src/core/focus/native.ts`) hands the blocker a small JSON **plan**: whether Focus Mode is on, the
package names of the chosen apps, and the study sessions' *rules* (date/time, weekly days, "until", completed and removed days, a subject label).
It carries no notes, titles or account data. The blocker keeps it in the app's private, non-backed-up storage
(`getNoBackupFilesDir()/tve-focus/plan.json`, written atomically), so it is **designed to keep working after the app is closed, the phone
restarts or Android recreates the process**, without the app having to be open (the boot receiver starts the service again; the service
reloads the plan then). The plan reader and the rules are tested; the restart behaviour has not yet been watched on a real phone. The blocker
evaluates the rules against the phone's own clock, so the time zone, daylight-saving changes and manual clock changes are followed
(`TIME_SET`, `TIMEZONE_CHANGED`, `DATE_CHANGED` re-check at once).

### When it blocks — all of these, never fewer

1. Focus Mode is on, **and**
2. Automatic Study Schedule Integration is on, **and**
3. at least one app is selected, **and**
4. *Usage access* **and** *Display over other apps* are on **and the service is really running**, **and**
5. the current time is inside a study session that is not completed/removed for today.

When the last session of an unbroken chain (touching or overlapping sessions) ends, the apps are released at once; a session that starts right
after another keeps Focus active with no gap. Editing or deleting the active session re-evaluates immediately.

### Never blocked

The app itself, the phone's home screens, Settings, the default dialer and contacts/emergency functions, the notification shade, system UI, the
keyboards and a list of system-critical packages (`FocusPolicy.PROTECTED`, mirrored in `src/core/focus/apps.ts` and compared line by line by
`tests/native-policy.test.ts`). The picker does not offer them and the blocker refuses them even if a plan contains one.

### Bridge methods (`@CapacitorPlugin(name = "FocusMode")`)

`getStatus`, `setSnapshot({ json })`, `clearSnapshot`, `listApps`, `getIcons({ packages })`, `openUsageAccessSettings`, `openOverlaySettings`,
`openNotificationSettings`, `openAppSettings`, `previewBlockScreen`; event `statusChanged`.

`getStatus` reports what Android says — `usageAccess`, `overlayAllowed`, `notificationsOn` — **and** whether the service is really up
(`serviceRunning`, `serviceStarting`), whether a session is being enforced right now (`active` = both switches **and** running **and** a session),
`armed`, `rules`, `apps`, `fingerprint` of the plan it holds, `ownPackage` and `sdk`, so the app can show *"blocking is working"* only when it is
true. `previewBlockScreen` needs *Display over other apps*; without it the answer is `{ opened: false }`.

## Permissions, privacy, Play Protect and Google Play

`AndroidManifest.xml` asks for exactly these (a test pins the list):

| Permission | Kind | Why |
|---|---|---|
| `PACKAGE_USAGE_STATS` | special access, the student switches it on ("Usage access") | `UsageStatsManager.queryEvents`: which app came to the front |
| `SYSTEM_ALERT_WINDOW` | special access, the student switches it on ("Display over other apps") | draw the block screen over the app |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE` | normal, granted at install | the service (`foregroundServiceType="specialUse"` with its required subtype property) |
| `RECEIVE_BOOT_COMPLETED` | normal, granted at install | start the service again after a restart / app update |
| `POST_NOTIFICATIONS` | runtime (Android 13+), optional | the *"Focus Mode is on"* notice; blocking works without it |

* **Deliberately not used:** `BIND_ACCESSIBILITY_SERVICE`, `BIND_NOTIFICATION_LISTENER_SERVICE`, `RECEIVE_SMS`, `READ_SMS` — the four names on Google's
  [Play Protect list](https://developers.google.com/android/play-protect/warning-dev-guidance) for blocking sideloaded installs. `tests/native-static.test.ts`
  scans every manifest of the build and every Java file for them (and for accessibility-service, notification-listener and SMS code).
* **`<queries>`, not `QUERY_ALL_PACKAGES`**: only apps that have a launcher icon, home-screen apps and Settings are visible to the app.
* The service uses Android's usage events **only** to learn *which app's package name came to the front, and when*: it filters for
  `ACTIVITY_RESUMED`, never asks for usage totals, never reads what an app shows, and keeps no history. The plugin has no network code. All of this
  is checked from the source by `tests/native-static.test.ts`.
* **Disclosure:** before the student is sent to Android's special-access pages, the app shows a prominent in-app disclosure (what is used, why, what
  is not done) with an explicit *Agree*.
* **Android 13+, APK installed outside a store:** Android may grey out a special-access switch ("Restricted setting"). The student allows it once in
  *App info → ⋮ → Allow restricted settings*; the app shows this hint while a switch is missing and has a button to open its App info page.
* **Google Play:** not needed for an APK handed out directly. If the app is ever published there, Google reviews foreground-service types
  (declared in Play Console) and the other permissions; its approval cannot be promised from here.

## Limits you should know about

Android does not allow an app to be un-killable. Focus Mode is a **study aid, not a lock**: the student can switch *Usage access* or *Display over
other apps* off, force-stop the app, or uninstall it; the app says so and never claims otherwise. Settings and the dialer are never blocked.
Android tells the service which app came to the front only after the fact, so a chosen app can show for up to about a second before it is covered.
The block screen is a window: it cannot cover the status bar, the notification shade or the navigation buttons, and a chosen app in split-screen,
picture-in-picture or a floating window may not be covered. Some phone makers' battery savers stop background services or refuse pop-up windows
(Xiaomi, Oppo, Vivo, Samsung, Huawei …: allow *Autostart*, battery *No restrictions*, and on Xiaomi *Display pop-up windows while running in the
background*); the status then reads "not running" until the service is started again. If the block screen cannot be drawn the service sends the
student to the home screen and shows a short message instead.

## Verifying it

* `npm test` — includes the Java rule tests (`jvm-tests/`, run with `javac` + `java` when a JDK is installed; they cover the rules and the
  foreground tracker), the TypeScript ↔ Java comparison on plans built by the app, and static checks of the manifest, the Java sources and the
  bridge (including the Play Protect names).
* `node plugins/tve-focus-mode/jvm-tests/compile-check/run.mjs` — optional: compiles all the Java (also the Android-dependent classes) against Android
  API signatures without an Android SDK. See `jvm-tests/README.md` for what these checks do and **do not** prove.
* **On a phone** (not possible in the sandbox this was written in): install a debug APK, switch the two permissions on, select an app, create a
  session that covers the current time, open the app. The checklist is in `mobile-app/docs/STUDY-FOCUS.md`.
