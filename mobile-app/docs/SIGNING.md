# Signing and updating the Android app (free)

## Why "uninstall the old app first" happens — and how it is prevented
Android installs a new APK **over** the installed app (an *update*: the student stays signed in and keeps the data) only when all three are true:

1. the **package name** is the same (`com.techverse.exam` — every build, debug or release, has exactly this id);
2. the APK is signed with the **same key**;
3. its **version code** is **higher** than the installed one.

If one of them fails, the phone answers *"App not installed"* and the only way out is to uninstall the old copy. This project now guarantees all three for every build:

| Rule | How it is guaranteed |
| --- | --- |
| Same package name | one fixed id, no `.debug` suffix |
| Same key | **one key signs everything** — debug *and* release, on GitHub Actions and on your computer. Order: your private key from the repository secrets → `android/keystore.properties` → the fixed project key `resources/android/debug.keystore`. Before, a build on a fresh GitHub runner could end up with a random key, and a debug APK could never replace a release APK. |
| Higher version code | the code is the **build time in minutes** since 2025-01-01 (about 1 000 000 in December 2026), so every new build is higher than every earlier one — also after a re-run, a restarted run counter or a build on your own computer |

The workflow **proves** it on every run (Actions → the run → *Summary* and the step logs):

* **Check the signing key** — shows which key will be used; a wrong password/alias fails here within a minute.
* **Validate the APK** — reads the finished APK and **stops the build** if it is not signed with that key.
* **Will this APK update the previous build?** — compares with the previous release and says *"Installs over build-N as an update"* or warns that the key/version code differs.
* Every release's notes end with a hidden record of the key fingerprint and version code, which is what the next build compares itself with.

After installing, **Profile → Settings → About this app** shows `Version 1.0.0 · build N` — a quick way to see that the new build is really the one running.

## The one-time exception
A phone that still holds an APK from **before this change** (a build with a random key, or an app made with another tool that used the same package name) must uninstall it **once**. After that, updates install over each other for good.

Also: Android never installs an **older** build over a newer one (lower version code). Install the newest build, or uninstall first.

### "App not installed" — what to check
| Cause | What to do |
| --- | --- |
| The old copy was signed with a different key | uninstall it once, install the new APK |
| You are installing an older build over a newer one | install the newest build from the Releases page |
| The app is also installed in another user / work profile | remove it there too |
| Not enough free storage | free some space |

## Using your own private key (recommended before you give the app to many people)
The fixed project key is **public** (it is in the repository, password `android`). That is fine for testing and for handing the APK to a few people you know, but anyone could build an APK that Android accepts as an update of yours. For wide distribution use your own key:

> **Switching keys changes the signature once, so everyone must uninstall once. Do it before you distribute widely — and then never change the key again.** Keep the keystore backed up in two safe places: if you lose it you can never update the installed app.

### 1. Create the key (once)
Needs the JDK (`keytool` comes with it):
```bash
keytool -genkeypair -v -keystore tve-release.jks -alias tve -keyalg RSA -keysize 2048 -validity 10000
```
Choose strong passwords and remember the alias (`tve`). Never put this file or the passwords in git — `.gitignore` already blocks `*.jks`, `*.keystore` and `keystore.properties`.

### 2. GitHub Actions
Add four repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the keystore as text: PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes("tve-release.jks"))` · Mac/Linux `base64 -w0 tve-release.jks` (line breaks in the pasted text are fine) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | `tve` |
| `ANDROID_KEY_PASSWORD` | the key password |

From then on **every** build — debug too — is signed with this key. Run **Actions → Android APK → Run workflow → release**, or push a tag such as `android-v1.0.0` (the APK is attached to a GitHub Release). Without the secrets, a `release` run stops with an explanation, and a tag push builds a debug APK signed with the project key.

### 3. On your own computer
Create `mobile-app/android/keystore.properties` (git-ignored):
```
storeFile=/full/path/to/tve-release.jks
storePassword=...
keyAlias=tve
keyPassword=...
```
Then `npm run android:release` → `dist-apk/TechVerseExam-<version>-release.apk`. Without any key file the build uses the project key, so it still installs over the GitHub builds.

## Checking which key a build uses
`node scripts/android.mjs signing-info` prints `source=` (`secret`, `keystore.properties` or `project-test-key`) and the SHA-256 fingerprint of the signing certificate. The same fingerprint appears in the workflow log, in the run summary and in each release's notes (first 16 characters). Two APKs update each other only when these match.

## Advanced
* `TVE_VERSION_CODE=<number>` forces a version code (1 … 2 100 000 000). Leave it unset: a forced code that is not higher than the installed one makes the phone refuse the update.
* The old `ANDROID_VERSION_CODE` variable (the GitHub run number) is ignored on purpose — a plain counter can restart or repeat.
