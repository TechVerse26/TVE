// Study Planner + Focus Mode screens — static wiring checks. They can't show how the screens look or behave (the browser run in tests/e2e does that);
// they hold what can be read from the files: the screens are reachable from where the task puts them, the existing navigation was not redesigned,
// nothing in the mobile app reaches for the website, and every style class the new screens use really has a style (a typo would otherwise only
// show up as an unstyled, broken-looking control on a phone).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ADMIN_TABS, STUDENT_TABS, isPrimaryPath } from "../src/nav";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (f: string) => readFileSync(join(root, f), "utf8");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

const SCREENS = ["src/pages/student/StudyPlanner.tsx", ...readdirSync(join(root, "src/ui/study")).filter((f) => f.endsWith(".tsx")).map((f) => `src/ui/study/${f}`),
  ...readdirSync(join(root, "src/ui/focus")).filter((f) => f.endsWith(".tsx")).map((f) => `src/ui/focus/${f}`)];

// ---------------------------------------------------------------------------------------------------------------- reachable
test("the planner is a route of its own, behind sign-in, and the provider wraps the whole app (so Home, Settings and the planner share one state)", () => {
  const app = read("src/App.tsx");
  assert.match(app, /const StudyPlanner = lazy\(\(\) => import\("\.\/pages\/student\/StudyPlanner"\)\)/);
  assert.match(app, /<Route exact path="\/study"><Protected><StudyPlanner \/><\/Protected><\/Route>/, "/study needs a signed-in student, like the other student screens");
  const open = app.indexOf("<StudyProvider>"), close = app.indexOf("</StudyProvider>");
  assert.ok(open > 0 && close > open);
  const inside = app.slice(open, close);
  assert.ok(inside.includes('path="/study"') && inside.includes('path="/home"') && inside.includes('path="/settings"'), "Home, Settings and the planner are all inside the provider");
});

test("the student's Home shows the planner card, and Settings → Study & Productivity holds the Focus Mode card", () => {
  const home = read("src/pages/student/Home.tsx");
  assert.match(home, /import StudyHomeCard from "\.\.\/\.\.\/ui\/study\/StudyHomeCard"/);
  assert.ok((home.match(/<StudyHomeCard \/>/g) ?? []).length >= 1);
  const settings = read("src/pages/student/Settings.tsx");
  const at = settings.indexOf('<Head title="Study & Productivity" />');
  assert.ok(at > 0 && settings.indexOf("<FocusModeCard />") > at, "the Focus Mode card sits under its own 'Study & Productivity' heading");
  assert.ok(read("src/ui/study/StudyHomeCard.tsx").includes('"/study"'), "the Home card opens the planner");
});

test("the bottom navigation was not redesigned: the same five student tabs and five admin tabs, and the planner is not one of them", () => {
  assert.deepEqual(STUDENT_TABS.map((t) => t.label), ["Home", "Exams", "Schedule", "Results", "Profile"]);
  assert.deepEqual(ADMIN_TABS.map((t) => t.label), ["Dashboard", "Exams", "Students", "Notices", "More"]);
  assert.equal(isPrimaryPath("/study"), false, "/study is a pushed screen (Back button), not a tab");
});

// ---------------------------------------------------------------------------------------------------------------- styles
/** Every class token inside a className={…} / className="…" of the new screens. */
function classTokens(src: string): Set<string> {
  const out = new Set<string>();
  for (let at = src.indexOf("className="); at >= 0; at = src.indexOf("className=", at + 1)) {
    let i = at + "className=".length, text = "";
    if (src[i] === '"') { const end = src.indexOf('"', i + 1); text = src.slice(i + 1, end); }
    else if (src[i] === "{") {                                    // balanced braces, so a template literal with ${…} is read whole
      let depth = 0, j = i;
      for (; j < src.length; j++) { if (src[j] === "{") depth++; else if (src[j] === "}" && --depth === 0) break; }
      text = src.slice(i + 1, j);
    }
    for (const lit of text.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)) for (const w of (lit[1] ?? lit[2] ?? lit[3] ?? "").replace(/\$\{[^}]*\}/g, " ").split(/\s+/)) if (/^[a-z][a-z0-9-]*$/.test(w)) out.add(w);
  }
  return out;
}

test("every style class the planner and Focus screens use has a rule in the theme (the app's own classes included)", () => {
  const css = read("src/ui/theme.css");
  const declared = new Set([...css.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]));
  const missing: string[] = [];
  for (const f of SCREENS) for (const c of classTokens(strip(read(f)))) if (!declared.has(c)) missing.push(`${f}: ${c}`);
  assert.deepEqual(missing, [], "classes used in the new screens that no stylesheet defines");
  assert.ok(SCREENS.length >= 10, "the scan found the screens");
});

test("the planner's own styles are only defined once (a second copy later in the file would silently override the first)", () => {
  const css = read("src/ui/theme.css");
  const own = [...css.matchAll(/^\.((?:sp|fm|fa|fd)-[a-z0-9-]+)\s*\{/gm)].map((m) => m[1]);
  const dup = own.filter((c, i) => own.indexOf(c) !== i);
  assert.deepEqual([...new Set(dup)], []);
  assert.ok(own.length > 25, "the planner's style block is present");
});

// ---------------------------------------------------------------------------------------------------------------- the website is not reached
test("the new mobile code does not import anything from outside mobile-app/ (the website is untouched and not depended on)", () => {
  const files = ["src/state/study.tsx", "src/core/account-store.ts", ...SCREENS, ...readdirSync(join(root, "src/core/study")).map((f) => `src/core/study/${f}`), ...readdirSync(join(root, "src/core/focus")).map((f) => `src/core/focus/${f}`)];
  const bad: string[] = [];
  for (const f of files) for (const m of strip(read(f)).matchAll(/from\s+["']([^"']+)["']/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) continue;
    const depth = f.split("/").length - 1;                                          // folders below mobile-app/
    const ups = (spec.match(/\.\.\//g) ?? []).length;
    if (ups > depth) bad.push(`${f} → ${spec}`);                                    // climbs out of mobile-app/
  }
  assert.deepEqual(bad, []);
  for (const f of ["src/state/study.tsx", "src/core/account-store.ts", ...readdirSync(join(root, "src/core/study")).map((f) => `src/core/study/${f}`)]) {
    assert.ok(!/firebase|firestore|fetch\(|XMLHttpRequest|CapacitorHttp/i.test(strip(read(f))), `${f} stays local: no network and no Firebase calls (the data is on the phone only)`);
  }
});

test("the user-facing documentation of the feature ships with the app", () => {
  assert.ok(existsSync(join(root, "docs", "STUDY-FOCUS.md")), "docs/STUDY-FOCUS.md describes the features, the permission, the limits and the on-device checklist");
});
