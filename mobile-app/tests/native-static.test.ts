// Focus Mode — static checks of the native plugin's files. They can't show that Android runs the blocker (that needs a phone), but they hold
// the promises that can be checked from the files alone: the manifest asks for no more than it needs — and in particular for none of the
// permissions that make Google Play Protect refuse to install an app from outside the Play Store — the native code reads only the name of the
// app in front, never other apps' content, never opens the network, and the JavaScript and Java halves of the bridge use the same method and
// field names (a typo in either would otherwise only show up on a phone, as "permission not allowed" forever).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFocusNative, parseAppList, parseStatus, type FocusPlugin } from "../src/core/focus/native";

const root = fileURLToPath(new URL("..", import.meta.url));
const plugin = join(root, "plugins", "tve-focus-mode");
const main = join(plugin, "android", "src", "main");
const javaDir = join(main, "java", "com", "techverse", "focusmode");
const read = (f: string) => readFileSync(f, "utf8");
const javaFiles = readdirSync(javaDir).filter((f) => f.endsWith(".java")).sort();
const stripXmlComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "");
/** Java without comments and string contents' comment-look-alikes: good enough to search for API names. */
const stripJavaComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"])\/\/.*$/gm, "$1");
const javaSource = (name: string) => stripJavaComments(read(join(javaDir, name)));

// ---------------------------------------------------------------------------------------------------------------- manifest
const manifestText = () => stripXmlComments(read(join(main, "AndroidManifest.xml")));

/**
 * What Focus Mode may ask Android for — and nothing else. PACKAGE_USAGE_STATS ("Usage access") and SYSTEM_ALERT_WINDOW ("Display over other
 * apps") are special access that the student switches on in Android Settings; the rest are ordinary permissions granted at install time.
 */
const EXPECTED_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  "android.permission.PACKAGE_USAGE_STATS",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.SYSTEM_ALERT_WINDOW",
];

test("manifest: package visibility through <queries> only; exactly the permissions Focus Mode needs; one service, one receiver, no screens", () => {
  const m = manifestText();
  assert.ok(!/QUERY_ALL_PACKAGES/.test(m), "no unrestricted package visibility");
  const permissions = [...m.matchAll(/<uses-permission\b[^>]*android:name="([^"]+)"/g)].map((x) => x[1]).sort();
  assert.deepEqual(permissions, EXPECTED_PERMISSIONS, "the plugin asks for exactly these — nothing more");
  assert.equal((m.match(/<uses-permission/g) ?? []).length, EXPECTED_PERMISSIONS.length, "no other kind of permission element either");
  assert.equal((m.match(/<service\b/g) ?? []).length, 1);
  assert.equal((m.match(/<receiver\b/g) ?? []).length, 1);
  assert.equal((m.match(/<(activity|activity-alias|provider)\b/g) ?? []).length, 0, "no screens of its own: the block screen is a window that the service draws");
  const queries = /<queries>([\s\S]*?)<\/queries>/.exec(m);
  assert.ok(queries, "<queries> is declared");
  const intents = (queries![1].match(/<intent>[\s\S]*?<\/intent>/g) ?? []).map((i) => i.replace(/\s+/g, " "));
  assert.equal(intents.length, 3, "exactly three queries: launcher apps, home screens, Settings");
  assert.ok(intents.some((i) => i.includes("android.intent.action.MAIN") && i.includes("android.intent.category.LAUNCHER")));
  assert.ok(intents.some((i) => i.includes("android.intent.action.MAIN") && i.includes("android.intent.category.HOME")));
  assert.ok(intents.some((i) => i.includes("android.settings.SETTINGS")));
});

test("manifest: the service is private, typed as a foreground service and explains itself; the boot receiver hears exactly two system broadcasts", () => {
  const m = manifestText();
  const service = /<service\b[\s\S]*?<\/service>/.exec(m)![0];
  assert.match(service, /android:name="com\.techverse\.focusmode\.FocusMonitorService"/);
  assert.match(service, /android:exported="false"/, "no other app can start it or bind to it");
  assert.match(service, /android:foregroundServiceType="specialUse"/);
  assert.ok(!/android:permission=/.test(service), "it is an ordinary service, not a system-bound one of any kind (no BIND_… permission)");
  assert.ok(!/<intent-filter/.test(service), "nothing can start it with an intent");
  const subtype = /<property\s+android:name="android\.app\.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"\s+android:value="([^"]+)"/.exec(service);
  assert.ok(subtype && subtype[1].length > 40, "the special-use subtype says what the service is for");
  const receiver = /<receiver\b[\s\S]*?<\/receiver>/.exec(m)![0];
  assert.match(receiver, /android:name="com\.techverse\.focusmode\.FocusBootReceiver"/);
  assert.match(receiver, /android:exported="false"/, "only the system's own broadcasts reach it");
  assert.deepEqual([...receiver.matchAll(/<action android:name="([^"]+)"/g)].map((x) => x[1]).sort(), ["android.intent.action.BOOT_COMPLETED", "android.intent.action.MY_PACKAGE_REPLACED"]);
  for (const c of ["FocusMonitorService", "FocusBootReceiver", "BlockOverlay"]) assert.ok(existsSync(join(javaDir, `${c}.java`)), `${c}.java exists`);
});

test("the plugin needs no resource files: the manifest refers to none, and there is no res/ folder (the screens are drawn in code)", () => {
  assert.ok(!/@(string|xml|style|color|drawable|mipmap|dimen|layout)\//.test(manifestText()), "the manifest refers to no resource");
  assert.ok(!existsSync(join(main, "res")), "no res/ folder");
  for (const f of javaFiles) assert.ok(!/(?<![\w.])R\.(string|xml|style|color|drawable|layout|id|mipmap|dimen)\b/.test(javaSource(f)), `${f} refers to none of the app's own resources (the phone's own android.R.* are fine)`);
});

// ---------------------------------------------------------------------------------------------------------------- Google Play Protect
/**
 * In some countries Google Play Protect refuses to install an app that comes from outside the Play Store (a browser, a file manager, a chat
 * app) when the app asks for any of these: "App blocked to protect your device", with no "Install anyway". The first version of Focus Mode
 * used an Accessibility Service and was stopped by exactly that on a student's phone. Google's list:
 * https://developers.google.com/android/play-protect/warning-dev-guidance
 */
export const PLAY_PROTECT_FLAGGED = ["RECEIVE_SMS", "READ_SMS", "BIND_NOTIFICATION_LISTENER_SERVICE", "BIND_ACCESSIBILITY_SERVICE"] as const;

/** The flagged permissions a manifest asks for — as a <uses-permission…> or as a component's android:permission. Comments and entries that remove one don't count. */
export function flaggedPermissions(manifest: string): string[] {
  const found = new Set<string>();
  for (const tag of stripXmlComments(manifest).match(/<[A-Za-z][\w:.-]*\b[^>]*>/g) ?? []) {
    if (/tools:node\s*=\s*"remove"/.test(tag)) continue;
    for (const m of tag.matchAll(/android:(?:name|permission)\s*=\s*"android\.permission\.([A-Z_]+)"/g)) {
      if ((PLAY_PROTECT_FLAGGED as readonly string[]).includes(m[1])) found.add(m[1]);
    }
  }
  return [...found].sort();
}

test("Play Protect check: the checker catches each flagged permission however it is declared, and ignores a comment or an entry that removes it", () => {
  for (const name of PLAY_PROTECT_FLAGGED) {
    assert.deepEqual(flaggedPermissions(`<manifest><uses-permission android:name="android.permission.${name}"/></manifest>`), [name], name);
    assert.deepEqual(flaggedPermissions(`<manifest><uses-permission-sdk-23\n  android:name="android.permission.${name}" /></manifest>`), [name], `${name} (sdk-23 form, split over lines)`);
    assert.deepEqual(flaggedPermissions(`<manifest><application><service android:name="x.Y" android:permission="android.permission.${name}"/></application></manifest>`), [name], `${name} as a service's permission`);
    assert.deepEqual(flaggedPermissions(`<manifest><!-- ${name}: only mentioned in a comment --></manifest>`), [], `${name} in a comment is not an ask`);
    assert.deepEqual(flaggedPermissions(`<manifest xmlns:tools="t"><uses-permission android:name="android.permission.${name}" tools:node="remove"/></manifest>`), [], `${name} being removed`);
  }
  assert.deepEqual(flaggedPermissions(`<manifest><uses-permission android:name="android.permission.INTERNET"/><uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW"/></manifest>`), []);
  assert.deepEqual(flaggedPermissions(`<manifest><uses-permission android:name="android.permission.READ_SMS"/><uses-permission android:name="android.permission.RECEIVE_SMS"/></manifest>`), ["READ_SMS", "RECEIVE_SMS"]);
});

/** Every manifest an Android build of this app merges that is available here: this plugin, each Capacitor plugin, Capacitor itself, and the app project if it exists. */
function manifestsOfTheBuild(): string[] {
  const out = [join(main, "AndroidManifest.xml")];
  const app = JSON.parse(read(join(root, "package.json"))) as { dependencies?: Record<string, string> };
  for (const name of Object.keys(app.dependencies ?? {})) {
    const dir = join(root, "node_modules", name);
    const meta = join(dir, "package.json");
    if (!existsSync(meta)) continue;
    const src = (JSON.parse(read(meta)) as { capacitor?: { android?: { src?: string } } }).capacitor?.android?.src;
    const f = src ? join(dir, src, "src", "main", "AndroidManifest.xml") : "";
    if (f && existsSync(f)) out.push(f);
  }
  for (const f of [join(root, "node_modules", "@capacitor", "android", "capacitor", "src", "main", "AndroidManifest.xml"), join(root, "android", "app", "src", "main", "AndroidManifest.xml")]) {
    if (existsSync(f)) out.push(f);
  }
  return [...new Set(out)];
}

test("Play Protect: no manifest of the Android build asks for SMS access, a notification listener or an accessibility service", () => {
  const files = manifestsOfTheBuild();
  assert.ok(files.length >= 6, `manifests found: ${files.length} (run npm ci first if this is low)`);
  assert.ok(files.some((f) => f.includes("capacitor-biometric-auth")) && files.some((f) => f.includes(`${join("@capacitor", "push-notifications")}`)), "the third-party and push plugins were looked at");
  for (const f of files) assert.deepEqual(flaggedPermissions(read(f)), [], `${f} asks for a permission that makes Google Play Protect refuse the install`);
});

test("Play Protect: the native code has no accessibility service, notification listener or SMS code, and ships no accessibility config", () => {
  const banned = /\bAccessibilityService\b|\bAccessibilityEvent\b|\bNotificationListenerService\b|BIND_ACCESSIBILITY_SERVICE|BIND_NOTIFICATION_LISTENER_SERVICE|\bRECEIVE_SMS\b|\bREAD_SMS\b|SMS_RECEIVED|accessibilityservice/;
  for (const f of javaFiles) assert.ok(!banned.test(javaSource(f)), `${f} must not use an accessibility service, a notification listener or SMS`);
  assert.ok(!existsSync(join(main, "res", "xml", "tvf_accessibility_service.xml")) && !existsSync(join(javaDir, "FocusAccessibilityService.java")) && !existsSync(join(javaDir, "BlockActivity.java")));
});

// ---------------------------------------------------------------------------------------------------------------- the XML files
/**
 * A small strict check for the XML the plugin ships. Android's resource compiler (aapt2) refuses files that a forgiving reader would accept —
 * for example "--" inside a comment, which once slipped into tvf_colors.xml. There is no Android SDK on every machine, so this runs everywhere.
 * Covers what Android resource and manifest files use: elements, quoted attributes, comments, the XML declaration, entities.
 */
export function xmlProblems(src: string): string[] {
  const problems: string[] = [];
  const lineOf = (at: number) => src.slice(0, at).split("\n").length;
  const NAME = "[A-Za-z_][\\w.:-]*";
  const TAG = new RegExp(`^<(/)?(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/)?>$`);
  const BARE_AMP = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;
  const stack: string[] = [];
  let roots = 0;
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    const text = src.slice(i, lt === -1 ? src.length : lt);
    if (BARE_AMP.test(text)) problems.push(`line ${lineOf(i)}: a bare "&" in text (write &amp;)`);
    if (text.trim() && stack.length === 0) problems.push(`line ${lineOf(i)}: text outside the root element`);
    if (lt === -1) break;
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      if (end === -1) { problems.push(`line ${lineOf(lt)}: a comment is never closed`); break; }
      const body = src.slice(lt + 4, end);
      if (body.includes("--") || body.endsWith("-")) problems.push(`line ${lineOf(lt)}: "--" inside a comment is not allowed in XML`);
      i = end + 3;
      continue;
    }
    if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt);
      if (end === -1) { problems.push(`line ${lineOf(lt)}: the <? … ?> declaration is never closed`); break; }
      i = end + 2;
      continue;
    }
    let q = "", gt = -1;
    for (let k = lt + 1; k < src.length; k++) {                         // the end of the tag: the first ">" outside quotes
      const c = src[k];
      if (q) { if (c === q) q = ""; } else if (c === '"' || c === "'") q = c; else if (c === ">") { gt = k; break; }
    }
    if (gt === -1) { problems.push(`line ${lineOf(lt)}: a tag is never closed`); break; }
    const raw = src.slice(lt, gt + 1);
    const m = TAG.exec(raw);
    if (!m) problems.push(`line ${lineOf(lt)}: not a well-formed tag: ${raw.replace(/\s+/g, " ").slice(0, 80)}`);
    else {
      const [, closing, tag, attrs, selfClosing] = m;
      if (closing) {
        if (stack.pop() !== tag) problems.push(`line ${lineOf(lt)}: </${tag}> does not match the element that is open`);
      } else {
        if (stack.length === 0 && ++roots > 1) problems.push(`line ${lineOf(lt)}: more than one root element`);
        const seen = new Set<string>();
        for (const a of attrs.matchAll(new RegExp(`(${NAME})\\s*=\\s*("[^"]*"|'[^']*')`, "g"))) {
          if (seen.has(a[1])) problems.push(`line ${lineOf(lt)}: attribute ${a[1]} given twice`);
          seen.add(a[1]);
          if (BARE_AMP.test(a[2])) problems.push(`line ${lineOf(lt)}: a bare "&" in attribute ${a[1]}`);
        }
        if (!selfClosing) stack.push(tag);
      }
    }
    i = gt + 1;
  }
  if (stack.length) problems.push(`<${stack[stack.length - 1]}> is never closed`);
  if (roots === 0) problems.push("no root element");
  return problems;
}

const xmlFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? xmlFiles(join(dir, e.name)) : e.name.endsWith(".xml") ? [join(dir, e.name)] : []));

test("the XML checker itself: catches what Android's resource compiler refuses (including the '--' in a comment that once broke the build)", () => {
  const good = '<?xml version="1.0" encoding="utf-8"?>\n<!-- fine - really -->\n<resources>\n  <string name="a">A &amp; B</string>\n  <item name=\'b\' />\n</resources>\n';
  assert.deepEqual(xmlProblems(good), []);
  const bad: [string, RegExp][] = [
    ["<r><!-- the --c-bg colour --></r>", /"--" inside a comment/],
    ["<r><!-- ends with a dash ---></r>", /"--" inside a comment/],
    ["<r><a></r>", /does not match/],
    ["<r><a></a>", /never closed/],
    ["<r a=b></r>", /not a well-formed tag/],
    ["<r a=\"1\" a=\"2\"></r>", /given twice/],
    ["<r>fish & chips</r>", /bare "&"/],
    ["<r a=\"x & y\"></r>", /bare "&" in attribute/],
    ["<r></r><s></s>", /more than one root/],
    ["text<r></r>", /text outside/],
    ["<r a=\"<\"></r>", /not a well-formed tag/],
    ["<r><!-- never closed </r>", /never closed/],
    ["", /no root/],
  ];
  for (const [src, re] of bad) assert.ok(xmlProblems(src).some((p) => re.test(p)), `${JSON.stringify(src)} → ${JSON.stringify(xmlProblems(src))}`);
});

test("the plugin's manifest is well-formed XML", () => {
  assert.deepEqual(xmlProblems(read(join(main, "AndroidManifest.xml"))), [], "AndroidManifest.xml");
});

// ---------------------------------------------------------------------------------------------------------------- what the native code may and may not do
test("native code: never reads other apps' content, never opens the network, never runs programs or changes phone settings", () => {
  assert.ok(javaFiles.length >= 11, `the plugin's classes: ${javaFiles.join(", ")}`);
  const forbidden: [RegExp, string][] = [
    [/AccessibilityNodeInfo|getRootInActiveWindow|getWindows\s*\(|getSource\s*\(|findFocus|getContentDescription|getViewIdResourceName/, "reads what is on another app's screen"],
    [/\.getText\s*\(\s*\)/, "reads event text"],
    [/dispatchGesture|takeScreenshot|performAction\s*\(|performGlobalAction/, "acts inside other apps"],
    [/java\.net\.|HttpURLConnection|HttpsURLConnection|okhttp|\bSocket\b|WebView|URLConnection|android\.net\.http/, "network"],
    [/Runtime\.getRuntime|ProcessBuilder|\.exec\s*\(/, "runs programs"],
    [/Settings\.(Secure|Global|System)\.put|WRITE_SECURE_SETTINGS|DevicePolicyManager|killBackgroundProcesses|forceStopPackage|setComponentEnabledSetting|setApplicationEnabledSetting|PackageInstaller|deletePackage/, "changes phone settings or other apps"],
    [/getRunningTasks|getRunningAppProcesses|getInstalledApplications|getInstalledPackages|MediaProjection|getRecentTasks/, "uses a more intrusive API than needed"],
    [/ContactsContract|CallLog|SmsManager|Telephony|LocationManager|android\.hardware\.camera|MediaRecorder|AudioRecord|ClipboardManager/, "touches personal data"],
  ];
  for (const f of javaFiles) {
    const src = javaSource(f);
    for (const [re, why] of forbidden) assert.ok(!re.test(src), `${f}: ${why} (${re})`);
  }
});

test("usage data: only Android's event log is asked (queryEvents), only 'an activity came to the front' is used, and only by the monitor service", () => {
  for (const f of javaFiles) {
    if (f !== "FocusMonitorService.java") assert.ok(!/UsageStatsManager|UsageEvents|queryEvents/.test(javaSource(f)), `${f} must not read usage data`);
  }
  const svc = javaSource("FocusMonitorService.java");
  assert.match(svc, /\.queryEvents\(/);
  assert.ok(!/queryUsageStats|queryAndAggregateUsageStats|queryEventStats|queryConfigurations|getAppStandbyBucket|queryEventsForSelf|\bUsageStats\b/.test(svc), "no aggregated usage statistics, no history");
  const used = [...svc.matchAll(/UsageEvents\.Event\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)], ["ACTIVITY_RESUMED"], "the one record type used is 'an activity came to the front'");
  // what is kept from those records is one package name and one time (ForegroundTracker), nothing is written anywhere
  const tracker = javaSource("ForegroundTracker.java");
  assert.ok(!/File|Stream|SharedPreferences|Log\./.test(tracker), "the tracker keeps its answer in memory only, and does not log it");
  assert.ok(!/File(Output|Writer)|openFileOutput|SharedPreferences|getSharedPreferences|SQLite/.test(svc), "the monitor service stores nothing");
});

test("native code: the only screens it opens are three Settings pages, this app's info page, the home screen and this app — and it hears only the system's own broadcasts", () => {
  const actions = new Set<string>();
  for (const f of javaFiles) for (const m of javaSource(f).matchAll(/\b(?:Settings|Intent)\.(ACTION_[A-Z_]+)/g)) actions.add(m[1]);
  assert.deepEqual([...actions].sort(), [
    "ACTION_APPLICATION_DETAILS_SETTINGS", "ACTION_APP_NOTIFICATION_SETTINGS", "ACTION_BOOT_COMPLETED", "ACTION_DATE_CHANGED", "ACTION_MAIN",
    "ACTION_MANAGE_OVERLAY_PERMISSION", "ACTION_MY_PACKAGE_REPLACED", "ACTION_SCREEN_ON", "ACTION_SETTINGS", "ACTION_TIMEZONE_CHANGED", "ACTION_TIME_CHANGED",
    "ACTION_USAGE_ACCESS_SETTINGS", "ACTION_USER_PRESENT",
  ].sort());
  // the clock receiver is registered for the system only
  assert.match(javaSource("FocusMonitorService.java"), /RECEIVER_NOT_EXPORTED/);
});

test("native code: this app's own package name is never hard-coded outside the static never-blocked list (APP_ID can be changed at build time)", () => {
  for (const f of javaFiles) {
    if (f === "FocusPolicy.java") continue;
    assert.ok(!javaSource(f).includes("com.techverse.exam"), `${f} must ask Android for its package name (getPackageName) instead`);
  }
});

test("native code: the package gets its own namespace and compiles against the same SDK the app uses", () => {
  const gradle = read(join(plugin, "android", "build.gradle"));
  assert.match(gradle, /namespace "com\.techverse\.focusmode"/);
  assert.match(gradle, /apply plugin: 'com\.android\.library'/);
  assert.match(gradle, /implementation project\(':capacitor-android'\)/);
  assert.match(gradle, /minSdkVersion project\.hasProperty\('minSdkVersion'\) \? rootProject\.ext\.minSdkVersion : 23/, "follows the app's min SDK, falling back to 23");
});

// ---------------------------------------------------------------------------------------------------------------- the plugin as a Capacitor package
test("plugin package: a local Capacitor plugin (capacitor.android.src), listed in the app's package.json, so `cap sync` links it by itself", () => {
  const p = JSON.parse(read(join(plugin, "package.json"))) as { name: string; capacitor?: { android?: { src?: string } }; files?: string[] };
  assert.equal(p.name, "tve-focus-mode");
  assert.equal(p.capacitor?.android?.src, "android");
  assert.ok(existsSync(join(plugin, p.capacitor!.android!.src!, "build.gradle")), "the Gradle library module is where package.json says");
  const app = JSON.parse(read(join(root, "package.json"))) as { dependencies: Record<string, string> };
  assert.equal(app.dependencies["tve-focus-mode"], "file:plugins/tve-focus-mode", "installed from the local folder, like any other Capacitor plugin");
  const lock = JSON.parse(read(join(root, "package-lock.json"))) as { packages: Record<string, { resolved?: string; link?: boolean }> };
  assert.equal(lock.packages["node_modules/tve-focus-mode"]?.resolved, "plugins/tve-focus-mode", "the lock file knows it (npm ci works)");
  assert.equal(lock.packages["node_modules/tve-focus-mode"]?.link, true);
});

// ---------------------------------------------------------------------------------------------------------------- the two halves of the bridge agree
const pluginJava = read(join(javaDir, "FocusModePlugin.java"));
const between = (src: string, from: RegExp, to: RegExp): string => {
  const a = from.exec(src);
  assert.ok(a, `${from} found`);
  const rest = src.slice(a!.index);
  const b = to.exec(rest.slice(a![0].length));
  return b ? rest.slice(0, a![0].length + b.index) : rest;
};
const putKeys = (block: string) => [...block.matchAll(/\.put\("(\w+)"/g)].map((m) => m[1]);

test("bridge: every @PluginMethod in Java is used by the TypeScript wrapper, and the wrapper calls nothing Java doesn't have", async () => {
  const javaMethods = [...pluginJava.matchAll(/@PluginMethod\s+public void (\w+)\(/g)].map((m) => m[1]).sort();
  assert.deepEqual(javaMethods, ["clearSnapshot", "getIcons", "getStatus", "listApps", "openAppSettings", "openNotificationSettings", "openOverlaySettings", "openUsageAccessSettings", "previewBlockScreen", "setSnapshot"]);
  const called = new Set<string>();
  const proxy = new Proxy({}, {
    get: (_t, name: string) => name === "addListener" ? async () => ({ remove: async () => {} }) : async (arg?: unknown) => { called.add(name); return name === "getIcons" ? { icons: {} } : arg === undefined ? {} : {}; },
  }) as unknown as FocusPlugin;
  const n = createFocusNative({ plugin: () => proxy, available: () => true });
  await n.status(); await n.setPlan("{}"); await n.clearPlan(); await n.listApps(); await n.icons(["a.b"]);
  await n.openUsageAccessSettings(); await n.openOverlaySettings(); await n.openNotificationSettings(); await n.openAppSettings(); await n.previewBlockScreen();
  assert.deepEqual([...called].sort(), javaMethods);
  assert.match(pluginJava, /notifyListeners\("statusChanged"/, "the event the wrapper listens for is the one Java sends");
  assert.match(pluginJava, /@CapacitorPlugin\(name = "FocusMode"\)/, "registered under the name the wrapper registers");
});

test("bridge: the status Java sends and the status TypeScript reads use the same field names and types", () => {
  const block = between(pluginJava, /private JSObject status\(\)/, /\n    @PluginMethod/);
  const sent = putKeys(block).sort();
  const contract: Record<string, unknown> = {
    available: true, usageAccess: true, overlayAllowed: true, notificationsOn: true, serviceRunning: true, serviceStarting: true, active: true, armed: true,
    rules: 7, apps: 3, fingerprint: 4000000001, ownPackage: "pkg.name", sdk: 35, label: "Subject", endsAtMin: 1200,
  };
  assert.deepEqual(sent, Object.keys(contract).sort(), "Java sends exactly the fields the contract lists");
  const parsed = parseStatus(contract)!;
  for (const [key, value] of Object.entries(contract)) {
    if (key === "available") continue;                                             // the wrapper decides availability itself (no plugin = no answer)
    assert.deepEqual((parsed as unknown as Record<string, unknown>)[key], value, `TypeScript reads "${key}"`);
  }
  assert.equal(Object.keys(parsed).length, Object.keys(contract).length - 1, "and reads nothing else");
});

test("bridge: the app list Java sends and the one TypeScript reads use the same field names", () => {
  const block = between(pluginJava, /public void listApps/, /@PluginMethod/);
  assert.deepEqual(putKeys(block).sort(), ["apps", "category", "label", "blockable", "ownPackage", "packageName", "protectedExtra", "system"].sort());
  const parsed = parseAppList({
    apps: [{ packageName: "a.b", label: "L", category: "social", system: true, blockable: false }], ownPackage: "own.pkg", protectedExtra: ["x.y"],
  })!;
  assert.deepEqual(parsed, { apps: [{ packageName: "a.b", label: "L", category: "social", system: true, blockable: false }], ownPackage: "own.pkg", protectedExtra: ["x.y"] });
  const icons = between(pluginJava, /public void getIcons/, /@PluginMethod/);
  assert.deepEqual(putKeys(icons), ["icons"]);
  assert.match(icons, /call\.getArray\("packages"\)/, "getIcons reads { packages }");
  assert.match(pluginJava, /call\.getString\("json"\)/, "setSnapshot reads { json }");
  assert.match(pluginJava, /MAX_ICONS_PER_CALL = 40/, "the wrapper asks for chunks of 40, as the plugin accepts");
});

test("bridge: the block-screen text promised by the spec is on the screen", () => {
  const src = read(join(javaDir, "BlockOverlay.java"));
  for (const phrase of ["Time to Focus!", "You are currently scheduled to study", "Your selected distracting application is temporarily blocked.", "Study Session Ends At:", "Stay Focused. Achieve More.", "Open Tech Verse Exam", "Go to Home screen"]) {
    assert.ok(src.includes(phrase), `BlockOverlay shows "${phrase}"`);
  }
});

test("block screen: a window drawn over other apps that keeps touches and the Back key on itself — Back goes home, never into the blocked app", () => {
  const src = javaSource("BlockOverlay.java");
  assert.match(src, /TYPE_APPLICATION_OVERLAY/);
  assert.ok(!/FLAG_NOT_TOUCHABLE|FLAG_NOT_FOCUSABLE|FLAG_ALT_FOCUSABLE_IM/.test(src), "a window that lets touches or keys through would block nothing");
  assert.match(src, /KEYCODE_BACK/);
  assert.match(src, /leave\(true\)/, "Back means 'go home'");
  assert.match(src, /launchHome/);
  assert.match(src, /launchOwnApp/);
  assert.ok(!/startActivity\([^)]*getLaunchIntentForPackage\(\s*(?!context\.getPackageName)/.test(src), "it only ever launches this app");
});

test("service: a foreground service with a visible notice, run only while apps are chosen and both switches are on, and kept in step by the plugin and the boot receiver", () => {
  const svc = javaSource("FocusMonitorService.java");
  assert.match(svc, /startForeground\(/);
  assert.match(svc, /FOREGROUND_SERVICE_TYPE_SPECIAL_USE/);
  assert.match(svc, /snapshot\(\)\.armed\(\)\s*&&\s*FocusPermissions\.required\(/, "wanted = apps chosen and both switches on");
  assert.match(svc, /START_STICKY/);
  assert.match(javaSource("FocusBootReceiver.java"), /FocusMonitorService\.sync\(/);
  assert.ok((javaSource("FocusModePlugin.java").match(/FocusMonitorService\.sync\(/g) ?? []).length >= 4, "the plugin starts or stops the service whenever the plan changes or the app is opened");
  // the polling interval is short enough to feel instant and long enough to cost almost nothing; nothing is polled outside a session or with the screen off
  const poll = Number(/POLL_MS\s*=\s*(\d+)L/.exec(svc)?.[1]);
  assert.ok(poll >= 250 && poll <= 2000, `polling interval ${poll} ms`);
  const body = between(svc, /private void pollOnce\(\) \{/, /\n    \/\*\*/);
  assert.match(body, /if \(!d\.active\)/, "nothing is watched or covered outside a session");
  assert.match(body, /isScreenOn\(\)/, "nothing is watched with the screen off");
});

// ---------------------------------------------------------------------------------------------------------------- the documentation tells the truth about the build
// The first version of the docs described an Accessibility service that no longer exists. Documentation that disagrees with the code is worse
// than none (a student would look for a switch that is not there), so the parts that can be checked mechanically are checked.
const DOCS_ABOUT_FOCUS = ["README.md", "docs/STUDY-FOCUS.md", "plugins/tve-focus-mode/README.md", "plugins/tve-focus-mode/jvm-tests/README.md", "plugins/tve-focus-mode/jvm-tests/compile-check/run.mjs"];

test("docs: they describe the two switches that are built, never a switch or a class that no longer exists", () => {
  for (const f of DOCS_ABOUT_FOCUS) {
    const text = read(join(root, f));
    assert.ok(!/Allow in Accessibility settings|Accessibility\s*(→|->)\s*Tech Verse Focus Mode|FocusAccessibilityService|BlockActivity|typeWindowStateChanged|isAccessibilityTool|canRetrieveWindowContent/.test(text), `${f} still describes the old Accessibility service`);
    assert.ok(!/@@\w+@@/.test(text), `${f} still has an unfilled placeholder`);
  }
  for (const f of ["README.md", "docs/STUDY-FOCUS.md", "plugins/tve-focus-mode/README.md"]) {
    const text = read(join(root, f));
    assert.ok(text.includes("Usage access") && text.includes("Display over other apps"), `${f} names the two switches the student has to turn on`);
  }
  const guide = read(join(root, "docs", "STUDY-FOCUS.md"));
  assert.match(guide, /Play Protect/, "the guide explains why there is no Accessibility service");
  assert.match(guide, /Allow restricted settings/, "the guide explains the Android 13+ extra step");
});

test("docs: the plugin README lists every Java class and every permission that the plugin really has", () => {
  const readme = read(join(plugin, "README.md"));
  for (const f of javaFiles) assert.ok(readme.includes(f.replace(/\.java$/, "")), `${f} is described in plugins/tve-focus-mode/README.md`);
  for (const p of EXPECTED_PERMISSIONS) assert.ok(readme.includes(p.replace("android.permission.", "")), `${p} is explained in plugins/tve-focus-mode/README.md`);
  for (const p of PLAY_PROTECT_FLAGGED) assert.ok(readme.includes(p), `the README says ${p} is deliberately not used`);
});
