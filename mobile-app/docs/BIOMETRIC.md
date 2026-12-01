# Fingerprint Unlock and the start-up splash

This page explains how the two start-up features work, what you must do once, how they are tested, and what only a real phone can prove.

## 1. Fingerprint Unlock — what it is (and is not)

* A **local lock** in front of the Firebase session that Firebase already restored. It never signs anyone in, never stores a password or token, and never replaces the password.
* Turned on per account in **Settings → Security & Authentication → Fingerprint Unlock**. The choice is stored for that Firebase UID only, so another account on the same phone never inherits it.
* Uses the phone's own Android **BiometricPrompt** through the plugin `@aparajita/capacitor-biometric-auth`.

### Plugin choice (checked against the package itself)
| | |
| --- | --- |
| Package | `@aparajita/capacitor-biometric-auth` **9.1.2** — pinned exactly (no `^`) |
| Why this version | Its own `package.json` builds against Capacitor `^7.4.4` and `@capacitor/app ^7.1.0`; its README says "for Capacitor 7". This project locks `@capacitor/core 7.6.11` and `@capacitor/app 7.1.2`, so no second copy of Capacitor is installed and no Capacitor upgrade is needed. |
| Upgrading | Don't loosen the exact pin or jump to another major without first checking which Capacitor major that release targets (the 9.x line is the one built for Capacitor 7). |
| Android | `USE_BIOMETRIC` is added to the manifest by `scripts/android.mjs patch` (also on projects patched by an older version of that script). |

### One-time setup (on your computer)
```bash
cd mobile-app
npm install            # adds the plugin and refreshes package-lock.json — commit the new lock file
npm run android:sync   # copies the web build and applies the Android settings (incl. the permission)
npm run android:debug  # builds the debug APK
```
`package-lock.json` was **not** regenerated for this change (the sandbox that prepared it had no access to the npm registry). Until you run `npm install` once and commit the lock file, `npm ci` (used by GitHub Actions) will refuse to run because `package.json` and the lock file disagree.

### What the student sees
| Situation | Behaviour |
| --- | --- |
| Turning it on | Checks the phone → shows the system fingerprint dialog → **only a successful fingerprint saves the setting**. A wrong fingerprint, a cancel or a lockout saves nothing and says why. |
| Messages in Settings | "Fingerprint authentication is available." · "No fingerprint has been enrolled. Please configure fingerprint authentication in your device settings." · "Biometric hardware is unavailable on this device." · lock-screen-missing, face-only, lockout, plugin-missing and "Android app only" variants. |
| App start, signed-in, setting ON | Splash → **Welcome Back / Unlock with Fingerprint** screen → the system dialog opens by itself. No protected screen is even created until the fingerprint passes. |
| Fingerprint passes | The app checks that Firebase still accepts the session for **that account**. If it has expired, been revoked, disabled or belongs to someone else, the person is signed out and must use the password ("Your session has expired…"). Being offline does not count as invalid. |
| Fingerprint fails / cancelled / locked out | Stays locked. **Try again**, **Use password instead** (re-checks the password with Firebase without signing out — an exam in progress is untouched) and **Sign out** (with a warning that unsent exams on this phone are removed). |
| Fingerprint removed in device settings, or plugin missing | The prompt can't work; the screen leads with the password. After the password, the dead setting is switched off automatically so the student is never locked out again. |
| Fresh password sign-in | Already strong authentication — no fingerprint on top. |
| App sent to the background | A navy cover hides the screens at once. Back within **30 seconds** → nothing happens. Away **30 seconds or more** → the lock screen returns. The exam screens stay mounted but hidden and inert behind it, so an exam keeps its state and its timer rules. |
| Android Back on the lock screen | Sends the app to the background; never walks through the hidden screens. |
| A notification tapped on a locked cold start | The route is kept (`src/core/route-inbox.ts`) and opened right after unlocking, instead of being dropped because no screen existed yet. |
| Turning it off | Always possible from Settings and needs no fingerprint (a broken sensor can never trap the setting). |

### Security model — the honest limits
* Any fingerprint saved on the phone opens the app (that is how Android biometrics work). The Settings text says so.
* Only **strong** biometrics (Class 3, in practice a fingerprint) are accepted, with **no PIN/pattern fallback** inside the dialog. Face-only phones are told to add a fingerprint.
* The setting is an app-private yes/no in the WebView's storage, the same place as the theme and saved exam attempts. On a rooted phone someone with full access could remove it — this protects against casual access, not against a compromised phone. A damaged value counts as ON, never OFF.
* The Firebase session itself is stored by Firebase as before; Firestore security rules are unchanged and still decide what the server allows. The lock hides the screens; it does not grant or remove any server permission.
* The lock time rule (`BACKGROUND_LOCK_MS`, 30 s, in `src/core/biometric-lock.ts`) treats a clock that moved backwards as "away long enough".

## 2. Start-up splash

1. **Native splash** (navy + logo, from `resources/android/res`) is shown by Android while the WebView loads. `capacitor.config.ts` keeps it up (`launchAutoHide: false`) with a 250 ms fade (`launchFadeOutDuration`, which is what Android 12+ uses).
2. React mounts the **animated splash** (`src/ui/AppSplash.tsx`) in the same navy underneath it; after its first painted frame the native splash is hidden — no blank frame.
3. The official white logo fades and scales in, then "Tech Verse Exam" and a thin loader appear. It stays at least ~0.9 s, then fades onto the right screen (lock screen, sign-in or Home). It is shown **once per launch** and never on in-app navigation.
4. **Reduced motion** (Android "Remove animations" as exposed by the WebView's `prefers-reduced-motion`): no animation, no fade, a 0.25 s hold.
5. **If authentication never answers:** the native splash is already gone; after 6 s the screen says "Still starting…", after 12 s it offers **Try again**. If the app bundle itself never starts, a small script in `index.html` hides the native splash after 15 s and offers **Try again**.
6. The status bar stays navy while the splash is up and takes the theme colour when it hands over.

## 3. Tests — and what they do and don't prove

| Command (in `mobile-app/`) | Covers |
| --- | --- |
| `npm test` | Pure rules, no phone needed: fingerprint availability + messages, enable rule, per-account preferences, lock policy (restore, background, clock changes, account switching, sign-out), Firebase-session verdicts, splash timing, and the Android manifest patch. |
| `npm run test:e2e` | The **real app code in Chromium** with a scripted stand-in for the native plugins (start-up splash, Settings, lock screen, password fallback, expired session, background lock, exam kept intact, no listener leaks). |
| `npm run typecheck`, `npm run build` | Normal TypeScript / Vite checks (need `npm ci` first). |

**Not provable without a phone** (please test once on a real Android device): the real system fingerprint dialog and sensor, the native splash and its hand-over to the animated one on Android 12+ and on older versions, behaviour with several enrolled fingerprints, enrolling / removing a fingerprint while the app is open, OEM-specific biometric quirks, the real WebView's reduced-motion signal, recent-apps thumbnails, and the Gradle build / APK.

### Quick manual checklist on a phone
1. Settings → turn Fingerprint Unlock on → system dialog → confirmation message.
2. Close the app completely, open it → splash → Welcome Back → fingerprint → Home.
3. Use a wrong finger → stays locked → Try again → success.
4. Start an exam, switch to another app for > 30 s, come back → lock screen → fingerprint → same question, answer still selected, timer continued.
5. Remove all fingerprints in Android Settings, reopen the app → password route works and the setting turns itself off.
6. Turn Android "Remove animations" on → the splash shows without animation.
