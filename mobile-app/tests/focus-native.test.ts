// Focus Mode — the app's side of the bridge to the native blocker (src/core/focus/native.ts): reading the plugin's answers, the plan text and its
// fingerprint, the app list and icons, and — above all — never claiming something the blocker did not report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ICONS_PER_CALL, NOT_AVAILABLE, createFocusNative, fnv1a, iconDataUrl, parseAppList, parseStatus, serializeSnapshot, toNativeStatus,
  type FocusPlugin, type RawStatus,
} from "../src/core/focus/native";
import { emptySnapshot, type FocusSnapshot } from "../src/core/focus/schedule";

const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as T;

// ---------------------------------------------------------------------------------------------------------------- fingerprint
test("fingerprint: FNV-1a over UTF-16 code units equals the independent (Python) values the Java test checks too", () => {
  const { cases } = fixture<{ cases: { text: string; fingerprint: number }[] }>("focus-fingerprints.json");
  assert.ok(cases.length >= 8);
  for (const c of cases) assert.equal(fnv1a(c.text), c.fingerprint, JSON.stringify(c.text.slice(0, 30)));
});

test("fingerprint: always a whole number from 0 to 2^32−1, and different plans give different values", () => {
  const seen = new Set<number>();
  for (let i = 0; i < 2000; i++) {
    const f = fnv1a(`plan ${i} ${"x".repeat(i % 50)}`);
    assert.ok(Number.isInteger(f) && f >= 0 && f <= 0xffffffff, String(f));
    seen.add(f);
  }
  assert.ok(seen.size > 1990, `distinct: ${seen.size}`);
});

test("the plan text keeps a fixed key order, so the same plan is always the same text", () => {
  const s: FocusSnapshot = { v: 1, enabled: true, blocked: ["a.b"], rules: [{ id: "s1", label: "Maths", date: "2026-12-08", start: 60, end: 120, days: [1], until: null, skip: [], done: [] }] };
  assert.equal(serializeSnapshot(s), '{"v":1,"enabled":true,"blocked":["a.b"],"rules":[{"id":"s1","label":"Maths","date":"2026-12-08","start":60,"end":120,"days":[1],"until":null,"skip":[],"done":[]}]}');
  assert.equal(serializeSnapshot(emptySnapshot()), '{"v":1,"enabled":false,"blocked":[],"rules":[]}');
});

// ---------------------------------------------------------------------------------------------------------------- reading the plugin's answers
const rawStatus = (over: Partial<RawStatus> = {}): RawStatus => ({
  usageAccess: true, overlayAllowed: true, notificationsOn: true, serviceRunning: true, serviceStarting: false, active: false,
  armed: true, rules: 2, apps: 1, fingerprint: 123, ownPackage: "com.techverse.exam", sdk: 34, ...over,
});
/** What the plugin sends, as the plain object Capacitor hands over. */
const wire = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  available: true, usageAccess: true, overlayAllowed: true, notificationsOn: true, serviceRunning: true, serviceStarting: false, active: false,
  armed: true, rules: 1, apps: 1, fingerprint: 5, ownPackage: "x.y", sdk: 34, ...over,
});

test("parseStatus: reads what the plugin says, defaults to 'no' for anything missing, and rejects what is not an answer", () => {
  assert.deepEqual(parseStatus(wire({ active: true, rules: 3, apps: 2, fingerprint: 4000000000, sdk: 35, label: "Maths", endsAtMin: 1230 })),
    { usageAccess: true, overlayAllowed: true, notificationsOn: true, serviceRunning: true, serviceStarting: false, active: true, armed: true, rules: 3, apps: 2, fingerprint: 4000000000, ownPackage: "x.y", sdk: 35, label: "Maths", endsAtMin: 1230 });
  const empty = parseStatus({})!;
  assert.deepEqual([empty.usageAccess, empty.overlayAllowed, empty.notificationsOn, empty.serviceRunning, empty.serviceStarting, empty.active, empty.armed], [false, false, false, false, false, false, false]);
  assert.equal(empty.fingerprint, -1);
  // only a real `true` counts — "true", 1 and friends are not an answer
  const odd = parseStatus({ usageAccess: "true", overlayAllowed: 1, notificationsOn: "yes", serviceRunning: 1, serviceStarting: "true", active: {}, armed: [] })!;
  assert.deepEqual([odd.usageAccess, odd.overlayAllowed, odd.notificationsOn, odd.serviceRunning, odd.serviceStarting, odd.active, odd.armed], [false, false, false, false, false, false, false]);
  // the old Accessibility-era key is not an answer to anything any more
  assert.equal(parseStatus({ permissionEnabled: true, serviceRunning: true })!.usageAccess, false);
  const nan = parseStatus({ rules: NaN, apps: Infinity, endsAtMin: NaN, fingerprint: "7" })!;
  assert.deepEqual([nan.rules, nan.apps, nan.endsAtMin, nan.fingerprint], [0, 0, undefined, -1]);
  for (const bad of [null, undefined, 5, "x", true, [], [1]]) assert.equal(parseStatus(bad), null, String(bad));
});

test("toNativeStatus: 'synced' only when the blocker holds exactly the plan text the app wants it to hold", () => {
  const text = serializeSnapshot(emptySnapshot());
  assert.equal(toNativeStatus(rawStatus({ fingerprint: fnv1a(text) }), text).synced, true);
  assert.equal(toNativeStatus(rawStatus({ fingerprint: fnv1a(text) + 1 }), text).synced, false);
  assert.equal(toNativeStatus(rawStatus({ fingerprint: -1 }), text).synced, false);
  assert.equal(toNativeStatus(rawStatus({ fingerprint: fnv1a(text) }), `${text} `).synced, false, "a different plan is not 'synced'");
});

test("toNativeStatus: carries the plugin's own flags — it never turns a 'no' into a 'yes'", () => {
  const text = "{}";
  const fp = fnv1a(text);
  const off = toNativeStatus(rawStatus({ fingerprint: fp, usageAccess: false, overlayAllowed: false, notificationsOn: false, serviceRunning: false, serviceStarting: false, active: false }), text);
  assert.deepEqual(off, { available: true, usageAccess: false, overlayAllowed: false, notificationsOn: false, serviceRunning: false, starting: false, active: false, synced: true });
  assert.deepEqual(toNativeStatus(rawStatus({ fingerprint: fp, usageAccess: true, overlayAllowed: false, serviceRunning: false, serviceStarting: true, active: true }), text),
    { available: true, usageAccess: true, overlayAllowed: false, notificationsOn: true, serviceRunning: false, starting: true, active: true, synced: true }, "reported as given, even when odd");
  assert.deepEqual(NOT_AVAILABLE, { available: false, usageAccess: false, overlayAllowed: false, notificationsOn: false, serviceRunning: false, starting: false, active: false, synced: false });
});

// ---------------------------------------------------------------------------------------------------------------- the app list and icons
test("parseAppList: keeps real entries, drops damaged and repeated ones, reads the phone's extra protected list", () => {
  const list = parseAppList({
    apps: [
      { packageName: "com.facebook.katana", label: "  Face   book ", category: "social", system: false, blockable: true },
      { packageName: "com.facebook.katana", label: "Duplicate" },
      { packageName: "bad name", label: "Nope" }, { packageName: 5 }, null, "x", [], { label: "no package" },
      { packageName: "com.android.settings", label: "Settings", system: true, blockable: false },
      { packageName: "com.x.y" },
    ],
    ownPackage: "com.techverse.exam",
    protectedExtra: ["my.launcher", "bad name", 7, "com.android.dialer"],
  })!;
  assert.deepEqual(list.apps.map((a) => a.packageName), ["com.facebook.katana", "com.android.settings", "com.x.y"]);
  assert.deepEqual(list.apps[0], { packageName: "com.facebook.katana", label: "Face book", category: "social", system: false, blockable: true });
  assert.equal(list.apps[1].blockable, false);
  assert.deepEqual(list.apps[2], { packageName: "com.x.y", label: "", category: "undefined", system: false, blockable: true });
  assert.deepEqual(list.protectedExtra, ["my.launcher", "com.android.dialer"]);
  assert.equal(list.ownPackage, "com.techverse.exam");
  for (const bad of [null, undefined, {}, { apps: "x" }, 5, "x"]) assert.equal(parseAppList(bad), null, String(bad));
});

test("iconDataUrl: only plain base64 becomes an image address", () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  assert.equal(iconDataUrl(png), `data:image/png;base64,${png}`);
  for (const bad of [null, undefined, 5, "", "short", "has space inside the text ==========", "<script>alert(1)</script>", `${png}"onerror="x`, "data:image/png;base64," + png, "A".repeat(400_001)]) assert.equal(iconDataUrl(bad), null, String(bad).slice(0, 30));
});

// ---------------------------------------------------------------------------------------------------------------- the wrapper around the plugin
/** A stand-in plugin that records its calls. (The real one is checked on a phone; here the wrapper's own behaviour is.) */
type Impl = (arg?: unknown) => unknown;
function fake(over: Partial<Record<keyof FocusPlugin, Impl>> = {}) {
  const calls: { name: string; arg?: unknown }[] = [];
  const listeners: ((v: unknown) => void)[] = [];
  const removed: number[] = [];
  const base: Record<string, Impl> = {
    getStatus: async () => wire(),
    setSnapshot: async () => wire({ fingerprint: 6 }),
    clearSnapshot: async () => wire({ usageAccess: false, overlayAllowed: false, serviceRunning: false, armed: false, rules: 0, apps: 0, fingerprint: 2166136261 }),
    listApps: async () => ({ apps: [{ packageName: "com.a.b", label: "A", category: "social", system: false, blockable: true }], ownPackage: "x.y", protectedExtra: [] }),
    getIcons: async (o) => ({ icons: Object.fromEntries((o as { packages: string[] }).packages.map((p) => [p, "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"])) }),
    openUsageAccessSettings: async () => ({ opened: true }),
    openOverlaySettings: async () => ({ opened: true }),
    openNotificationSettings: async () => ({ opened: true }),
    openAppSettings: async () => ({ opened: true }),
    previewBlockScreen: async () => ({ opened: true }),
  };
  const plugin = new Proxy({}, {
    get(_t, name: string) {
      if (name === "addListener") return async (event: string, cb: (v: unknown) => void) => { calls.push({ name: `addListener:${event}` }); listeners.push(cb); const id = listeners.length; return { remove: async () => { removed.push(id); } }; };
      return async (arg?: unknown) => {
        calls.push({ name, arg });
        const f = (over as Record<string, Impl | undefined>)[name] ?? base[name];
        return f(arg);
      };
    },
  }) as unknown as FocusPlugin;
  return { plugin, calls, listeners, removed };
}

test("without the plugin (a browser) nothing is called and every answer says 'not available'", async () => {
  const f = fake();
  const n = createFocusNative({ plugin: () => f.plugin, available: () => false });
  assert.equal(n.isAvailable(), false);
  assert.equal(await n.status(), null);
  assert.equal(await n.setPlan("{}"), null);
  assert.equal(await n.clearPlan(), null);
  assert.deepEqual(await n.listApps(), { ok: false, reason: "unavailable" });
  assert.deepEqual(await n.icons(["a.b"]), {});
  assert.equal(await n.openUsageAccessSettings(), false);
  assert.equal(await n.openOverlaySettings(), false);
  assert.equal(await n.openNotificationSettings(), false);
  assert.equal(await n.openAppSettings(), false);
  assert.equal(await n.previewBlockScreen(), false);
  n.onStatusChanged(() => assert.fail("no events without a plugin"))();
  assert.deepEqual(f.calls, []);
});

test("an `available` check that throws counts as 'not available'", async () => {
  const n = createFocusNative({ plugin: () => fake().plugin, available: () => { throw new Error("boom"); } });
  assert.equal(n.isAvailable(), false);
  assert.equal(await n.status(), null);
});

test("status / setPlan / clearPlan: the plan travels as { json } and the blocker's own answer comes back", async () => {
  const f = fake();
  const n = createFocusNative({ plugin: () => f.plugin, available: () => true });
  assert.equal((await n.status())!.fingerprint, 5);
  assert.equal((await n.setPlan('{"v":1}'))!.fingerprint, 6);
  assert.equal((await n.clearPlan())!.rules, 0);
  assert.deepEqual(f.calls, [{ name: "getStatus", arg: undefined }, { name: "setSnapshot", arg: { json: '{"v":1}' } }, { name: "clearSnapshot", arg: undefined }]);
});

test("a plugin that refuses, throws or answers nonsense gives null — never an exception, never a made-up status", async () => {
  const n = createFocusNative({
    plugin: () => fake({ getStatus: () => { throw new Error("sync throw"); }, setSnapshot: async () => { throw Object.assign(new Error("The plan could not be read"), { code: "BAD_SNAPSHOT" }); }, clearSnapshot: async () => "nonsense" }).plugin,
    available: () => true,
  });
  assert.equal(await n.status(), null);
  assert.equal(await n.setPlan("not a plan"), null);
  assert.equal(await n.clearPlan(), null);
});

test("listApps: ok with a clean list; 'failed' when the plugin fails or sends nonsense", async () => {
  const good = createFocusNative({ plugin: () => fake().plugin, available: () => true });
  const r = await good.listApps();
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.apps.map((a) => a.packageName), ["com.a.b"]);
  const bad = createFocusNative({ plugin: () => fake({ listApps: async () => { throw new Error("denied"); } }).plugin, available: () => true });
  assert.deepEqual(await bad.listApps(), { ok: false, reason: "failed" });
  const junk = createFocusNative({ plugin: () => fake({ listApps: async () => ({ apps: "no" }) }).plugin, available: () => true });
  assert.deepEqual(await junk.listApps(), { ok: false, reason: "failed" });
});

test("icons: asked for in chunks the plugin accepts, only valid package names, damaged answers dropped, one bad chunk loses only itself", async () => {
  const f = fake();
  const n = createFocusNative({ plugin: () => f.plugin, available: () => true });
  const pkgs = Array.from({ length: 95 }, (_, i) => `com.app.n${i}`);
  const out = await n.icons([...pkgs, "com.app.n3", "bad name", "x;y"]);
  assert.equal(Object.keys(out).length, 95, "repeats and invalid names are not asked for");
  assert.deepEqual(f.calls.map((c) => (c.arg as { packages: string[] }).packages.length), [ICONS_PER_CALL, ICONS_PER_CALL, 15]);
  assert.ok(Object.values(out).every((u) => u.startsWith("data:image/png;base64,")));

  let call = 0;
  const flaky = createFocusNative({ available: () => true, plugin: () => fake({
    getIcons: async (o) => { call++; if (call === 2) throw new Error("native hiccup"); const p = (o as { packages: string[] }).packages; return { icons: { [p[0]]: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB", [p[1]]: "<script>" } }; },
  }).plugin });
  const partial = await flaky.icons(pkgs);
  assert.deepEqual(Object.keys(partial).sort(), ["com.app.n0", "com.app.n80"].sort(), "chunk 2 failed, chunks 1 and 3 delivered their good icons only");
});

test("open…: true only when the plugin says it opened the screen", async () => {
  const yes = createFocusNative({ plugin: () => fake().plugin, available: () => true });
  assert.deepEqual([await yes.openUsageAccessSettings(), await yes.openOverlaySettings(), await yes.openNotificationSettings(), await yes.openAppSettings(), await yes.previewBlockScreen()], [true, true, true, true, true]);
  const no = createFocusNative({
    plugin: () => fake({
      openUsageAccessSettings: async () => ({ opened: false }), openOverlaySettings: async () => ({}), openNotificationSettings: async () => ({ opened: "yes" }),
      openAppSettings: async () => null, previewBlockScreen: async () => { throw new Error("no overlay permission"); },
    }).plugin,
    available: () => true,
  });
  assert.deepEqual([await no.openUsageAccessSettings(), await no.openOverlaySettings(), await no.openNotificationSettings(), await no.openAppSettings(), await no.previewBlockScreen()], [false, false, false, false, false]);

  // each button asks the plugin for its own page — not a neighbour's
  const f = fake();
  const n = createFocusNative({ plugin: () => f.plugin, available: () => true });
  await n.openUsageAccessSettings(); await n.openOverlaySettings(); await n.openNotificationSettings(); await n.openAppSettings(); await n.previewBlockScreen();
  assert.deepEqual(f.calls.map((c) => c.name), ["openUsageAccessSettings", "openOverlaySettings", "openNotificationSettings", "openAppSettings", "previewBlockScreen"]);
});

test("onStatusChanged: events are parsed, junk is ignored, and unsubscribing stops them (even before the listener finished registering)", async () => {
  const f = fake();
  const n = createFocusNative({ plugin: () => f.plugin, available: () => true });
  const seen: RawStatus[] = [];
  const stop = n.onStatusChanged((s) => seen.push(s));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(f.listeners.length, 1);
  f.listeners[0](wire({ active: true, fingerprint: 9, label: "Maths", endsAtMin: 600 }));
  f.listeners[0]("junk");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].active, true);
  stop();
  f.listeners[0]({ active: true });
  assert.equal(seen.length, 1, "nothing after unsubscribe");
  assert.deepEqual(f.removed, [1], "the native listener was removed");

  const early = n.onStatusChanged(() => assert.fail("must not be called"));
  early();                                                                     // unsubscribed before addListener resolved
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(f.removed, [1, 2], "a listener that registered after unsubscribing is removed straight away");
});

test("onStatusChanged: a plugin that cannot listen does not break the screen", async () => {
  const plugin = { addListener: async () => { throw new Error("no events"); } } as unknown as FocusPlugin;
  const n = createFocusNative({ plugin: () => plugin, available: () => true });
  const stop = n.onStatusChanged(() => {});
  await new Promise((r) => setTimeout(r, 0));
  stop();
});
