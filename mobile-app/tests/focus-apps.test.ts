// Focus Mode — the app picker's rules: package IDs, search, groups, selection, and the apps that can never be blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CATEGORY_LABELS, FILTER_LABELS, FILTER_ORDER, PROTECTED_PACKAGES, categoryOf, countByFilter, displayName, filterApps, isPackageName, isProtectedPackage, normalizeText,
  sanitizeApps, selectableApps, sortApps, summarizeApps, type InstalledApp,
} from "../src/core/focus/apps";

const app = (packageName: string, label: string, category = "undefined", over: Partial<InstalledApp> = {}): InstalledApp => ({ packageName, label, category, system: false, blockable: true, ...over });
const installed: InstalledApp[] = [
  app("com.facebook.katana", "Facebook", "social"), app("com.instagram.android", "Instagram", "social"), app("com.zhiliaoapp.musically", "TikTok", "video"),
  app("com.google.android.youtube", "YouTube", "video", { system: true }), app("com.netflix.mediaclient", "Netflix", "video"), app("com.spotify.music", "Spotify", "audio"),
  app("com.whatsapp", "WhatsApp", "social"), app("com.facebook.orca", "Messenger", "social"), app("com.supercell.clashofclans", "Clash of Clans", "game"),
  app("com.bbc.news", "BBC News", "news"), app("com.example.notes", "Café Notes"), app("com.android.settings", "Settings", "undefined", { system: true, blockable: false }),
  app("com.android.dialer", "Phone", "undefined", { system: true, blockable: true }),        // reported blockable by mistake — the JS rule must still hide it
  app("com.techverse.exam", "Tech Verse Exam", "undefined", { blockable: false }),
];

test("package names are the IDs: valid Android names only (the same lists the native test uses)", () => {
  const lists = JSON.parse(readFileSync(new URL("./fixtures/package-names.json", import.meta.url), "utf8")) as { valid: string[]; invalid: string[] };
  assert.ok(lists.valid.length >= 5 && lists.invalid.length >= 10);
  for (const ok of lists.valid) assert.equal(isPackageName(ok), true, ok);
  for (const bad of lists.invalid) assert.equal(isPackageName(bad), false, JSON.stringify(bad));
  for (const bad of [null, undefined, 5, {}, [], true]) assert.equal(isPackageName(bad), false, String(bad));          // not even text
});

test("apps that can never be blocked: this app, system parts, phone/emergency, home screens, keyboards — and what the phone adds", () => {
  for (const p of ["com.techverse.exam", "com.android.settings", "com.android.systemui", "android", "com.android.phone", "com.android.dialer", "com.android.emergency", "com.google.android.dialer", "com.google.android.inputmethod.latin", "com.google.android.apps.nexuslauncher", "com.android.permissioncontroller", "com.google.android.gms"])
    assert.equal(isProtectedPackage(p), true, p);
  for (const p of ["com.facebook.katana", "com.whatsapp", "com.google.android.youtube", "com.netflix.mediaclient"]) assert.equal(isProtectedPackage(p), false, p);
  assert.equal(isProtectedPackage("my.custom.launcher"), false);
  assert.equal(isProtectedPackage("my.custom.launcher", new Set(["my.custom.launcher"])), true);       // what the phone reports (a Set)
  assert.equal(isProtectedPackage("my.custom.launcher", ["my.custom.launcher"]), true);                // … or a list
});

test("the protected list is well formed, has no repeats, and is not a list of 'distracting apps' (that list must come from the phone)", () => {
  assert.equal(new Set(PROTECTED_PACKAGES).size, PROTECTED_PACKAGES.length);
  for (const p of PROTECTED_PACKAGES) assert.equal(isPackageName(p), true, p);
  const distracting = /facebook|instagram|tiktok|musically|snapchat|twitter|youtube|netflix|whatsapp|messenger|telegram|spotify|game|supercell|pubg|roblox/i;
  assert.deepEqual(PROTECTED_PACKAGES.filter((p) => distracting.test(p)), []);
});

test("sanitizeApps: valid package names only, no repeats, nothing protected, strings and objects both accepted", () => {
  const out = sanitizeApps(["com.facebook.katana", { packageName: "com.instagram.android", label: "Instagram" }, "com.facebook.katana", "com.android.settings", "bad name", 7, null, { label: "x" }]);
  assert.deepEqual(out, [{ packageName: "com.facebook.katana", label: "com.facebook.katana" }, { packageName: "com.instagram.android", label: "Instagram" }]);   // no name known → the ID is shown
  assert.deepEqual(sanitizeApps("nope"), []); assert.deepEqual(sanitizeApps(undefined), []);
  assert.equal(sanitizeApps([{ packageName: "com.x.y", label: "  Spaced \n  name " }])[0].label, "Spaced name");
  assert.equal(sanitizeApps([{ packageName: "com.x.y", label: "L".repeat(200) }])[0].label.length, 80);
});

test("selectableApps hides everything protected or not blockable, repeats and invalid entries — even if the phone mislabels them", () => {
  const list = selectableApps([...installed, installed[0], app("bad name", "Bad"), null as unknown as InstalledApp]);
  const ids = list.map((a) => a.packageName);
  for (const never of ["com.android.settings", "com.android.dialer", "com.techverse.exam", "bad name"]) assert.ok(!ids.includes(never), never);
  assert.equal(ids.filter((i) => i === "com.facebook.katana").length, 1);
  assert.ok(ids.includes("com.google.android.youtube"));                                                // pre-installed apps are fine to block
  assert.ok(!selectableApps(installed, ["com.whatsapp"]).some((a) => a.packageName === "com.whatsapp"));   // protected by the phone's own report
});

test("the list is sorted by name, ignoring case and treating numbers naturally", () => {
  const sorted = sortApps([app("p.b", "banana"), app("p.a", "Apple"), app("p.c", "App 10"), app("p.d", "App 2"), app("p.e", ""), app("p.f", "apple")]);
  assert.deepEqual(sorted.map(displayName), ["App 2", "App 10", "Apple", "apple", "banana", "p.e"]);      // equal names fall back to the package name; a missing name shows the package name
  assert.equal(displayName(app("p.e", "  ")), "p.e");                                                  // no name → the package name
});

test("groups: Android's category names map to the picker's groups; unknown or missing → Other", () => {
  assert.deepEqual(["social", "video", "audio", "image", "game", "news", "maps", "productivity", "accessibility", "undefined", "", "weird"].map(categoryOf),
    ["social", "entertainment", "entertainment", "entertainment", "games", "news", "other", "other", "other", "other", "other", "other"]);
  assert.deepEqual([...FILTER_ORDER], ["all", "selected", "social", "entertainment", "games", "news", "other"]);
  for (const f of FILTER_ORDER) assert.ok(FILTER_LABELS[f].length > 0);
  assert.equal(CATEGORY_LABELS.entertainment, "Video & entertainment");
});

test("search: every word must match the name or the package name; accents and case don't matter", () => {
  const list = selectableApps(installed);
  const names = (q: string, filter: Parameters<typeof filterApps>[1]["filter"] = "all") => filterApps(list, { query: q, filter }).map((a) => a.label);
  assert.deepEqual(names("face"), ["Facebook", "Messenger"]);                                           // Messenger's package is com.facebook.orca
  assert.deepEqual(names("com"), []);                                                                   // the "com." in front of every ID doesn't count as a match
  assert.deepEqual(names("katana"), ["Facebook"]);                                                      // but the rest of the ID can be searched
  assert.deepEqual(names("FACEBOOK.KAT"), ["Facebook"]);
  assert.deepEqual(names("com.insta"), ["Instagram"]);                                                  // a word with a dot is an ID being typed: the leading "com." counts then
  assert.deepEqual(names("com.instagram.android"), ["Instagram"]);                                      // a whole pasted package name finds the app
  assert.deepEqual(names("org.insta"), []);
  assert.deepEqual(names("com.facebook"), ["Facebook", "Messenger"]);
  assert.deepEqual(names("clash clans"), ["Clash of Clans"]);
  assert.deepEqual(names("cafe"), ["Café Notes"]);
  assert.deepEqual(names("  CAFÉ  "), ["Café Notes"]);
  assert.deepEqual(names("zzzz"), []);
  assert.equal(names("").length, list.length);
  assert.equal(normalizeText("  Crème   Brûlée "), "creme brulee");
});

test("filter by group and by 'selected'", () => {
  const list = selectableApps(installed);
  const sel = new Set(["com.whatsapp", "com.netflix.mediaclient"]);
  const f = (filter: Parameters<typeof filterApps>[1]["filter"]) => filterApps(list, { filter, selected: sel }).map((a) => a.label);
  assert.deepEqual(f("social"), ["Facebook", "Instagram", "Messenger", "WhatsApp"]);
  assert.deepEqual(f("entertainment"), ["Netflix", "Spotify", "TikTok", "YouTube"]);
  assert.deepEqual(f("games"), ["Clash of Clans"]); assert.deepEqual(f("news"), ["BBC News"]); assert.deepEqual(f("other"), ["Café Notes"]);
  assert.deepEqual(f("selected"), ["Netflix", "WhatsApp"]);
  assert.deepEqual(filterApps(list, { filter: "social", query: "m", selected: sel }).map((a) => a.label), ["Instagram", "Messenger"]);   // group + search together
  assert.deepEqual(filterApps(list, { filter: "selected" }).map((a) => a.label), []);                  // nothing selected, nothing shown
});

test("counts for the filter chips come from the real list", () => {
  const c = countByFilter(selectableApps(installed), new Set(["com.whatsapp", "com.facebook.katana", "gone.app"]));
  assert.deepEqual(c, { all: 11, selected: 2, social: 4, entertainment: 4, games: 1, news: 1, other: 1 });
});

test("short summary of a selection", () => {
  const a = (n: string) => ({ packageName: `com.x.${n}`, label: n });
  assert.equal(summarizeApps([]), "No apps"); assert.equal(summarizeApps([a("Facebook")]), "Facebook");
  assert.equal(summarizeApps([a("Facebook"), a("Instagram")]), "Facebook and Instagram");
  assert.equal(summarizeApps([a("Facebook"), a("Instagram"), a("TikTok")]), "Facebook, Instagram and TikTok");
  assert.equal(summarizeApps([a("Facebook"), a("Instagram"), a("TikTok"), a("YouTube"), a("Netflix")]), "Facebook, Instagram and 3 more");
});
