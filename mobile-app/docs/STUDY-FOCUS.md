# Smart Study Planner & Smart Focus Mode (Android app only)

Everything described here lives **inside `mobile-app/`**. The website (the repository root: pages, scripts, API, Firebase rules, workflows) was not touched,
and there is no website version of these features. The planner and Focus Mode work on the phone: their data is **stored on the phone only** and
**is not synced** to the website, to Firestore or to other devices.

* [What the student gets](#what-the-student-gets)
* [How automatic Focus works](#how-automatic-focus-works)
* [Permission, privacy and Google Play](#permission-privacy-and-google-play)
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
  **Manage Blocked Apps**, the list of the chosen apps, the **Accessibility permission** status (*Allowed · Not allowed · On, but not running · Couldn't check*),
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
| App blocking is not active | The Accessibility permission is missing; **nothing is blocked, not even during a session**. A button opens Android's settings. |
| App blocking is not running | The permission is on but Android has not started the blocker (some phones stop services to save battery). |
| Couldn't update the app blocker | The latest plan could not be handed to the blocker, so it may block at the wrong time. |
| Couldn't check the app blocker | The blocker did not answer. |
| Ready for your next study session / Ready — no study session planned | Everything is in place; nothing is blocked right now. |
| **Focus is active** — *Blocking N apps until 08:30 PM · Mathematics* | A session is running and the blocker confirms that it is working. |

In a web browser (or an Android build made without the blocker) the card says *"Focus Mode needs the Android app — a web browser can't block other apps"* and its switch is disabled.

### The "Time to Focus!" screen
When a chosen app comes to the front during an active session the blocker shows:

> **Time to Focus!** — You are currently scheduled to study **Mathematics**. — Your selected distracting application is temporarily blocked. —
> Study Session Ends At: **08:30 PM** — Stay Focused. Achieve More.

*(The time is when the apps are released: the end of the whole run when sessions follow each other without a gap.)* The screen has **Open Tech Verse Exam** and **Go to Home screen** buttons; Back also goes to the home screen — never back into the blocked app — and the screen closes by itself when the session ends.

---

## How automatic Focus works

Blocking happens only when **all five** are true: ① Focus Mode is on · ② Automatic Study Schedule Integration is on · ③ at least one app is chosen · ④ the Accessibility service is enabled **and really running** · ⑤ the phone's clock is inside a study session that is not completed or removed for today.

1. Whenever the sessions or the Focus settings change (and when the app opens or returns to the front), the app hands the blocker a small **plan**: *on/off*, the chosen package names and the sessions' **rules** — date and time, weekly days, end date, completed and removed days, and the **subject as a label**. It does **not** contain titles, notes or account data.
2. The **blocker keeps the plan on the phone** (app-private, not backed up) and evaluates it against the **phone's own clock**. It is **designed** not to need the app to be open, to reload the plan after a restart or when Android recreates the process, and to re-check at once after a time-zone, daylight-saving or manual clock change (the rules are tested on the JVM, including the 23- and 25-hour daylight-saving days; the restart behaviour has **not** been watched on a real phone yet).
3. The Accessibility service receives only *"a window came to the front"* (the package name). If the package is one of the chosen apps and the plan says a session is running, the block screen is shown. When the session ends the apps are **released automatically**; sessions that **touch or overlap** are treated as one unbroken run, so Focus stays on with **no gap** between them, and the run's end is the release time.
4. **Editing** the running session, **deleting** it, **completing** it, switching Focus off, or losing the permission takes effect **immediately** (the plan is re-evaluated and re-sent; the card shows the real state reported by the blocker).
5. Time is the phone's local time; sessions are wall-clock times ("20:00"), so a phone in another time zone sees the same plan at the same local clock time.

---

## Permission, privacy and Google Play

* **One special access: the Accessibility service**, switched on by the student in *Android Settings → Accessibility → Tech Verse Focus Mode*. The app first shows a **prominent disclosure** (what is used and why, in plain words — *"only for detecting which of the apps you selected is in the foreground and for enforcing Focus Mode"*) with **Agree** / **Not now**; only *Agree* opens Android's settings. When the student comes back, the app **re-checks the real state** and shows an accurate status.
* **No `<uses-permission>`**, and **no `QUERY_ALL_PACKAGES`**: package visibility is declared with `<queries>` (launcher apps, home apps, Settings). The service asks only for `typeWindowStateChanged`, `canRetrieveWindowContent="false"`, no gestures, no key filtering, no screenshots. It **never reads, captures or sends** anything shown in other apps; the plugin has no network code.
* **Google Play.** Google requires an app that uses the Accessibility API for something other than assistive technology to complete the **Permissions Declaration** in Play Console and to show the in-app disclosure described above. Whether Google *approves* a study-blocking use is Google's decision and cannot be promised here. Until then distribute the APK directly (the existing GitHub workflow does).
* **Android 13+, APK installed outside Google Play:** Android may grey out the switch (*"Restricted setting"*). The student opens *App info → ⋮ → Allow restricted settings* once; the card explains this and has an **Open app info** button.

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

* Focus Mode is a **study aid, not a lock.** Android lets the person switch the Accessibility service off, force-stop or uninstall the app; the app **cannot prevent that** and never says it can.
* Some phone makers' battery savers stop accessibility services; the card then says *not running* until the service is started again (switch it off and on in Accessibility settings, or restart the phone).
* When the service (re)connects, Android does not say which app is already in front, so an app that was **already open** is caught at the next window change (or when the student leaves it and comes back).
* Showing the block screen means the accessibility service starts an activity while another app is in front. Google's documentation of *background activity starts* does **not** list accessibility services among its exemptions, so on some Android versions or phones Android may silently refuse it. The blocker therefore waits about a second and, if the block screen did not appear, **sends the student to the home screen and shows a short message** ("Focus Mode: this app is blocked until hh:mm") — the chosen app is still taken off the screen, only the full "Time to Focus!" screen is missing. **Which of the two happens on which Android version has not been tested on a real phone** (see below).
* Only apps that have a launcher icon are offered. Apps that must work (dialer, emergency, Settings, keyboards, launchers, this app) are never blocked.

---

## What was verified, and what was not

**Run for real (numbers from the final run in this project):**
| Check | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`, strict) | no errors |
| `npm test` (includes the drift check of the shared website modules, the planner / Focus rules, the JavaScript ↔ Java comparison on shared vectors, static checks of the manifest / accessibility config / resources / bridge, the Java rule tests run with `javac` + `java`, and static wiring of the screens) | **270 / 270** |
| `npm run build` (Vite production build) | OK |
| `npm run android:sync` (Capacitor sync + patch) and `node scripts/android.mjs verify-plugins` | OK — Capacitor lists `tve-focus-mode` among its plugins; a **brand-new** Android project generated from scratch (`npm ci` → `android:init`) links the plugin by itself, so the native code **survives regeneration** and no generated file is edited by hand |
| Browser end-to-end run of the **real app code** in Chromium (`npm run test:e2e`; Android-only parts are scripted test doubles) | **248 / 248** — the 108 existing checks (exam flow, sign-in, lock/splash, admin) unchanged, plus **140 new** ones: creating, validating, overlaps, weekly repeats, day/week/upcoming/calendar, completing/editing/rescheduling/deleting, the Focus card, the app picker, the permission flow, **an evening of automatic activation/release driven by a fake clock**, editing/deleting/completing the running session, permission loss, restart behaviour, account isolation, sign-out, damaged data, offline, a full disk, another time zone, tablet, dark theme, tap sizes |
| Scope: `diff -rq` against the uploaded project | **no difference outside `mobile-app/`** (website, root workflow and Firebase rules are byte-identical) |

**NOT verified — do not assume these work until you have tried them:**
* **No APK was built.** The sandbox this was written in has no Android SDK and cannot reach Google's/Maven's build servers, so the Gradle build did not run (the project's GitHub *Android APK* workflow is the first real build).
* **Native blocking was NOT tested on a real phone or an emulator.** The Java was compiled only against hand-written API-signature stubs, its pure rules were run on the JVM, and its manifest/resources/bridge were checked statically. The browser tests use a *scripted stand-in* for the plugin; they prove the app's screens, rules and the hand-over of the plan, **not** that Android really shows the block screen.
* Not run on a device: the accessibility service lifecycle, starting the block screen from the service, behaviour after a reboot, OEM battery savers, Android 13+ "Restricted setting".
* An independent code review by separate reviewers was attempted but could not be completed (usage limit); the review that was done is the author's own.

---

## Test it on a phone (checklist)

1. Build a debug APK (`npm run android:debug`, or the GitHub **Android APK** workflow) and install it. Sign in as a student.
2. **Home** shows the *Study Planner* card → open it → *Create Study Plan* → add a session that **covers the current time** (e.g. now → +30 min, subject "Mathematics").
3. **Settings → Study & Productivity → Focus Mode** → switch on → in the picker choose a harmless app (e.g. Chrome, a game) → *Done*.
4. The card must say **App blocking is not active** (permission missing). Tap **Allow in Accessibility settings** → read the disclosure → **Agree**.
5. In Android: *Accessibility → Tech Verse Focus Mode* → on. (Android 13+ sideloaded: if greyed out, *App info → ⋮ → Allow restricted settings* first.) Return to Tech Verse.
6. The card must now say **Focus is active — Blocking 1 app until hh:mm · Mathematics**.
7. Open the chosen app → the **Time to Focus!** screen appears (subject, end time, "Stay Focused. Achieve More."). Open an app you did **not** choose, Settings and the dialer → they open normally.
8. Press Home, wait (or edit the session's end time to 2 minutes from now): when the session ends the chosen app **opens normally** again.
9. Create two sessions back to back (e.g. 10:00–10:05, 10:05–10:10): the chosen app stays blocked across 10:05 with no gap.
10. During a session: edit it, delete it, mark it completed → blocking stops at once. Turn the Accessibility service off → the card says **not active / not allowed**.
11. Close Tech Verse from Recents and, separately, restart the phone during a session → blocking continues (after a restart Android starts the service by itself; check the card says active).
12. Sign out → the chosen app opens normally; sign in as another account → no sessions of the first account are visible.

Please report anything that differs — especially steps 7, 8 and 11, which are the ones that only a real device can confirm.

---

## Where the code is

| Area | Files (all under `mobile-app/`) |
|---|---|
| Planner rules (pure TypeScript) | `src/core/study/{dates,types,planner,store,form}.ts`, `src/core/account-store.ts` |
| Focus rules, status, hand-over to the blocker | `src/core/focus/{apps,prefs,schedule,native,status,sync,icons}.ts` |
| State | `src/state/study.tsx` (one provider around the app: sessions, Focus prefs, clock, blocker status) |
| Screens | `src/pages/student/StudyPlanner.tsx` (route `/study`), `src/ui/study/*`, `src/ui/focus/*`; wired into `App.tsx`, `pages/student/Home.tsx`, `pages/student/Settings.tsx`; styles appended to `ui/theme.css`; `Sheet` got an optional `tall` prop in `ui/kit.tsx` |
| Native plugin | `plugins/tve-focus-mode/` (Capacitor plugin, 9 Java classes, manifest, resources, README, JVM tests) — linked by `"tve-focus-mode": "file:plugins/tve-focus-mode"`; `scripts/android.mjs` gained the read-only `verify-plugins` step |
| Tests | `tests/study-*.test.ts`, `tests/focus-*.test.ts`, `tests/native-*.test.ts`, `tests/android-focus-link.test.ts`, `tests/study-ui-static.test.ts`, browser suite `tests/e2e/study_focus.py` |
