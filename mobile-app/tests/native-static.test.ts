// Focus Mode — static checks of the native plugin's files. They can't show that Android runs the blocker (that needs a phone), but they hold
// the promises that can be checked from the files alone: the manifest asks for no more than it needs, the accessibility service is configured
// to see as little as possible, the native code never reads other apps' content or opens the network, and the JavaScript and Java halves of the
// bridge use the same method and field names (a typo in either would otherwise only show up on a phone, as "permission not allowed" forever).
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
test("manifest: package visibility through <queries> only; no permissions requested; exactly one service and one activity", () => {
  const m = stripXmlComments(read(join(main, "AndroidManifest.xml")));
  assert.ok(!/QUERY_ALL_PACKAGES/.test(m), "no unrestricted package visibility");
  assert.ok(!/<uses-permission/.test(m), "the plugin asks for no permission (Accessibility is switched on by the student in Android Settings)");
  assert.equal((m.match(/<service\b/g) ?? []).length, 1);
  assert.equal((m.match(/<activity\b/g) ?? []).length, 1);
  assert.equal((m.match(/<(receiver|provider)\b/g) ?? []).length, 0, "no receivers or providers are declared (the clock receivers are registered by the service while it runs)");
  const queries = /<queries>([\s\S]*?)<\/queries>/.exec(m);
  assert.ok(queries, "<queries> is declared");
  const intents = (queries![1].match(/<intent>[\s\S]*?<\/intent>/g) ?? []).map((i) => i.replace(/\s+/g, " "));
  assert.equal(intents.length, 3, "exactly three queries: launcher apps, home screens, Settings");
  assert.ok(intents.some((i) => i.includes("android.intent.action.MAIN") && i.includes("android.intent.category.LAUNCHER")));
  assert.ok(intents.some((i) => i.includes("android.intent.action.MAIN") && i.includes("android.intent.category.HOME")));
  assert.ok(intents.some((i) => i.includes("android.settings.SETTINGS")));
});

test("manifest: the service is bound by the system only and points at the minimal accessibility config; the block screen is private", () => {
  const m = stripXmlComments(read(join(main, "AndroidManifest.xml")));
  const service = /<service\b[\s\S]*?<\/service>/.exec(m)![0];
  assert.match(service, /android:name="com\.techverse\.focusmode\.FocusAccessibilityService"/);
  assert.match(service, /android:permission="android\.permission\.BIND_ACCESSIBILITY_SERVICE"/);
  assert.match(service, /android:exported="true"/, "the system binds to it, so it must be exported — the BIND permission is what keeps everyone else out");
  assert.match(service, /<action android:name="android\.accessibilityservice\.AccessibilityService"\s*\/>/);
  assert.match(service, /android:resource="@xml\/tvf_accessibility_service"/);
  const activity = /<activity\b[\s\S]*?\/>/.exec(m)![0];
  assert.match(activity, /android:name="com\.techverse\.focusmode\.BlockActivity"/);
  assert.match(activity, /android:exported="false"/, "other apps can't open the block screen");
  assert.match(activity, /android:excludeFromRecents="true"/);
  assert.ok(existsSync(join(javaDir, "FocusAccessibilityService.java")) && existsSync(join(javaDir, "BlockActivity.java")), "the declared classes exist");
});

test("accessibility config: only 'a window came to the front', no content, no gestures, no key filtering — and not declared as an accessibility tool", () => {
  const x = stripXmlComments(read(join(main, "res", "xml", "tvf_accessibility_service.xml")));
  const attr = (name: string) => new RegExp(`android:${name}="([^"]*)"`).exec(x)?.[1];
  assert.equal(attr("accessibilityEventTypes"), "typeWindowStateChanged", "no clicks, no typing, no text changes, no notifications");
  assert.equal(attr("canRetrieveWindowContent"), "false", "the service cannot read what is inside other apps");
  assert.equal(attr("isAccessibilityTool"), "false", "a productivity tool must not pose as an assistive technology (Google Play's accessibility policy)");
  assert.equal(attr("accessibilityFlags"), "flagDefault");
  for (const never of ["canPerformGestures", "canRequestFilterKeyEvents", "canRequestTouchExplorationMode", "canRequestEnhancedWebAccessibility", "canTakeScreenshot", "canControlMagnification", "canRequestFingerprintGestures"]) {
    assert.ok(!x.includes(never), `${never} must not be requested`);
  }
  assert.ok(attr("description") === "@string/tvf_service_description");
  const strings = read(join(main, "res", "values", "tvf_strings.xml"));
  const description = /name="tvf_service_description">([^<]*)</.exec(strings)?.[1] ?? "";
  assert.match(description, /never reads what is inside other apps/i, "the text shown in Android Settings says what the service does and doesn't do");
  assert.match(description, /nothing leaves your phone/i);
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

test("every XML file of the plugin (manifest, accessibility config, resources) is well-formed", () => {
  const files = [join(main, "AndroidManifest.xml"), ...xmlFiles(join(main, "res"))];
  assert.ok(files.length >= 5, files.join(", "));
  for (const f of files) assert.deepEqual(xmlProblems(read(f)), [], f);
});

test("resources: everything the manifest and the XML files refer to is defined, and text resources are escaped the way aapt2 wants", () => {
  const files = [join(main, "AndroidManifest.xml"), ...xmlFiles(join(main, "res"))];
  const defined = new Set<string>();
  for (const f of xmlFiles(join(main, "res", "values"))) {
    for (const m of read(f).matchAll(/<(string|color|style|dimen|bool|integer)\s+name="([^"]+)"/g)) defined.add(`${m[1]}/${m[2]}`);
  }
  for (const f of xmlFiles(join(main, "res", "xml"))) defined.add(`xml/${f.split(/[\\/]/).pop()!.replace(/\.xml$/, "")}`);
  const used = new Set<string>();
  for (const f of files) {
    for (const m of stripXmlComments(read(f)).matchAll(/"@(string|color|style|dimen|bool|integer|xml)\/([^"]+)"|>@(color|string|dimen)\/([^<]+)</g)) used.add(`${m[1] ?? m[3]}/${m[2] ?? m[4]}`);
  }
  assert.ok(used.size >= 5, `references found: ${[...used].join(", ")}`);
  assert.deepEqual([...used].filter((u) => !defined.has(u)), [], "a resource is used but not defined");
  for (const f of xmlFiles(join(main, "res", "values"))) {
    for (const m of stripXmlComments(read(f)).matchAll(/<string\s+name="([^"]+)">([^<]*)</g)) {
      assert.ok(!/(^|[^\\])'/.test(m[2]) || /^".*"$/s.test(m[2].trim()), `${m[1]}: an apostrophe must be written \\' (aapt2 refuses a bare one)`);
    }
    for (const m of read(f).matchAll(/<color\s+name="([^"]+)">([^<]*)</g)) assert.match(m[2].trim(), /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/, `${m[1]} is a colour`);
  }
});

// ---------------------------------------------------------------------------------------------------------------- what the native code may and may not do
test("native code: never reads other apps' content, never opens the network, never runs programs or changes phone settings", () => {
  assert.ok(javaFiles.length >= 9, `the plugin's classes: ${javaFiles.join(", ")}`);
  const forbidden: [RegExp, string][] = [
    [/AccessibilityNodeInfo|getRootInActiveWindow|getWindows\s*\(|getSource\s*\(|findFocus|getContentDescription|getViewIdResourceName/, "reads what is on another app's screen"],
    [/\.getText\s*\(\s*\)/, "reads event text"],
    [/dispatchGesture|takeScreenshot|performAction\s*\(/, "acts inside other apps"],
    [/java\.net\.|HttpURLConnection|HttpsURLConnection|okhttp|\bSocket\b|WebView|URLConnection|android\.net\.http/, "network"],
    [/Runtime\.getRuntime|ProcessBuilder|\.exec\s*\(/, "runs programs"],
    [/Settings\.(Secure|Global|System)\.put|WRITE_SECURE_SETTINGS|DevicePolicyManager|killBackgroundProcesses|forceStopPackage|setComponentEnabledSetting|setApplicationEnabledSetting|PackageInstaller|deletePackage/, "changes phone settings or other apps"],
    [/UsageStatsManager|getRunningTasks|getRunningAppProcesses|getInstalledApplications|getInstalledPackages|MediaProjection/, "uses a more intrusive API than needed"],
    [/ContactsContract|CallLog|SmsManager|Telephony|LocationManager|android\.hardware\.camera|MediaRecorder|AudioRecord/, "touches personal data"],
  ];
  for (const f of javaFiles) {
    const src = javaSource(f);
    for (const [re, why] of forbidden) assert.ok(!re.test(src), `${f}: ${why} (${re})`);
  }
});

test("native code: the service listens for window changes only, and the only global action it ever performs is 'go home'", () => {
  const svc = javaSource("FocusAccessibilityService.java");
  assert.match(svc, /TYPE_WINDOW_STATE_CHANGED/);
  assert.ok(!/TYPE_WINDOW_CONTENT_CHANGED|TYPE_VIEW_|TYPE_NOTIFICATION|TYPE_WINDOWS_CHANGED/.test(svc), "no other event types are handled");
  const actions = [...svc.matchAll(/performGlobalAction\s*\(\s*([^)]*?)\s*\)/g)].map((m) => m[1]);
  assert.ok(actions.length >= 1);
  assert.deepEqual([...new Set(actions)], ["GLOBAL_ACTION_HOME"]);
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
  assert.deepEqual(javaMethods, ["clearSnapshot", "getIcons", "getStatus", "listApps", "openAccessibilitySettings", "openAppSettings", "previewBlockScreen", "setSnapshot"]);
  const called = new Set<string>();
  const proxy = new Proxy({}, {
    get: (_t, name: string) => name === "addListener" ? async () => ({ remove: async () => {} }) : async (arg?: unknown) => { called.add(name); return name === "getIcons" ? { icons: {} } : arg === undefined ? {} : {}; },
  }) as unknown as FocusPlugin;
  const n = createFocusNative({ plugin: () => proxy, available: () => true });
  await n.status(); await n.setPlan("{}"); await n.clearPlan(); await n.listApps(); await n.icons(["a.b"]);
  await n.openAccessibilitySettings(); await n.openAppSettings(); await n.previewBlockScreen();
  assert.deepEqual([...called].sort(), javaMethods);
  assert.match(pluginJava, /notifyListeners\("statusChanged"/, "the event the wrapper listens for is the one Java sends");
  assert.match(pluginJava, /@CapacitorPlugin\(name = "FocusMode"\)/, "registered under the name the wrapper registers");
});

test("bridge: the status Java sends and the status TypeScript reads use the same field names and types", () => {
  const block = between(pluginJava, /private JSObject status\(\)/, /\n    @PluginMethod/);
  const sent = putKeys(block).sort();
  const contract: Record<string, unknown> = {
    available: true, permissionEnabled: true, serviceRunning: true, active: true, armed: true,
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
  const src = read(join(javaDir, "BlockActivity.java"));
  for (const phrase of ["Time to Focus!", "You are currently scheduled to study", "Your selected distracting application is temporarily blocked.", "Study Session Ends At:", "Stay Focused. Achieve More."]) {
    assert.ok(src.includes(phrase), `BlockActivity shows "${phrase}"`);
  }
});
