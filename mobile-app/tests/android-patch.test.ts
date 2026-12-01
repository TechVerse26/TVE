// scripts/android.mjs `patch` — the manifest gets the Fingerprint Unlock permission exactly once, also on projects that an earlier
// version of the script already patched (which used to be skipped because of the "already patched" marker).
// This runs the real script against a throw-away android/ skeleton; it does NOT build an APK (that needs the Android SDK).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The manifest `npx cap add android` generates (Capacitor 7 template, trimmed to what the script touches).
const TEMPLATE = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:supportsRtl="true"
        android:theme="@style/AppTheme">

        <activity
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode|navigation|density"
            android:name=".MainActivity"
            android:label="@string/title_activity_main"
            android:theme="@style/AppTheme.NoActionBarLaunch"
            android:launchMode="singleTask"
            android:exported="true">

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>

        </activity>
    </application>

    <!-- Permissions -->

    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`;

function project(manifest: string) {
  const dir = mkdtempSync(join(tmpdir(), "tve-android-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  cpSync(join(app, "scripts", "android.mjs"), join(dir, "scripts", "android.mjs"));
  cpSync(join(app, "package.json"), join(dir, "package.json"));
  if (existsSync(join(app, "resources"))) cpSync(join(app, "resources"), join(dir, "resources"), { recursive: true });
  const main = join(dir, "android", "app", "src", "main");
  mkdirSync(join(main, "res", "values"), { recursive: true });
  writeFileSync(join(main, "AndroidManifest.xml"), manifest);
  writeFileSync(join(main, "res", "values", "styles.xml"), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">\n        <item name="android:background">@drawable/splash</item>\n    </style>\n</resources>\n`);
  writeFileSync(join(dir, "android", "app", "build.gradle"), `apply plugin: 'com.android.application'\nandroid {\n    defaultConfig {\n        versionCode 1\n        versionName "1.0"\n    }\n}\n`);
  return { dir, manifestPath: join(main, "AndroidManifest.xml") };
}
const patch = (dir: string) => spawnSync(process.execPath, [join(dir, "scripts", "android.mjs"), "patch"], { cwd: dir, encoding: "utf8" });
const count = (text: string, needle: string) => text.split(needle).length - 1;
const PERMS = ["android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", "android.permission.POST_NOTIFICATIONS", "android.permission.USE_BIOMETRIC"];

test("first patch of a fresh project: every permission once, including USE_BIOMETRIC", () => {
  const p = project(TEMPLATE);
  try {
    const r = patch(p.dir); assert.equal(r.status, 0, r.stdout + r.stderr);
    const m = readFileSync(p.manifestPath, "utf8");
    for (const perm of PERMS) assert.equal(count(m, `"${perm}"`), 1, perm);
    assert.ok(m.includes("<!-- TVE -->"));
    assert.match(m, /android:allowBackup="false"/, "the existing hardening is untouched");
    assert.ok(m.indexOf("USE_BIOMETRIC") < m.indexOf("</manifest>"), "permissions stay inside <manifest>");
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("running patch again changes nothing (idempotent)", () => {
  const p = project(TEMPLATE);
  try {
    assert.equal(patch(p.dir).status, 0);
    const once = readFileSync(p.manifestPath, "utf8");
    assert.equal(patch(p.dir).status, 0);
    assert.equal(readFileSync(p.manifestPath, "utf8"), once);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("a project patched by the previous version of the script (marker present, no USE_BIOMETRIC) gets the new permission once, nothing is duplicated", () => {
  const p = project(TEMPLATE);
  try {
    assert.equal(patch(p.dir).status, 0);
    // turn the result into what the OLD script produced: same patch, without the biometric permission
    const old = readFileSync(p.manifestPath, "utf8").replace(/\s*<uses-permission android:name="android.permission.USE_BIOMETRIC" \/>/, "");
    assert.equal(count(old, "USE_BIOMETRIC"), 0); assert.ok(old.includes("<!-- TVE -->"));
    writeFileSync(p.manifestPath, old);
    const r = patch(p.dir); assert.equal(r.status, 0, r.stdout + r.stderr);
    const m = readFileSync(p.manifestPath, "utf8");
    for (const perm of PERMS) assert.equal(count(m, `"${perm}"`), 1, perm);
    assert.ok(count(m, "<!-- TVE -->") === 1 && m.trimEnd().endsWith("</manifest>"));
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});
