# tve-focus-mode — the native app blocker behind Focus Mode

A local [Capacitor](https://capacitorjs.com/docs/plugins) plugin for the Tech Verse Exam **Android app**. It is what makes Focus Mode real:
while a study session from the Study Planner is running, an Android *Accessibility Service* notices when a **distracting app the student chose**
comes to the front and puts the **"Time to Focus!"** screen in its place. JavaScript timers cannot do that — this is native code.

Nothing here touches the website. Everything lives inside `mobile-app/`.

## How it is wired in (and why it survives regeneration)

`mobile-app/android/` is *generated* (`npm run android:sync` → `npx cap add/sync`) and may be deleted and recreated at any time, so **no
generated file is edited by hand**. Instead this folder is a normal Capacitor plugin package:

* `package.json` has `"capacitor": { "android": { "src": "android" } }`, and the app lists it as `"tve-focus-mode": "file:plugins/tve-focus-mode"`.
* `npm install` links it into `node_modules`; `cap add` / `cap sync` then write it into the generated project by themselves
  (`capacitor.settings.gradle`, `app/capacitor.build.gradle`, `capacitor.plugins.json`) — the same way they handle `@capacitor/haptics`.
* The plugin's manifest (service, block-screen activity, `<queries>`) and resources are merged into the app by Gradle.
* `node scripts/android.mjs verify-plugins` (also run at the end of `init` and `sync`) only *reads* the generated files and stops with a clear
  message if the link is missing — for example when `npm install` was skipped.

The plugin resolves the app's real package name at run time (`getPackageName()`), so a different `APP_ID` at build time still works.

## What it does

| Piece | File (`android/src/main/java/com/techverse/focusmode/`) | Job |
|---|---|---|
| Accessibility Service | `FocusAccessibilityService` | Receives *"a window came to the front"* (`typeWindowStateChanged`) and nothing else. Decides, shows the block screen. |
| Block screen | `BlockActivity` | "Time to Focus!", the subject, the blocked app, when the session ends, "Stay Focused. Achieve More.". Closes by itself when the session ends. |
| Rules | `FocusPolicy`, `Civil`, `SnapshotCodec`, `MiniJson` | Pure Java (no Android classes): *is a session running, until when, may this app be blocked*. |
| State | `FocusEngine` | Holds the plan, evaluates it against the phone's clock, schedules the next re-check, protects apps that must never be blocked. |
| Installed apps | `AppCatalog` | Real names, real icons and categories of the apps on the phone (launcher apps only). |
| Bridge | `FocusModePlugin` | The methods the app's screens call (see below). |

### The plan the blocker holds

The app (`src/core/focus/schedule.ts` → `src/core/focus/native.ts`) hands the blocker a small JSON **plan**: whether Focus Mode is on, the
package names of the chosen apps, and the study sessions' *rules* (date/time, weekly days, "until", completed and removed days, a subject label).
It carries no notes, titles or account data. The blocker keeps it in the app's private, non-backed-up storage
(`getNoBackupFilesDir()/tve-focus/plan.json`, written atomically), so it is **designed to keep working after the app is closed, the phone
restarts or Android recreates the process**, without the app having to be open (Android starts enabled accessibility services by itself; the
service reloads the plan then). The plan reader and the rules are tested; the restart behaviour has not yet been watched on a real phone. The blocker evaluates the rules against the phone's own clock, so the time zone,
daylight-saving changes and manual clock changes are followed (`TIME_SET`, `TIMEZONE_CHANGED`, `DATE_CHANGED` re-check at once).

### When it blocks — all of these, never fewer

1. Focus Mode is on, **and**
2. Automatic Study Schedule Integration is on, **and**
3. at least one app is selected, **and**
4. the Accessibility permission is enabled **and the service is really running**, **and**
5. the current time is inside a study session that is not completed/removed for today.

When the last session of an unbroken chain (touching or overlapping sessions) ends, the apps are released at once; a session that starts right
after another keeps Focus active with no gap. Editing or deleting the active session re-evaluates immediately.

### Never blocked

The app itself, the phone's home screens, Settings, the default dialer and contacts/emergency functions, the notification shade, system UI, the
keyboards and a list of system-critical packages (`FocusPolicy.PROTECTED`, mirrored in `src/core/focus/apps.ts` and compared line by line by
`tests/native-policy.test.ts`). The picker does not offer them and the blocker refuses them even if a plan contains one.

### Bridge methods (`@CapacitorPlugin(name = "FocusMode")`)

`getStatus`, `setSnapshot({ json })`, `clearSnapshot`, `listApps`, `getIcons({ packages })`, `openAccessibilitySettings`, `openAppSettings`,
`previewBlockScreen`; event `statusChanged`. `getStatus` reports what Android says (permission enabled in Settings) **and** whether the
service is actually connected, and a fingerprint of the plan it holds, so the app can show *"blocking is working"* only when it is true.

## Permissions, privacy and Google Play

* **No `<uses-permission>` at all.** The student enables the service in *Android Settings → Accessibility*; the app explains why first
  (a prominent in-app disclosure) and opens that screen.
* **`<queries>`, not `QUERY_ALL_PACKAGES`**: only apps that have a launcher icon, home-screen apps and Settings are visible to the app.
* The accessibility config asks for the least possible: `typeWindowStateChanged` only, `canRetrieveWindowContent="false"`, no gestures, no key
  filtering, no screenshots, and `isAccessibilityTool="false"` (this is a productivity tool, not an assistive technology — it must not claim
  to be one).
* The service uses the event only to learn **which app's package name came to the front**. It does not read, capture, store or transmit
  anything that is on another app's screen, and the plugin has no network code. `tests/native-static.test.ts` checks this from the source.
* **Google Play:** per [Google's policy](https://support.google.com/googleplay/android-developer/answer/10964491), an app that uses the
  AccessibilityService API but is not an assistive technology must complete the declaration in Play Console and show an in-app *prominent
  disclosure* with an affirmative action, separate from other disclosures and not only in a privacy policy. The app's disclosure dialog is
  written for that (what is accessed — which app is in front — and what it is used for). Whether Google *approves* the declaration for a
  study-blocking use is Google's decision and cannot be promised from here. Until then distribute the APK directly (as the existing GitHub
  workflow does).
* **Android 13+, APK installed outside a store:** Android greys out the Accessibility switch for such apps ("Restricted setting"). The student
  allows it once in *App info → ⋮ → Allow restricted settings*; the app shows this hint and has a button to open its App info page.

## Limits you should know about

Android does not allow an app to be un-killable. Focus Mode is a **study aid, not a lock**: the student can switch the Accessibility service
off, force-stop the app, or uninstall it; the app says so and never claims otherwise. Some phone makers' battery savers kill accessibility
services; the status then reads "not running" until it is started again. Right after the service (re)connects, Android does not tell it
which app is already in front, so an already-open blocked app is only caught at the next window change (or when the student leaves and returns).

## Verifying it

* `npm test` — includes the Java rule tests (`jvm-tests/`, run with `javac` + `java` when a JDK is installed), the TypeScript ↔ Java comparison
  on plans built by the app, and static checks of the manifest, the accessibility config, the resources and the bridge.
* `node plugins/tve-focus-mode/jvm-tests/compile-check/run.mjs` — optional: compiles the Android-dependent Java against the real Android API
  signatures without an Android SDK. See `jvm-tests/README.md` for what these checks do and **do not** prove.
* **On a phone** (not possible in the sandbox this was written in): install a debug APK, switch the service on, select an app, create a session
  that covers the current time, open the app. The checklist is in `mobile-app/docs/STUDY-FOCUS.md`.
