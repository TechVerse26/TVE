// "A new APK must install as an UPDATE, not as a second app" — what scripts/android.mjs guarantees:
//   • every build type (debug AND release) is signed with ONE key, so a phone never sees two different signers
//   • the version code only ever grows (build time in minutes), whatever an old workflow still passes in
//   • a project patched by the previous version of the script is upgraded, nothing is duplicated
//   • the key is picked secrets → keystore.properties → fixed project key, and a wrong password/alias fails early with a clear message
// It runs the real script against a throw-away android/ skeleton that uses the real Capacitor 7 build.gradle; it does NOT run Gradle
// (that needs the Android SDK) — the workflow's "Validate the APK" step proves the finished APK carries the intended key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The version the script must write into build.gradle. Read from package.json, never typed here: a hard-coded "1.0.0" made this test
// fail (and with it the whole Android build) the moment the app's version was bumped to 1.0.1.
const appVersion: string = JSON.parse(readFileSync(join(app, "package.json"), "utf8")).version;
const hasKeytool = !spawnSync("keytool", ["-help"], { encoding: "utf8" }).error;

// The app/build.gradle `npx cap add android` generates (Capacitor 7, AGP 8.7) — copied from a real run.
const CAPACITOR_GRADLE = [
  "apply plugin: 'com.android.application'",
  "",
  "android {",
  '    namespace "com.techverse.exam"',
  "    compileSdk rootProject.ext.compileSdkVersion",
  "    defaultConfig {",
  '        applicationId "com.techverse.exam"',
  "        minSdkVersion rootProject.ext.minSdkVersion",
  "        targetSdkVersion rootProject.ext.targetSdkVersion",
  "        versionCode 1",
  '        versionName "1.0"',
  '        testInstrumentationRunner "androidx.test.runner.AndroidJUnitRunner"',
  "        aaptOptions {",
  "            ignoreAssetsPattern '!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~'",
  "        }",
  "    }",
  "    buildTypes {",
  "        release {",
  "            minifyEnabled false",
  "            proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'",
  "        }",
  "    }",
  "}",
  "",
  "dependencies {",
  "    implementation project(':capacitor-android')",
  "}",
  "",
].join("\n");

// What the PREVIOUS version of the script turned that file into (release-only signing, nothing for debug, version from package.json).
const PREVIOUS_SCRIPT_GRADLE = CAPACITOR_GRADLE
  .replace("versionCode 1", "versionCode 10000").replace('versionName "1.0"', 'versionName "1.0.0"')
  .replace("    buildTypes {", [
    "    // TVE-PATCH: release signing from keystore.properties or environment variables (never committed to git)",
    "    signingConfigs {",
    "        release {",
    "            def props = new Properties()",
    "            def propsFile = rootProject.file('keystore.properties')",
    "            if (propsFile.exists()) { propsFile.withInputStream { props.load(it) } }",
    "            def storePath = System.getenv('ANDROID_KEYSTORE_PATH') ?: props['storeFile']",
    "            if (storePath) {",
    "                storeFile file(storePath)",
    "                storePassword System.getenv('ANDROID_KEYSTORE_PASSWORD') ?: props['storePassword']",
    "                keyAlias System.getenv('ANDROID_KEY_ALIAS') ?: props['keyAlias']",
    "                keyPassword System.getenv('ANDROID_KEY_PASSWORD') ?: props['keyPassword']",
    "            }",
    "        }",
    "    }",
    "",
    "    buildTypes {",
  ].join("\n"))
  .replace("        release {\n            minifyEnabled", "        release {\n            if (signingConfigs.release.storeFile != null) { signingConfig signingConfigs.release }\n            minifyEnabled");

const MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:allowBackup="true" android:theme="@style/AppTheme">
        <activity android:name=".MainActivity" android:exported="true" android:theme="@style/AppTheme.NoActionBarLaunch" />
    </application>
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`;

function project(gradle = CAPACITOR_GRADLE) {
  const dir = mkdtempSync(join(tmpdir(), "tve-sign-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  cpSync(join(app, "scripts", "android.mjs"), join(dir, "scripts", "android.mjs"));
  cpSync(join(app, "package.json"), join(dir, "package.json"));
  cpSync(join(app, "resources"), join(dir, "resources"), { recursive: true });
  const main = join(dir, "android", "app", "src", "main");
  mkdirSync(join(main, "res", "values"), { recursive: true });
  writeFileSync(join(main, "AndroidManifest.xml"), MANIFEST);
  writeFileSync(join(main, "res", "values", "styles.xml"), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">\n        <item name="android:background">@drawable/splash</item>\n    </style>\n</resources>\n`);
  writeFileSync(join(dir, "android", "app", "build.gradle"), gradle);
  return { dir, gradle: join(dir, "android", "app", "build.gradle") };
}

/** Runs the script with a clean environment: none of the signing/version variables leak in from the machine running the tests. */
function run(dir: string, args: string[], extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of ["ANDROID_KEYSTORE_BASE64", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD", "ANDROID_KEYSTORE_PATH", "ANDROID_VERSION_CODE", "TVE_VERSION_CODE"]) delete env[k];
  return spawnSync(process.execPath, [join(dir, "scripts", "android.mjs"), ...args], { cwd: dir, encoding: "utf8", env: { ...env, ...extra } as NodeJS.ProcessEnv });
}
const count = (text: string, needle: string) => text.split(needle).length - 1;
const minutesNow = () => Math.floor((Date.now() - Date.UTC(2025, 0, 1)) / 60000);
const bundledKey = join(app, "resources", "android", "debug.keystore");
const fingerprintOf = (file: string, pass: string, alias: string) => {
  const r = spawnSync("keytool", ["-list", "-v", "-keystore", file, "-storepass", pass, "-alias", alias], { encoding: "utf8" });
  return /SHA256:\s*([0-9A-F:]+)/i.exec(r.stdout)![1].replace(/:/g, "").toUpperCase();
};

test("debug AND release builds are signed with the same key (one signing block, both build types hooked)", () => {
  const p = project();
  try {
    const r = run(p.dir, ["patch"]); assert.equal(r.status, 0, r.stdout + r.stderr);
    const g = readFileSync(p.gradle, "utf8");
    assert.equal(count(g, "signingConfigs {"), 1, "exactly one signingConfigs block");
    assert.match(g, /signingConfigs \{\s+tve \{/, "the shared key config");
    assert.equal(count(g, "TVE-SIGNING-HOOK"), 2, "the debug and the release build type both use it");
    assert.match(g, /buildTypes \{\s+debug \{ if \(signingConfigs\.tve\.storeFile != null\) \{ signingConfig signingConfigs\.tve \} \}/);
    assert.match(g, /release \{\s+if \(signingConfigs\.tve\.storeFile != null\) \{ signingConfig signingConfigs\.tve \} \/\/ TVE-SIGNING-HOOK\s+minifyEnabled false/);
    assert.ok(g.indexOf("signingConfigs {") < g.indexOf("buildTypes {"), "declared before it is used");
    assert.equal(count(g, "signingConfigs.release"), 0);
    assert.ok(existsSync(join(p.dir, "android", "tve-signing.keystore")), "the key is staged next to the project, where the config looks for it");
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("patching the build.gradle again changes nothing", () => {
  const p = project();
  try {
    assert.equal(run(p.dir, ["patch"], { TVE_VERSION_CODE: "1234567" }).status, 0);
    const once = readFileSync(p.gradle, "utf8");
    assert.equal(run(p.dir, ["patch"], { TVE_VERSION_CODE: "1234567" }).status, 0);
    assert.equal(readFileSync(p.gradle, "utf8"), once);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("a project patched by the previous script version is upgraded: old release-only block gone, nothing duplicated", () => {
  const p = project(PREVIOUS_SCRIPT_GRADLE);
  try {
    assert.ok(PREVIOUS_SCRIPT_GRADLE.includes("TVE-PATCH") && PREVIOUS_SCRIPT_GRADLE.includes("signingConfigs.release"), "fixture really is the old output");
    const r = run(p.dir, ["patch"], { TVE_VERSION_CODE: "1234567" }); assert.equal(r.status, 0, r.stdout + r.stderr);
    const g = readFileSync(p.gradle, "utf8");
    assert.equal(count(g, "TVE-PATCH"), 0); assert.equal(count(g, "signingConfigs.release"), 0);
    assert.equal(count(g, "signingConfigs {"), 1); assert.equal(count(g, "TVE-SIGNING-HOOK"), 2);
    assert.match(g, /versionCode 1234567/);
    // and it ends up exactly like a fresh project (apart from a blank line the old block left behind)
    const fresh = project();
    try {
      run(fresh.dir, ["patch"], { TVE_VERSION_CODE: "1234567" });
      assert.equal(g.replace(/\n{2,}/g, "\n"), readFileSync(fresh.gradle, "utf8").replace(/\n{2,}/g, "\n"));
    } finally { rmSync(fresh.dir, { recursive: true, force: true }); }
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("version code = build time in minutes: always growing, and the old run-number variable cannot pull it down", () => {
  const p = project();
  try {
    const lo = minutesNow();
    const r = run(p.dir, ["patch"], { ANDROID_VERSION_CODE: "7" }); // what the old workflow passed in: the GitHub run number
    const hi = minutesNow();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const code = Number(/versionCode (\d+)/.exec(readFileSync(p.gradle, "utf8"))![1]);
    assert.ok(code >= lo && code <= hi, `code ${code} should be the current build minute (${lo}..${hi})`);
    assert.ok(code > 10000, "above every code an earlier script version could have produced (1.0.0 → 10000)");
    assert.ok(code < 2100000000, "below Android's limit");
    assert.ok(readFileSync(p.gradle, "utf8").includes(`versionName "${appVersion}"`), `versionName still follows package.json (expected "${appVersion}")`);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("TVE_VERSION_CODE can force a code, and rejects nonsense", () => {
  const p = project();
  try {
    assert.equal(run(p.dir, ["patch"], { TVE_VERSION_CODE: "2000000" }).status, 0);
    assert.match(readFileSync(p.gradle, "utf8"), /versionCode 2000000/);
    for (const bad of ["abc", "0", "1.5", "2100000001"]) {
      const r = run(p.dir, ["patch"], { TVE_VERSION_CODE: bad });
      assert.notEqual(r.status, 0, bad); assert.match(r.stderr + r.stdout, /TVE_VERSION_CODE/, bad);
    }
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("signing-info without any secret: the fixed project key, with its real SHA-256", { skip: !hasKeytool && "keytool (JDK) not installed" }, () => {
  const p = project();
  try {
    const r = run(p.dir, ["signing-info"]); assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = r.stdout.trim().split(/\r?\n/);
    assert.equal(lines.length, 2, "only two lines, so the workflow can append them to $GITHUB_OUTPUT");
    assert.equal(lines[0], "source=project-test-key");
    assert.match(lines[1], /^sha256=[0-9A-F]{64}$/);
    assert.equal(lines[1], `sha256=${fingerprintOf(bundledKey, "android", "androiddebugkey")}`);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("a key from the repository secrets wins — even when the base64 was pasted with line breaks — and signs debug builds too", { skip: !hasKeytool && "keytool (JDK) not installed" }, () => {
  const p = project();
  try {
    const wrapped = readFileSync(bundledKey).toString("base64").replace(/(.{76})/g, "$1\n"); // like `base64` without -w0
    const secret = { ANDROID_KEYSTORE_BASE64: wrapped, ANDROID_KEYSTORE_PASSWORD: "android", ANDROID_KEY_ALIAS: "androiddebugkey" };
    const info = run(p.dir, ["signing-info"], secret); assert.equal(info.status, 0, info.stdout + info.stderr);
    assert.match(info.stdout, /^source=secret$/m);
    const patched = run(p.dir, ["patch"], secret); assert.equal(patched.status, 0, patched.stdout + patched.stderr);
    assert.match(patched.stdout, /private key \(repository secrets\)/);
    assert.equal(fingerprintOf(join(p.dir, "android", "tve-signing.keystore"), "android", "androiddebugkey"), fingerprintOf(bundledKey, "android", "androiddebugkey"));
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("a wrong secret fails at once with a clear message (not after ten minutes of Gradle)", { skip: !hasKeytool && "keytool (JDK) not installed" }, () => {
  const p = project();
  try {
    const b64 = readFileSync(bundledKey).toString("base64");
    const wrongPassword = run(p.dir, ["signing-info"], { ANDROID_KEYSTORE_BASE64: b64, ANDROID_KEYSTORE_PASSWORD: "nope", ANDROID_KEY_ALIAS: "androiddebugkey" });
    assert.notEqual(wrongPassword.status, 0); assert.match(wrongPassword.stderr, /could not be opened.*wrong password or alias/s);
    assert.ok(!wrongPassword.stderr.includes("nope"), "the password is never printed");
    const wrongAlias = run(p.dir, ["signing-info"], { ANDROID_KEYSTORE_BASE64: b64, ANDROID_KEYSTORE_PASSWORD: "android", ANDROID_KEY_ALIAS: "missing" });
    assert.notEqual(wrongAlias.status, 0); assert.match(wrongAlias.stderr, /could not be opened/);
    const noAlias = run(p.dir, ["signing-info"], { ANDROID_KEYSTORE_BASE64: b64, ANDROID_KEYSTORE_PASSWORD: "android" });
    assert.notEqual(noAlias.status, 0); assert.match(noAlias.stderr, /ANDROID_KEY_ALIAS/);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("android/keystore.properties (a build on your own computer) is used when there is no secret", { skip: !hasKeytool && "keytool (JDK) not installed" }, () => {
  const p = project();
  try {
    const own = join(p.dir, "my-own.keystore"); cpSync(bundledKey, own);
    writeFileSync(join(p.dir, "android", "keystore.properties"), `# my key\nstoreFile=${own.replace(/\\/g, "/")}\nstorePassword=android\nkeyAlias=androiddebugkey\nkeyPassword=android\n`);
    const r = run(p.dir, ["signing-info"]); assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^source=keystore\.properties$/m);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});

test("without the project key file the script refuses to continue (a random key would silently break updates)", () => {
  const p = project();
  try {
    rmSync(join(p.dir, "resources", "android", "debug.keystore"));
    const r = run(p.dir, ["patch"]);
    assert.notEqual(r.status, 0); assert.match(r.stderr, /debug\.keystore is missing/);
  } finally { rmSync(p.dir, { recursive: true, force: true }); }
});
