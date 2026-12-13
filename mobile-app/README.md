# Tech Verse Exam — Android app

A native-feeling Android app (React + TypeScript + Ionic + Capacitor) for the Tech Verse Exam platform.
It is **not** a web view of the website: every screen is designed for phones and tablets. It talks to the **same Firebase project, the same Firestore data, the same accounts and the same admin roles** as the website — an exam created in the app appears on the website and the other way round.

The website in the repository root is untouched (see *What changed outside `mobile-app/`* below).

## What is inside

| Area | What you get |
| --- | --- |
| Sign-in | Email + password only (no Google / phone in the app): sign up, sign in, forgot password, email verification mail, change password, sign out, persistent session. Google-only accounts get a safe path: *Forgot password* adds a password to the **same** Firebase account (same UID, same data). |
| Student | Home (live / next exam with countdown, resume banner, notices, recent results), Exams (search + filters), Exam detail, **Exam player**, Result + mistake review, Results history, Schedule, Leaderboard, My progress, Subjects, Academic programs, Notices, Profile + edit, Settings (theme, push, password), Help Center, FAQ, About, What's new, Privacy, Terms, Credits |
| Exam player | Rules screen, server-corrected countdown, answers lock when chosen (same rule as the website), question palette, autosave, resume after the app is closed, auto-submit at time-up, confirm-before-submit, Android Back guard, safe retry when offline |
| Admin (phones + tablets) | Dashboard, Exams (publish / draft / cancel / registration / delete + full exam & question editor), Students (search, roll number, deactivate), Notices, Push notifications, Results by exam, Admins & roles (Super Admin), Activity log |
| Native | Native + animated splash (once per launch, reduced-motion aware), **Fingerprint Unlock** (Settings → Security & Authentication; see [docs/BIOMETRIC.md](docs/BIOMETRIC.md)), launcher icon, status bar, Back button, safe areas, keyboard, push (FCM), tvexam:// links, network banner, light / dark theme |
| Tablet | Navigation rail, two-column layouts, side-by-side exam workspace |
| Study Planner + Focus Mode | **Home → Study Planner**: plan study sessions (title, subject, date, start/end, notes, weekly repeat), day / week / upcoming views with a calendar, overlap warnings, completion and real progress. **Settings → Study & Productivity → Focus Mode**: choose distracting apps from the ones installed on the phone; during a planned session the Android app shows a "Time to Focus!" screen instead of them (the student switches on two things in Android's settings: **Usage access** and **Display over other apps** — no Accessibility service, so Google Play Protect lets the APK install). Data stays on the phone, per account — nothing is synced and the website is not involved. Read [docs/STUDY-FOCUS.md](docs/STUDY-FOCUS.md) first, including its limits and the on-device checklist. |

The exam rules (schedule status, eligibility order, scoring, shuffling, saved-attempt deadline, result document, `userStats`) are **the website's own code**: the pure modules are copied byte-for-byte from `../js` into `src/shared/web` (`npm run sync:shared`, drift-checked by `npm test`), and the exam engine is a line-for-line port that is tested against the website's engine.

## Quick start

```bash
cd mobile-app
npm install
npm run dev        # opens the app in a desktop browser (Chrome) — real Firebase data
npm test           # app rules + parity with the website's exam engine
```

## Get an APK (pick one)

### A. GitHub Actions — recommended, nothing to install
1. Push the whole project to your GitHub repository.
2. (Optional but needed for push notifications) add the secret `GOOGLE_SERVICES_JSON` — see [ANDROID-FIREBASE.md](ANDROID-FIREBASE.md).
3. GitHub → **Actions** → **Android APK** → **Run workflow** → `debug` → wait ~10 minutes.
4. Download the APK: the repository's main page → **Releases** (right side) → the newest entry (`build-N`) → tap `TechVerseExam-1.0.0-debug.apk` and open it on your phone (allow "install unknown apps"). No zip, and no GitHub sign-in is needed for a public repository. The same file is also kept for 30 days as an artifact of the run (**Artifacts** → `TechVerseExam-APK`, a zip).
   **A newer APK installs over the older one as an update** (the student stays signed in): every build, debug or release, uses the same package name, the same signing key and a higher version code than before — the workflow checks this and tells you in the run summary. If the phone still has an APK from before this was fixed, uninstall it once; after that never again. *Profile → Settings → About this app* shows `Version · build N` so you can see which build is running. Details: [docs/SIGNING.md](docs/SIGNING.md).
5. Signed release APK: follow [docs/SIGNING.md](docs/SIGNING.md), then run the workflow with `release`, or push a tag such as `android-v1.0.0` — the APK is attached to that GitHub Release automatically.

### B. On your own computer (Android Studio)
Requirements: Node 20+, JDK 21, Android Studio (installs the Android SDK).
```bash
cd mobile-app
npm install
npm run android:debug      # builds the web app, creates android/ the first time, builds the APK → dist-apk/
npm run android:open       # optional: open android/ in Android Studio and press Run ▶
```
`android/` is generated by Capacitor on the first run (`cap add android`) and then adjusted by `scripts/android.mjs` (icons, permissions, version, signing hook). It is safe to re-run.

## Distribute the APK for free
* **GitHub Releases**: every build is published automatically (a manual run as `build-N`, a pushed tag such as `android-v1.0.0` under that tag) — a download link you can share. No Play Store needed.
* **Your website**: upload the APK to any static folder (for example `/downloads/TechVerseExam.apk` in the website repository) and link to it.
Students install it once; later versions install over it because every build carries the **same key** and a **higher version code** (handled automatically). Before you hand the app to many people, switch to your own private key once ([docs/SIGNING.md](docs/SIGNING.md)) and keep that keystore safe.

## What you must configure by hand
1. **Push notifications (optional):** register the Android app `com.techverse.exam` in Firebase and add `google-services.json` — [ANDROID-FIREBASE.md](ANDROID-FIREBASE.md). Without it the app works fully; only push is off.
2. **Redeploy the website's API** (Vercel) once so `server/push/engine.js` includes the new Android block — required for push to show while the app is closed.
3. **Firebase web API key restrictions:** if you restricted the key to your website domains in Google Cloud Console, also allow the app origin `https://localhost/*` (Credentials → the browser key → HTTP referrers). Otherwise sign-in fails inside the app.
4. **Release signing key (optional):** only for a signed release APK — [docs/SIGNING.md](docs/SIGNING.md).
5. **Fingerprint Unlock — run `npm install` once and commit the refreshed `package-lock.json`.** The biometric plugin (`@aparajita/capacitor-biometric-auth` 9.1.2, the Capacitor 7 release) was added to `package.json`, but the lock file could not be regenerated offline; until it is, `npm ci` (GitHub Actions) refuses to run. Then `npm run android:sync` applies the new `USE_BIOMETRIC` permission. Details and a phone checklist: [docs/BIOMETRIC.md](docs/BIOMETRIC.md).

## Free-tier facts (no card needed)
* **Firebase Spark:** Firestore 50 000 reads and 20 000 writes per day, FCM unlimited. The app caches aggressively (5–10 min), uses server-side counts for the admin dashboard and never keeps unlimited listeners.
* **GitHub Actions:** unlimited for public repositories; 2 000 minutes/month for private ones. A build takes roughly 8–12 minutes and only runs when you start it or push an `android-v*` tag — never on a schedule.
* **Cloud Functions are not available on Spark**, so (exactly like the website) exam timing is a server-clock-corrected deadline kept on the device, and the real gates are the Firestore rules. See *Security notes*.

## Security notes
* The app never bypasses `firestore.rules`; every admin write is authorised by the same rules and roles (`users/{uid}.isAdmin`, `adminRoles/{uid}`) as the website. Hiding a screen in the app is only a convenience.
* No service-account key, VAPID secret or password is in the app. The Firebase web config in `src/core/firebase.ts` is the website's public config.
* Saved exam attempts on the phone are signed (the website's integrity check) and removed after a successful save, on sign-out and on `allowBackup=false`.
* Admin push calls go to the website's `/api/push/*` with the signed-in admin's ID token; the server re-checks the role.

## Known limits (honest list)
* Not in the mobile admin yet (use the website admin): bulk question import, Email Center, homepage content editor, academic program management, subject/category editor, leaderboard publishing, analytics exports, site settings / maintenance switch.
* Exam duration cannot be enforced server-side on the free plan (same as the website).
* **Focus Mode blocks apps with "Usage access" (to see which app is in front) and "Display over other apps" (to draw the "Time to Focus!" screen over it), run by a small foreground service. It is a study aid, not a lock** (the student can switch the two permissions off, force-stop or uninstall the app), it needs the student to allow both once in Android Settings, and it can need a few extra allowances on some phones (Xiaomi, Oppo, Vivo, Samsung …: autostart, background pop-ups, battery). It deliberately does **not** use an Accessibility service, because Google Play Protect blocks the installation of APKs that contain one (together with SMS and notification-listener access) on many phones. **The native blocking has not been run on a real phone or an emulator yet, and no APK was built where this was written** — follow the checklist in [docs/STUDY-FOCUS.md](docs/STUDY-FOCUS.md#test-it-on-a-phone-checklist) before relying on it.
* See [docs/TESTING-REPORT.md](docs/TESTING-REPORT.md) for exactly what was and was not run. The web app, the tests and the creation of the Android project were verified with a real `npm install`; the Gradle APK build runs on GitHub Actions, and nothing has been tested on a physical device yet.

## Project layout
```
mobile-app/
  src/core/       Firestore repositories, exam engine, flow rules, push, auth (no UI); study/ and focus/ = planner and Focus Mode rules
  plugins/        tve-focus-mode: the native Android blocker (Capacitor plugin, linked by package.json, survives regenerating android/)
  src/shared/web/ website modules copied verbatim (npm run sync:shared)
  src/state/      auth, student data, theme, hooks, study.tsx (Study Planner + Focus Mode state)
  src/ui/         design system (theme.css) + components
  src/pages/      auth/ student/ admin/ screens
  scripts/        sync-shared.mjs, android.mjs (init / sync / patch / build)
  resources/      launcher icon, adaptive icon and splash sources
  tests/          unit + parity tests, tests/e2e browser smoke test
  docs/           SIGNING.md, ADMIN-GUIDE.md, BIOMETRIC.md (fingerprint + splash), STUDY-FOCUS.md (planner + Focus Mode), TESTING-REPORT.md
```
