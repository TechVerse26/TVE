# Smart Study Planner & Smart Focus Mode (Android app only)

Everything described here lives **inside `mobile-app/`**. The website (the repository root: pages, scripts, API, Firebase rules, workflows) was not touched,
and there is no website version of these features. The planner and Focus Mode work on the phone: their data is **stored on the phone only** and
**is not synced** to the website, to Firestore or to other devices.

* [What the student gets](#what-the-student-gets)
* [How automatic Focus works](#how-automatic-focus-works)
* [Permissions, privacy, Play Protect and Google Play](#permissions-privacy-play-protect-and-google-play)
* [Where the data lives](#where-the-data-lives)
* [Android limits — read this](#android-limits--read-this)
* [What was verified, and what was not](#what-was-verified-and-what-was-not)
* [Test it on a phone (checklist)](#test-it-on-a-phone-checklist)
* [Where the code is](#where-the-code-is)

---

## What the student gets

### Study Planner — Home → *Study Planner* card → `/study`
| | |
|---|---|
| **Create Study Plan** | A prominent button on the planner (and on its empty state). The form asks for a **title**, a **subject / topic** (subjects used before are offered as one-tap choices), the **date**, **start** and **end** time — the **duration is calculated** and shown, with quick buttons (30 min · 45 min · 1 h · 1 h 30 min · 2 h) — optional **notes**, and an optional **weekly repeat** (choose the weekdays and, if wanted, an end date). |
| **Checks** | A title and a subject are required; the end must be after the start; a session must be at least 5 minutes and stay inside one day (no sessions across midnight); a repeat cannot end before its first date. Each problem is explained next to the form and nothing is saved until it is fixed. |
| **Overlaps** | A session that overlaps another one is **flagged clearly** (the other session is named), the **nearest free slot is suggested**, and the student may still choose **Save anyway** — overlaps are allowed, never silent. |
| **Day / Week / Upcoming** | *Day*: any date (previous / next, a month **calendar** that dots the days with sessions, *Back to today*), the filters *All · Pending · Completed* with real counts. *Week*: a Sunday-first strip with sessions and planned time per day, and the week's totals. *Upcoming*: what is still to come, including the coming days of weekly sessions. |
| **Progress** | *Today's progress* and the week's totals are **calculated from the sessions**: planned, completed and remaining time, completed/planned sessions, a percentage. Nothing is estimated or invented; with no sessions there is no progress card at all. A session that ended without being ticked off shows as *Missed* (and says so in the totals). |
| **Doing the work** | The hero shows *Up next*, or *Studying now* with a countdown and **Mark completed**. A session can be ticked off only once it has started (and un-ticked). |
| **Change a plan** | **Edit** (same form), **Reschedule** (date + times), **Delete** (always asks first). For a weekly session the student chooses *only this day* (the other weeks stay; for a reschedule the day becomes a one-time session at its new time) or *the whole series* (asks to confirm). |
| **States** | Loading, empty, error and "your saved data was damaged" messages, confirmations after saving / deleting, light and dark theme, phone and tablet layouts, tap targets of at least 36–48 px. |

### Focus Mode — Settings → **Study & Productivity** → *Focus Mode*
* **Focus Mode** switch, an **activation status** that says what is really happening (below), the switch **Automatic Study Schedule Integration**,
  **Manage Blocked Apps**, the list of the chosen apps, the **Android permissions** section — one row for **Usage access**, one for **Display over other apps** and an
  optional one for **Notifications**, each with *On* or a **Turn on** button, and a summary (*Allowed · Not allowed · 1 of 2 allowed · Starting… · On, but not running · Couldn't check*) —
  a short explanation, **Preview the Focus screen**, and **Clear my study & Focus data**.
* **Blocked-apps picker** — opens the first time Focus Mode is switched on. It lists the **apps installed on the phone** (real names, real icons, categories — no
  hard-coded list), 40 at a time with *Show more*; **multi-select**, **search** (by name or package name, e.g. `com.instagram.android`), **category chips** with counts,
  **Select all shown / Clear shown**. The choice is **saved automatically** (the package name is the id) and restored when the app is reopened. An app that was
  chosen and later uninstalled stays visible at the top, marked, so it can be removed.
* **Never offered, never blocked** (the picker does not list them, the blocker refuses them even if a plan contained one): **Tech Verse Exam itself**, the phone's
  **Settings**, the **Phone/dialer and emergency** functions, **contacts**, the **home screens** (launchers), the **keyboards**, the notification shade / system UI and a list of
  other system-critical packages.
* **What the card says** (it never shows "on" just because a switch is on):

| Card says | Meaning |
|---|---|
| Focus Mode is off | Your apps are never blocked. |
| Choose the apps to block | On, but no app is chosen: nothing to block. |
| Automatic blocking is off | Apps are not blocked during study sessions until the integration switch is on. |
| App blocking is not active | One or both of the two required switches — **Usage access**, **Display over other apps** — are off (the card names the missing one); **nothing is blocked, not even during a session**. The **Turn on** button next to each switch opens the matching Android page. |
| Starting the app blocker… | Both switches are on and Android was just asked to start the blocker (a few seconds). Never shown as a success. |
| App blocking is not running | Both switches are on but Android has not started the blocker (some phones stop background apps to save battery). A **Check again** button asks again. |
| Couldn't update the app blocker | The latest plan could not be handed to the blocker, so it may block at the wrong time. |
| Couldn't check the app blocker | The blocker did not answer. |
| Ready for your next study session / Ready — no study session planned | Everything is in place; nothing is blocked right now. |
| **Focus is active** — *Blocking N apps until 08:30 PM · Mathematics* | A session is running and the blocker confirms that it is working. |

In a web browser (or an Android build made without the blocker) the card says *"Focus Mode needs the Android app — a web browser can't block other apps"* and its switch is disabled.

### The "Time to Focus!" screen
When a chosen app comes to the front during an active session the blocker draws this screen over it (a full-screen window of Tech Verse Exam, shown through *Display over other apps* — not a separate app):

> **Time to Focus!** — You are currently scheduled to study **Mathematics**. — Your selected distracting application is temporarily blocked. —
> Study Session Ends At: **08:30 PM** — Stay Focused. Achieve More.

*(The time is when the apps are released: the end of the whole run when sessions follow each other without a gap.)* The screen has **Open Tech Verse Exam** and **Go to Home screen** buttons; Back also goes to the home screen — never back into the blocked app — and the screen goes away by itself when the session ends or the student leaves the blocked app. **Preview the Focus screen** (on the card) shows it for 10 seconds with a *PREVIEW — nothing is blocked right now* badge, so it can be checked without a session.

---

## How automatic Focus works

Blocking happens only when **all five** are true: ① Focus Mode is on · ② Automatic Study Schedule Integration is on · ③ at least one app is chosen · ④ **Usage access** and **Display over other apps** are on **and the blocker is really running** · ⑤ the phone's clock is inside a study session that is not completed or removed for today.

1. Whenever the sessions or the Focus settings change (and when the app opens or returns to the front), the app hands the blocker a small **plan**: *on/off*, the chosen package names and the sessions' **rules** — date and time, weekly days, end date, completed and removed days, and the **subject as a label**. It does **not** contain titles, notes or account data.
2. The **blocker keeps the plan on the phone** (app-private, not backed up) and evaluates it against the **phone's own clock**. It is **designed** not to need the app to be open: it is a small foreground service (Android shows a *"Focus Mode is on"* notice for as long as it runs), it reloads the plan after a restart or an app update (a boot receiver starts it again) and it re-checks at once after a time-zone, daylight-saving or manual clock change. The rules are tested on the JVM, including the 23- and 25-hour daylight-saving days; the restart behaviour has **not** been watched on a real phone yet.
3. **While a session is running and the screen is on**, the blocker asks Android every half second *which app came to the front* (Android's usage-events log — a package name and a time, nothing else). If that package is one of the chosen apps and the plan says a session is running, the block screen is drawn over it. Outside sessions, and while the screen is off, nothing is asked. When the session ends the apps are **released automatically**; sessions that **touch or overlap** are treated as one unbroken run, so Focus stays on with **no gap** between them, and the run's end is the release time.
4. **Editing** the running session, **deleting** it, **completing** it, switching Focus off, or losing the permission takes effect **immediately** (the plan is re-evaluated and re-sent; the card shows the real state reported by the blocker).
5. Time is the phone's local time; sessions are wall-clock times ("20:00"), so a phone in another time zone sees the same plan at the same local clock time.

---

## Permissions, privacy, Play Protect and Google Play

### Why there is no Accessibility service (Google Play Protect)
The first version of this feature blocked apps through an **Android Accessibility service**. When that APK was installed from the *Files* app on a real phone, **Google Play Protect refused it**:
*"App blocked to protect your device — This app can request access to sensitive data. This can increase the risk of identity theft or financial fraud."*
Google's published rule ([Play Protect warning guidance for developers](https://developers.google.com/android/play-protect/warning-dev-guidance)): in some countries Play Protect's *enhanced fraud protection* blocks the install of an app that comes from an internet-sideloading source (a browser, a messaging app, a file manager) when the app declares any of **`RECEIVE_SMS`, `READ_SMS`, `BIND_NOTIFICATION_LISTENER_SERVICE` or `BIND_ACCESSIBILITY_SERVICE`**.
The earlier notes of this project only warned about Google Play's *Permissions Declaration*; they did not say that an Accessibility service also stops a sideloaded APK from installing. This section corrects that.

So the blocker was rebuilt **without** an Accessibility service, on Android features that none of Google's four names covers. This **replaces the Accessibility service that the original brief asked for**: an app that cannot be installed cannot block anything. `npm test` now **fails** if any manifest of the Android build (this plugin, every other plugin, Capacitor, the generated app manifest) or any Java file of the plugin mentions one of the four, an accessibility service, a notification listener or SMS code.

### What the blocker uses
| Android feature | What it is for | What it can see |
|---|---|---|
| **Usage access** (`PACKAGE_USAGE_STATS`; a switch under *Settings → Apps → Special app access → Usage access* — the menu names differ a little between phones) | Learn which app came to the front | Android's usage-events log, asked for only while a session is running and the screen is on: the **package name and the time** of "app came to the front" events. Nothing on any screen. |
| **Display over other apps** (`SYSTEM_ALERT_WINDOW`; *Special app access → Display over other apps*, on some phones called *Appear on top*) | Draw the "Time to Focus!" screen in front of a blocked app | Nothing — it only draws. |
| A foreground service (`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`) and a boot receiver (`RECEIVE_BOOT_COMPLETED`) | Keep the blocker alive, and start it again after a restart or an app update | Nothing. Both are granted at install; there is nothing to switch on. |
| **Notifications** (`POST_NOTIFICATIONS`, optional) | Show the small *"Focus Mode is on"* notice a foreground service needs | Nothing. Blocking works without it, but Android may then hide the notice. |

* **No other permission** (a test pins the exact list), and **no `QUERY_ALL_PACKAGES`**: package visibility is declared with `<queries>` (launcher apps, home apps, Settings). The blocker **never reads, captures or sends** anything shown in other apps and does not keep a history of the apps used; the plugin has no network code (a test checks that too).
* **Disclosure first.** Before the first Android page opens, the app shows a **prominent disclosure** (what is used and why, in plain words — *"only for detecting which of the apps you selected is in the foreground and for enforcing Focus Mode"*) with **Agree** / **Not now**; only *Agree* opens Android's settings, and the second switch then opens without asking again. When the student comes back, the app **re-checks the real state** and shows an accurate status.
* **Android 13 and newer, APK installed outside Google Play:** Android may grey out a special-access switch (*"Restricted setting"*). The student opens *App info → ⋮ → Allow restricted settings* once and tries again; the card explains this (a hint appears while a switch is missing) and has an **Open app info** button.
* **Google Play (not needed for the APK you hand out directly).** If the app is ever published on Google Play, Google reviews it: the foreground-service type must be declared in Play Console (*App content*), and Google says all foreground-service types are subject to review and that *special use* is allowed only in limited cases; Play's permission policy page I read does not mention usage access, and it names *Display over other apps* only to say that the user must be sent to the system settings page (which is what this app does). Whether Google **approves** a study-blocking use is Google's decision and cannot be promised here.

---

## Where the data lives

| Data | Where | Notes |
|---|---|---|
| Study sessions (and their repeat rules, completed / removed days) | the phone's app storage, key `tve:study:v1:<Firebase UID>` | versioned (`v:1`); only this account on this phone |
| Focus choices (on/off, automatic switch, chosen packages + names) | `tve:focus:v1:<Firebase UID>` | same |
| The plan the blocker holds | the app's private no-backup folder (`tve-focus/plan.json`) | only rules, labels and package names; **cleared on sign-out and when another account signs in** |

* **Accounts are isolated**: a second account on the same phone sees none of it; the first account's data is still there when it signs in again.
* **Device-specific:** nothing is uploaded; uninstalling the app, clearing its data or using another phone starts empty. (A cloud backup would need a website/Firestore change, which this task forbids.)
* **Safe with bad data:** damaged text is **moved to a backup copy** (`…:bak`) and the planner opens empty with a clear notice; data written by a **newer** app version is left untouched and the planner says so; single bad entries are skipped and counted. If the phone's storage is full the screen says the change could not be saved instead of pretending.
* **Clear my study & Focus data** (Settings → Study & Productivity) deletes this account's planner and Focus data from the phone after a confirmation and releases the blocker.
* Works **offline** (no network is used).

---

## Android limits — read this

* Focus Mode is a **study aid, not a lock.** Android lets the person switch *Usage access* or *Display over other apps* off, force-stop or uninstall the app, pull down the notification shade, or use the system's own buttons to leave; the app **cannot prevent that** and never says it can.
* **Not instant.** Android reports *which app came to the front* only after the fact, and the blocker asks every half second, so a chosen app can be visible for up to about a second before the "Time to Focus!" screen covers it. An app that is already open when a session starts is found in the usage-events log and covered at the first check.
* **Phones that stop background apps.** Xiaomi / Redmi / POCO (MIUI, HyperOS), Oppo / Realme (ColorOS), Vivo (Funtouch, OriginOS), Samsung ("sleeping apps", battery optimisation), Huawei and others may stop the blocker or refuse the block screen. If blocking is flaky, allow Tech Verse Exam to **start by itself (Autostart)**, set its battery use to **No restrictions / Unrestricted**, and on Xiaomi also allow **"Display pop-up windows while running in the background"** (*App info → Other permissions*). The card says *not running* until the blocker is up again; open Tech Verse Exam or restart the phone.
* The block screen is a window, so it cannot cover Android's status bar, notification shade or navigation buttons, and a chosen app shown in **split-screen, picture-in-picture or a floating window** may not be covered. **Settings, the dialer and other protected apps are never blocked**, so the student can always switch a permission off.
* The two buttons on the block screen start another screen from a background service. Some phones refuse that; then the block screen stays, a short message says *"Please use your phone's Home button."*, and nothing else breaks. If the block screen itself cannot be drawn (for example *Display over other apps* was switched off a moment ago), the blocker **sends the student to the home screen and shows a short message** instead, so the chosen app is still taken off the screen.
* Only apps that have a launcher icon are offered. Apps that must work (dialer, emergency, Settings, keyboards, launchers, this app) are never blocked.

---

## What was verified, and what was not

**Run for real (numbers from the final run in this project):**
| Check | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`, strict) | no errors |
| `npm test` (includes the drift check of the shared website modules, the planner / Focus rules, the JavaScript ↔ Java comparison on shared vectors, the Java rule tests run with `javac` + `java`, static checks of the manifests (exact permission list, the four Play Protect names), the Java sources and the bridge, and static wiring of the screens) | **280 / 280** |
| Java compile check: all **12** plugin Java files compiled with `javac` against Android API signatures (stubs generated from the `chaquopy-stubs-android` package) — catches wrong method names, argument types and missing imports; it is **not** the Gradle build | OK (`node plugins/tve-focus-mode/jvm-tests/compile-check/run.mjs`) |
| Java rule tests (`PolicyCheck`: schedule rules, daylight-saving days, the foreground-app tracker, JSON) | **27 passed, 0 failed** |
| `npm run build` (Vite production build) | OK |
| `npm run android:sync` (Capacitor sync + patch) and `node scripts/android.mjs verify-plugins` | OK — Capacitor lists `tve-focus-mode` among its 9 plugins; a **brand-new** Android project generated from scratch links it by itself, so the native code **survives regeneration** and no generated file is edited by hand |
| Play Protect rule, **our side only**: every manifest of the build (the generated app, this plugin, the 8 other plugins, Capacitor) and every Java file was scanned for `RECEIVE_SMS`, `READ_SMS`, `BIND_NOTIFICATION_LISTENER_SERVICE`, `BIND_ACCESSIBILITY_SERVICE` | none found (the Gradle libraries that Firebase and AndroidX add during the build could not be opened here) |
| Browser end-to-end run of the **real app code** in Chromium (`npm run test:e2e`; Android-only parts are scripted test doubles) | **260 / 260** — the 108 existing checks (exam flow, sign-in, lock/splash, admin; one old timing test was made deterministic) plus **152** planner and Focus checks: creating, validating, overlaps, weekly repeats, day/week/upcoming/calendar, completing/editing/rescheduling/deleting, the Focus card, the app picker, **the two-switch permission flow (one switch, both, starting, not running, notifications)**, **an evening of automatic activation/release driven by a fake clock**, editing/deleting/completing the running session, permission loss, restart behaviour, account isolation, sign-out, damaged data, offline, a full disk, another time zone, tablet, dark theme, tap sizes |
| Scope: `diff -rq` against the uploaded project | **no difference outside `mobile-app/`** (website, root workflow and Firebase rules are byte-identical) |

**NOT verified — do not assume these work until you have tried them:**
* **No APK was built.** The sandbox this was written in has no Android SDK and cannot reach Google's/Maven's build servers, so the Gradle build did not run (the project's GitHub *Android APK* workflow is the first real build).
* **Google Play Protect's decision on the new APK was not tested** (no phone). The change follows Google's published rule — the new build has none of the four flagged permissions — but only installing it shows whether this phone accepts it. Another Play Protect rule could still say no; if it does, report the exact words shown on the screen.
* **Native blocking was NOT tested on a real phone or an emulator.** The Java compiled only against API-signature stubs, its pure rules were run on the JVM, and its manifest/bridge were checked statically. The browser tests use a *scripted stand-in* for the plugin; they prove the app's screens, rules and the hand-over of the plan, **not** that Android really shows the block screen.
* Not run on a device: the foreground service on Android 14/15 (type *special use*), reading the usage-events log, drawing the block screen, behaviour after a reboot or an app update, OEM battery savers, Android 13+ "Restricted setting".
* An independent code review by separate reviewers was attempted but could not be completed (usage limit); the review that was done is the author's own.

---

## Test it on a phone (checklist)

1. Build a debug APK (`npm run android:debug`, or the GitHub **Android APK** workflow) and install it from the *Files* app. **Play Protect must not say "App blocked to protect your device".** If it shows any message, write down the exact words. Sign in as a student.
2. **Home** shows the *Study Planner* card → open it → *Create Study Plan* → add a session that **covers the current time** (e.g. now → +30 min, subject "Mathematics").
3. **Settings → Study & Productivity → Focus Mode** → switch on → in the picker choose a harmless app (e.g. Chrome, a game) → *Done*.
4. The card must say **App blocking is not active** and name the two switches. Tap **Turn on** next to **Usage access** → read the disclosure → **Agree** → in Android's list tap **Tech Verse Exam** → switch on → press Back until you are in Tech Verse.
5. The card must now say **1 of 2 allowed**. Tap **Turn on** next to **Display over other apps** → **Tech Verse Exam** → allow → Back. (Android 13+: if a switch is greyed out, tap **Open app info** on the card → ⋮ → *Allow restricted settings*, then try again.) Optional: turn on **Notifications**.
6. The card must now say **Focus is active — Blocking 1 app until hh:mm · Mathematics**, and Android shows the small **Focus Mode is on** notice.
7. Tap **Preview the Focus screen** → the "Time to Focus!" screen appears for 10 seconds with the *PREVIEW* badge.
8. Open the chosen app → within about a second the **Time to Focus!** screen covers it (subject, end time, "Stay Focused. Achieve More."). Try **Go to Home screen**, **Open Tech Verse Exam** and Back. Open an app you did **not** choose, Settings and the dialer → they open normally.
9. Press Home, wait (or edit the session's end time to 2 minutes from now): when the session ends the chosen app **opens normally** again.
10. Create two sessions back to back (e.g. 10:00–10:05, 10:05–10:10): the chosen app stays blocked across 10:05 with no gap.
11. During a session: edit it, delete it, mark it completed → blocking stops at once. Turn **Usage access** (or **Display over other apps**) off in Android → the card says **not active** and names the switch.
12. Swipe Tech Verse away from Recents during a session, and separately restart the phone → blocking should continue (after a restart the notice comes back by itself; check the card says active). Some phones stop the blocker when the app is swiped away — if so, write down the phone model.
13. If blocking is flaky on Xiaomi, Oppo, Vivo, Samsung or Huawei: allow *Autostart*, set the app's battery use to *No restrictions*, and on Xiaomi allow *Display pop-up windows while running in the background* (see the limits above).
14. Sign out → the chosen app opens normally; sign in as another account → no sessions of the first account are visible.

Please report anything that differs — especially steps 1, 8 and 12, which are the ones that only a real device can confirm.

---

## Where the code is

| Area | Files (all under `mobile-app/`) |
|---|---|
| Planner rules (pure TypeScript) | `src/core/study/{dates,types,planner,store,form}.ts`, `src/core/account-store.ts` |
| Focus rules, status, hand-over to the blocker | `src/core/focus/{apps,prefs,schedule,native,status,sync,icons}.ts` |
| State | `src/state/study.tsx` (one provider around the app: sessions, Focus prefs, clock, blocker status) |
| Screens | `src/pages/student/StudyPlanner.tsx` (route `/study`), `src/ui/study/*`, `src/ui/focus/*`; wired into `App.tsx`, `pages/student/Home.tsx`, `pages/student/Settings.tsx`; styles appended to `ui/theme.css`; `Sheet` got an optional `tall` prop in `ui/kit.tsx` |
| Native plugin | `plugins/tve-focus-mode/` (Capacitor plugin, 12 Java classes — rules, foreground-app tracker, foreground service, block-screen overlay, permission checks, bridge — a manifest, README, JVM tests; no resource files) — linked by `"tve-focus-mode": "file:plugins/tve-focus-mode"`; `scripts/android.mjs` gained the read-only `verify-plugins` step |
| Tests | `tests/study-*.test.ts`, `tests/focus-*.test.ts`, `tests/native-*.test.ts`, `tests/android-focus-link.test.ts`, `tests/study-ui-static.test.ts`, browser suite `tests/e2e/study_focus.py` |
