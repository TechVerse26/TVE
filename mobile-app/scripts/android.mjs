#!/usr/bin/env node
// Builds the Android app from the web build. Works the same on your PC and in GitHub Actions.
//   node scripts/android.mjs init            create the native android/ project (first time) and apply the app's settings
//   node scripts/android.mjs sync            copy the latest web build into android/ (creates it if missing)
//   node scripts/android.mjs build debug     → dist-apk/Tech_Verse_Exam_Click_Me_and_install_app_version_<version>.apk   (installable test build)
//   node scripts/android.mjs build release   → dist-apk/Tech_Verse_Exam_Click_Me_and_install_app_version_<version>.apk   (needs your signing key, see docs)
//   node scripts/android.mjs patch           re-apply the app's settings (icons, permissions, signing, version)
//   node scripts/android.mjs signing-info    print which key signs the APK (source=…, sha256=…) — every build uses the SAME key, so updates install over each other
//   node scripts/android.mjs verify-plugins  check that Capacitor linked the Focus Mode plugin (plugins/tve-focus-mode) into android/ (runs after init and sync)
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const android = join(root, "android");
const res = join(android, "app", "src", "main", "res");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const isWin = process.platform === "win32";
const APP_ID = process.env.APP_ID || "com.techverse.exam";
// The name of the finished APK file, as people see it on the Releases page and on their phone. The ONE place to rename it.
// The app's version (mobile-app/package.json) is added at the end: <APK_FILE_NAME>_<version>.apk. The build type (debug/release) is not in the
// file name; it is in the release title.
const APK_FILE_NAME = "Tech_Verse_Exam_Click_Me_and_install_app_version";
const log = (m) => console.log(m);
const warn = (m) => console.warn(`⚠ ${m}`);
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: root, shell: isWin, env: process.env, ...opts });
  if (r.error) die(`could not start "${cmd}": ${r.error.message}`);
  if (r.status !== 0) die(`${cmd} ${args.join(" ")} failed (exit ${r.status}).`);
}
const npx = isWin ? "npx.cmd" : "npx";
const read = (f) => readFileSync(f, "utf8");
const save = (f, s) => writeFileSync(f, s);

function ensureProject() {
  if (existsSync(android)) return;
  if (!existsSync(join(root, "dist"))) die('The web build is missing. Run "npm run build" first.');
  log("▸ Creating the native Android project (npx cap add android)…");
  run(npx, ["cap", "add", "android"]);
}

// Android installs an APK over an installed copy only if its versionCode is HIGHER than the installed one's. A plain counter (the GitHub run
// number, or the 1.0.0 → 10000 formula this script used before) can restart, repeat on a re-run, or sit below an older build — and then the
// phone answers "App not installed" until the old app is removed. So the code is the BUILD TIME in minutes since 2025-01-01 UTC: it grows with
// every build, on every machine, for every build type, and stays far below Android's limit of 2 100 000 000 (it is ~1 000 000 in Dec 2026).
// TVE_VERSION_CODE can force a value. The old ANDROID_VERSION_CODE (= run number) is deliberately ignored: it is what let codes go backwards.
const VERSION_CODE_EPOCH = Date.UTC(2025, 0, 1);
function versionCode() {
  const forced = (process.env.TVE_VERSION_CODE || "").trim();
  if (forced) {
    const n = Number(forced);
    if (!Number.isInteger(n) || n < 1 || n > 2100000000) die(`TVE_VERSION_CODE must be a whole number from 1 to 2100000000 (got "${forced}").`);
    return n;
  }
  return Math.floor((Date.now() - VERSION_CODE_EPOCH) / 60000);
}

// USE_BIOMETRIC: Fingerprint Unlock (androidx.biometric also declares it; declaring it here keeps the manifest explicit).
const PERMISSIONS = ["android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", "android.permission.POST_NOTIFICATIONS", "android.permission.USE_BIOMETRIC"];
const missingPermissionLines = (manifest) => PERMISSIONS.filter((p) => !manifest.includes(`"${p}"`)).map((p) => `    <uses-permission android:name="${p}" />`).join("\n");

function patchManifest() {
  const f = join(android, "app", "src", "main", "AndroidManifest.xml");
  if (!existsSync(f)) return warn("AndroidManifest.xml not found — skipped manifest settings.");
  let m = read(f);
  if (m.includes("<!-- TVE -->")) {
    // Patched by an earlier run: only top up permissions that were added since (for example USE_BIOMETRIC), never duplicate anything.
    const missing = missingPermissionLines(m);
    if (!missing) return;
    save(f, m.replace("<!-- TVE -->", `<!-- TVE -->\n${missing}`));
    return log("✓ manifest: added missing permissions");
  }
  const perms = missingPermissionLines(m);
  m = m.replace(/<\/manifest>/, `    <!-- TVE -->\n${perms}\n</manifest>`);
  m = m.replace('android:allowBackup="true"', 'android:allowBackup="false"'); // exam answers are kept in app storage — never restore them onto another phone
  m = m.replace(/<\/application>/, `        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="tvexam_default" />\n    </application>`);
  // tvexam://exams/<id> style links open the app
  m = m.replace(/<\/activity>/, `        <intent-filter>\n            <action android:name="android.intent.action.VIEW" />\n            <category android:name="android.intent.category.DEFAULT" />\n            <category android:name="android.intent.category.BROWSABLE" />\n            <data android:scheme="tvexam" />\n        </intent-filter>\n    </activity>`);
  save(f, m);
  log("✓ manifest: permissions, notification channel, tvexam:// links");
}

// ───────────────────────── signing: ONE key for every build ─────────────────────────
// Android updates an installed app only when the new APK is signed by the SAME key. A phone that holds a debug-key build refuses a release-key
// build (and the other way round) with "App not installed", and so does every build whose key a fresh CI runner invented on the spot.
// So every build — debug AND release — is signed by exactly one key, picked in this order:
//   1. your private key from the repository secrets (ANDROID_KEYSTORE_BASE64 + 3 more, see docs/SIGNING.md)
//   2. android/keystore.properties (a build on your own computer)
//   3. the fixed project key resources/android/debug.keystore (alias androiddebugkey, password android) — public, needs no setup
function readProps(file) {
  const out = {};
  for (const raw of read(file).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const i = line.search(/[=:]/);
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

// Decides which key signs this build and puts a copy of it in destDir. `env` = Gradle must be told through environment variables.
function resolveSigning(destDir) {
  const e = process.env;
  const secret = (e.ANDROID_KEYSTORE_BASE64 || "").replace(/\s+/g, "");
  if (secret) {
    const storePassword = e.ANDROID_KEYSTORE_PASSWORD || "";
    const keyAlias = e.ANDROID_KEY_ALIAS || "";
    if (!storePassword || !keyAlias) die("ANDROID_KEYSTORE_BASE64 is set, but ANDROID_KEYSTORE_PASSWORD and/or ANDROID_KEY_ALIAS is missing. Set all four signing secrets (docs/SIGNING.md) or remove them all.");
    const file = join(destDir, "tve-signing.keystore");
    writeFileSync(file, Buffer.from(secret, "base64"));
    return { source: "secret", file, storePassword, keyAlias, keyPassword: e.ANDROID_KEY_PASSWORD || storePassword, env: true };
  }
  const propsFile = join(android, "keystore.properties");
  if (existsSync(propsFile)) {
    const p = readProps(propsFile);
    if (p.storeFile) return { source: "keystore.properties", file: resolve(android, "app", p.storeFile), storePassword: p.storePassword || "", keyAlias: p.keyAlias || "", keyPassword: p.keyPassword || p.storePassword || "", env: false };
  }
  const bundled = join(root, "resources", "android", "debug.keystore");
  if (!existsSync(bundled)) die("resources/android/debug.keystore is missing. It is the fixed project key that lets every new APK install over the older one — restore it from the project zip (without it each build gets a random key and the phone asks to uninstall the old app).");
  const file = join(destDir, "tve-signing.keystore");
  copyFileSync(bundled, file);
  return { source: "project-test-key", file, storePassword: "android", keyAlias: "androiddebugkey", keyPassword: "android", env: true };
}

function describeSigning(s) {
  if (s.source === "secret") return "your private key (repository secrets)";
  if (s.source === "keystore.properties") return "your key from android/keystore.properties";
  return "the fixed project key (public — fine for testing and for handing the APK to people you know; use your own key before wide distribution, see docs/SIGNING.md)";
}

// SHA-256 of the signing certificate, as the APK will carry it (upper-case hex, no colons). null = keytool is not installed, so it cannot be checked.
// It also proves the password and alias are right, so a wrong secret fails now, not after ten minutes of Gradle.
function keySha256(s) {
  const r = spawnSync("keytool", ["-list", "-v", "-keystore", s.file, "-storepass:env", "TVE_STOREPASS", "-alias", s.keyAlias], { encoding: "utf8", shell: isWin, env: { ...process.env, TVE_STOREPASS: s.storePassword } });
  if (r.error) return null;
  if (r.status !== 0) {
    const why = `${r.stderr || ""}\n${r.stdout || ""}`.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("Picked up"))[0] || `keytool exit ${r.status}`;
    die(`The signing key (${s.source}) could not be opened — wrong password or alias? keytool said: ${why}. See docs/SIGNING.md.`);
  }
  const m = /SHA-?256:\s*((?:[0-9A-F]{2}:){31}[0-9A-F]{2})/i.exec(r.stdout || "");
  return m ? m[1].replace(/:/g, "").toUpperCase() : null;
}

// Puts the chosen key into android/ and tells Gradle where it is (environment variables are inherited by the gradlew child process).
function stageSigning() {
  const s = resolveSigning(android);
  keySha256(s);
  if (s.env) Object.assign(process.env, { ANDROID_KEYSTORE_PATH: s.file, ANDROID_KEYSTORE_PASSWORD: s.storePassword, ANDROID_KEY_ALIAS: s.keyAlias, ANDROID_KEY_PASSWORD: s.keyPassword });
  return s;
}

// `signing-info`: prints exactly two lines (source=…, sha256=…) so the workflow can compare the finished APK's certificate with the intended key.
function signingInfo() {
  const dir = mkdtempSync(join(tmpdir(), "tve-sign-"));
  try {
    const s = resolveSigning(dir);
    const sha = keySha256(s);
    if (!sha) console.error("keytool was not found, so the signing key fingerprint cannot be checked.");
    console.log(`source=${s.source}`);
    console.log(`sha256=${sha || ""}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const SIGN_BEGIN = "// >>> TVE-SIGNING (written by scripts/android.mjs, re-created on every run — do not edit)";
const SIGN_END = "// <<< TVE-SIGNING";
const SIGN_HOOK = "// TVE-SIGNING-HOOK";
const SIGN_BLOCK = [
  `    ${SIGN_BEGIN}`,
  "    // One key signs EVERY build (debug and release), so a newer APK always installs over an older one.",
  "    signingConfigs {",
  "        tve {",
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
  `    ${SIGN_END}`,
].join("\n");
const USE_KEY = "if (signingConfigs.tve.storeFile != null) { signingConfig signingConfigs.tve }";

// Removes everything an earlier run (this version or the previous one) added for signing, so the patch can be re-applied cleanly.
function stripSigningPatch(g) {
  const b = g.indexOf(SIGN_BEGIN), e = g.indexOf(SIGN_END);
  if (b >= 0 && e > b) {
    const nl = g.indexOf("\n", e);
    g = g.slice(0, g.lastIndexOf("\n", b) + 1) + (nl >= 0 ? g.slice(nl + 1) : "");
  }
  // the previous version: "// TVE-PATCH: …" followed by signingConfigs { release { … } } — remove that block, matching its braces
  const o = g.indexOf("// TVE-PATCH:");
  if (o >= 0) {
    const open = g.indexOf("{", o);
    if (open > 0) {
      let depth = 0, k = open;
      for (; k < g.length; k++) { if (g[k] === "{") depth++; else if (g[k] === "}" && --depth === 0) break; }
      g = g.slice(0, g.lastIndexOf("\n", o) + 1) + g.slice(k + 1).replace(/^[ \t]*\r?\n/, "");
    }
  }
  return g.split("\n").filter((l) => !l.includes(SIGN_HOOK) && !/signingConfigs\.release\.storeFile/.test(l)).join("\n");
}

function patchGradle() {
  const f = join(android, "app", "build.gradle");
  if (!existsSync(f)) return warn("app/build.gradle not found — skipped version/signing.");
  let g = stripSigningPatch(read(f));
  g = g.replace(/versionCode\s+\d+/, `versionCode ${versionCode()}`).replace(/versionName\s+"[^"]*"/, `versionName "${pkg.version}"`);
  if (/(\n[ \t]*)buildTypes\s*\{/.test(g)) {
    // the signing block goes before buildTypes; the debug and the release build type both use it
    g = g.replace(/(\n[ \t]*)buildTypes\s*\{/, (_m, ws) => `\n${SIGN_BLOCK}${ws}buildTypes {${ws}    debug { ${USE_KEY} } ${SIGN_HOOK}`);
    const at = g.search(/buildTypes\s*\{/);
    const tail = g.slice(at);
    if (/\brelease\s*\{/.test(tail)) g = g.slice(0, at) + tail.replace(/(\brelease\s*\{)/, `$1\n            ${USE_KEY} ${SIGN_HOOK}`);
    else warn("app/build.gradle has no release build type — only debug builds are signed with the project key.");
  } else warn("app/build.gradle has no buildTypes block — the signing hook was not applied (the workflow's signature check will stop the build).");
  save(f, g);
  log(`✓ gradle: version ${pkg.version} (code ${versionCode()}) and one signing key for debug + release builds`);
}

function patchResources() {
  const src = join(root, "resources", "android", "res");
  if (!existsSync(src)) return warn("resources/android/res missing — default Capacitor icons kept.");
  cpSync(src, res, { recursive: true, force: true });
  // the template ships bitmap splash images that get stretched; our splash is a navy layer-list with the centred logo
  for (const d of readdirSync(res).filter((x) => x.startsWith("drawable"))) {
    const p = join(res, d, "splash.png");
    if (existsSync(p)) rmSync(p);
  }
  const styles = join(res, "values", "styles.xml");
  if (existsSync(styles)) {
    let s = read(styles);
    if (!s.includes("windowSplashScreenBackground") && /<style name="AppTheme\.NoActionBarLaunch"[^>]*>/.test(s)) {
      s = s.replace(/(<style name="AppTheme\.NoActionBarLaunch"[^>]*>)/, '$1\n        <item name="windowSplashScreenBackground">@color/ic_launcher_background</item>');
      save(styles, s);
    }
  }
  log("✓ icons, adaptive icon and splash");
}

function patchFirebase() {
  const dest = join(android, "app", "google-services.json");
  let text = "";
  if (process.env.GOOGLE_SERVICES_JSON) {
    const raw = process.env.GOOGLE_SERVICES_JSON.trim();
    text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  } else if (existsSync(join(root, "google-services.json"))) text = read(join(root, "google-services.json"));
  if (!text) return warn("No google-services.json — the app builds and works, but push notifications stay off (see ANDROID-FIREBASE.md).");
  try {
    const j = JSON.parse(text);
    const pkgs = (j.client || []).map((c) => c?.client_info?.android_client_info?.package_name).filter(Boolean);
    if (!pkgs.includes(APP_ID)) warn(`google-services.json is for ${pkgs.join(", ") || "another app"}, but this app is ${APP_ID}. Register an Android app with exactly that package name in Firebase.`);
    if (j.project_info?.project_id && j.project_info.project_id !== "tvsaccount") warn(`google-services.json belongs to Firebase project "${j.project_info.project_id}", not the website's "tvsaccount".`);
  } catch { die("google-services.json is not valid JSON."); }
  save(dest, text);
  log("✓ google-services.json installed (push notifications enabled)");
}

function patch() { patchManifest(); patchGradle(); patchResources(); patchFirebase(); log(`✓ signing: every build is signed with ${describeSigning(stageSigning())}`); }

function build(kind) {
  if (!["debug", "release"].includes(kind)) die('Use "build debug" or "build release".');
  if (!existsSync(android)) die('No android/ project yet. Run "npm run android:sync" first.');
  const signing = stageSigning();
  log(`▸ Signing key for this ${kind} build: ${describeSigning(signing)}`);
  if (kind === "release" && signing.source === "project-test-key") warn("This release APK carries the shared public project key. Add your own key before you give it to many people (docs/SIGNING.md).");
  const gradlew = join(android, isWin ? "gradlew.bat" : "gradlew");
  if (!existsSync(gradlew)) die("gradlew not found inside android/ — re-run: npm run android:init");
  if (!isWin) { try { chmodSync(gradlew, 0o755); } catch { /* ignore */ } }
  log(`▸ Gradle assemble${kind === "release" ? "Release" : "Debug"} (first run downloads Gradle and the Android libraries — a few minutes)…`);
  run(isWin ? "gradlew.bat" : "./gradlew", [kind === "release" ? "assembleRelease" : "assembleDebug", "--stacktrace"], { cwd: android });
  const dir = join(android, "app", "build", "outputs", "apk", kind);
  const apk = readdirSync(dir).find((f) => f.endsWith(".apk"));
  if (!apk) die(`Gradle finished but no APK was found in ${dir}.`);
  const unsigned = apk.includes("unsigned");
  const outDir = join(root, "dist-apk");
  mkdirSync(outDir, { recursive: true });
  const name = `${APK_FILE_NAME}_${pkg.version}${unsigned ? "-unsigned" : ""}.apk`; // "-unsigned" only if the signing hook failed: such a file cannot be installed
  copyFileSync(join(dir, apk), join(outDir, name));
  log(`\n✓ APK ready: dist-apk/${name} (${(statSync(join(outDir, name)).size / 1048576).toFixed(1)} MB)`);
  if (unsigned) warn("This APK is NOT signed, so Android will refuse to install it (the signing hook did not apply to android/app/build.gradle). Run \"node scripts/android.mjs patch\" and build again.");
}

// ───────────────────────── the Focus Mode plugin must be linked by Capacitor ─────────────────────────
// plugins/tve-focus-mode is a LOCAL Capacitor plugin (package.json: "tve-focus-mode": "file:plugins/tve-focus-mode"). `cap add` and `cap sync`
// link it into the generated android/ project by themselves — capacitor.settings.gradle, app/capacitor.build.gradle, capacitor.plugins.json —
// exactly like @capacitor/haptics, so nothing in android/ is ever edited by hand and the plugin survives deleting and regenerating that folder.
// This only READS those generated files. It stops with a clear message when the link is missing (for example `npm install` was skipped),
// instead of producing an APK that silently has no app blocker.
const FOCUS_PLUGIN = { name: "tve-focus-mode", classpath: "com.techverse.focusmode.FocusModePlugin" };

function focusPluginProblems() {
  const problems = [];
  const settings = join(android, "capacitor.settings.gradle");
  const dependencies = join(android, "app", "capacitor.build.gradle");
  const registry = join(android, "app", "src", "main", "assets", "capacitor.plugins.json");
  if (!existsSync(settings)) problems.push("android/capacitor.settings.gradle is missing");
  else {
    const g = read(settings);
    const dir = new RegExp(`project\\(':${FOCUS_PLUGIN.name}'\\)\\.projectDir\\s*=\\s*new File\\('([^']+)'\\)`).exec(g);
    if (!g.includes(`include ':${FOCUS_PLUGIN.name}'`) || !dir) problems.push(`${FOCUS_PLUGIN.name} is not included in android/capacitor.settings.gradle`);
    else if (!existsSync(join(resolve(android, dir[1]), "build.gradle"))) problems.push(`android/capacitor.settings.gradle points at ${dir[1]}, which has no build.gradle`);
  }
  if (!existsSync(dependencies) || !read(dependencies).includes(`implementation project(':${FOCUS_PLUGIN.name}')`)) problems.push(`${FOCUS_PLUGIN.name} is not an app dependency in android/app/capacitor.build.gradle`);
  try {
    const list = JSON.parse(read(registry));
    if (!Array.isArray(list) || !list.some((p) => p && p.pkg === FOCUS_PLUGIN.name && p.classpath === FOCUS_PLUGIN.classpath)) problems.push(`${FOCUS_PLUGIN.classpath} is not registered in capacitor.plugins.json`);
  } catch { problems.push("android/app/src/main/assets/capacitor.plugins.json is missing or unreadable"); }
  return problems;
}

function verifyFocusPlugin() {
  const problems = focusPluginProblems();
  if (problems.length) die(`The Focus Mode plugin is not linked into the Android project:\n  - ${problems.join("\n  - ")}\nFix: run "npm install" (it links plugins/tve-focus-mode), then "npm run android:sync". Nothing in android/ has to be edited by hand.`);
  log(`✓ Focus Mode plugin is linked (${FOCUS_PLUGIN.name} → ${FOCUS_PLUGIN.classpath})`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "init") { ensureProject(); patch(); verifyFocusPlugin(); log("\n✓ Android project is ready. Next: npm run android:debug"); }
else if (cmd === "sync") { ensureProject(); log("▸ Copying the web build into Android (npx cap sync android)…"); run(npx, ["cap", "sync", "android"]); patch(); verifyFocusPlugin(); }
else if (cmd === "patch") { if (!existsSync(android)) die("No android/ project yet."); patch(); }
else if (cmd === "verify-plugins") { if (!existsSync(android)) die("No android/ project yet."); verifyFocusPlugin(); }
else if (cmd === "signing-info") signingInfo();
else if (cmd === "build") build(arg);
else die('Usage: node scripts/android.mjs <init | sync | patch | verify-plugins | signing-info | build debug|release>');
