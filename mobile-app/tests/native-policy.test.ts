// The Android blocker's rules (plain Java, plugins/tve-focus-mode) and the app's TypeScript rules must say the same thing.
//   1. The plugin's own JVM tests (javac + java) run here when a JDK is installed. Without a JDK that test is SKIPPED, and the skip says why.
//   2. TypeScript ↔ Java on the same plans: plans are built with the app's own buildSnapshot(), written exactly as the app would hand them to
//      the blocker, and the Java rule must answer every question the way evaluateSnapshot() does (see PolicyCheck.testAgainstTypeScript).
//   3. What both languages must share is compared as text: the list of apps that can never be blocked.
//
// What this does NOT prove: that Android starts the service, shows the block screen, reports the permissions correctly, or lists the apps that
// come to the front the way the tracker expects. That needs a phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROTECTED_PACKAGES } from "../src/core/focus/apps";
import { fnv1a, serializeSnapshot } from "../src/core/focus/native";
import { buildSnapshot, evaluateSnapshot } from "../src/core/focus/schedule";
import { addDays, type Moment, type Ymd } from "../src/core/study/dates";
import { newSession, occursOn, validateDraft } from "../src/core/study/planner";
import type { SessionDraft, StudySession } from "../src/core/study/types";

const root = fileURLToPath(new URL("..", import.meta.url));
const pluginDir = join(root, "plugins", "tve-focus-mode");
const javaMain = join(pluginDir, "android", "src", "main", "java", "com", "techverse", "focusmode");
const policyCheck = join(pluginDir, "jvm-tests", "com", "techverse", "focusmode", "PolicyCheck.java");
const text = (f: string) => readFileSync(f, "utf8");
const noise = (s: string | null | undefined) => (s ?? "").split(/\r?\n/).filter((l) => !l.startsWith("Picked up ")).join("\n").trim();

// ---------------------------------------------------------------------------------------------------------------- 3. the never-blocked list
const between = (src: string, what: string): string => {
  const a = src.indexOf("PROTECTED-BEGIN");
  const b = src.indexOf("PROTECTED-END");
  assert.ok(a >= 0 && b > a, `${what}: PROTECTED-BEGIN / PROTECTED-END markers are missing`);
  return src.slice(a, b);
};
/** The quoted strings of a block, ignoring comment lines. */
const literals = (block: string): string[] =>
  (block.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n").match(/"([^"\\]*)"/g) ?? []).map((q) => q.slice(1, -1));

test("the never-blocked list is the same list in TypeScript and in Java (and has no repeats)", () => {
  const ts = literals(between(text(join(root, "src", "core", "focus", "apps.ts")), "apps.ts"));
  const java = literals(between(text(join(javaMain, "FocusPolicy.java")), "FocusPolicy.java"));
  assert.ok(ts.length >= 30, `the list was read (${ts.length} entries)`);
  assert.deepEqual(ts, [...PROTECTED_PACKAGES], "what the markers enclose is what the app exports");
  assert.deepEqual(java, ts, "the Java list must equal the TypeScript list, entry by entry");
  assert.equal(new Set(java).size, java.length, "no repeats");
});

test("every window that floats above apps (notification shade, keyboards …) is itself on the never-blocked list", () => {
  const src = text(join(javaMain, "FocusPolicy.java"));
  const m = /OVERLAYS\s*=\s*new HashSet<String>\(Arrays\.asList\(([\s\S]*?)\)\);/.exec(src);
  assert.ok(m, "OVERLAYS was found");
  const overlays = literals(m![1]);
  assert.ok(overlays.length >= 5);
  const protectedSet = new Set(PROTECTED_PACKAGES);
  assert.deepEqual(overlays.filter((p) => !protectedSet.has(p)), [], "an overlay that could be blocked would trap the student behind the block screen");
});

// ---------------------------------------------------------------------------------------------------------------- 2. plans built by the app
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type R = () => number;
const int = (r: R, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

const SUBJECTS = ["Mathematics", "Physics", "Chemistry", "Café Français", "日本語の勉強", "Emoji 😀 Study", "  spaced   out  ", "A".repeat(70), "😀".repeat(35), "a" + "😀".repeat(35) /* cut in the middle of an emoji at 60 characters */, "বাংলা", "x", "O'Brien \"quotes\" & <tags>", "tab\tand\nnewline"];
const TITLES = ["Revision", "Chapter 4 problems", "Past paper", "Reading", "Lab report", "Flashcards", "Grammar drill"];
const BASES: Ymd[] = ["2026-12-08", "2027-02-27", "2027-03-13", "2027-12-31", "2028-02-28", "2028-02-29", "2026-11-01", "2027-07-04", "2029-01-01", "2026-12-06"];

interface Probe { ymd: Ymd; sec: number; expect: ReturnType<typeof evaluateSnapshot> }
interface Case { n: number; text: string; rules: number; apps: number; fingerprint: number; probes: Probe[]; weekly: number; marks: number }

function makeCase(n: number, r: R): Case {
  const buildAt: Moment = { ymd: addDays(pick(r, BASES), int(r, 0, 20)), sec: int(r, 0, 86399) };
  const sessions: StudySession[] = [];
  const count = pick(r, [0, 1, 1, 2, 2, 3, 3, 4, 5, 6]);
  for (let i = 0; i < count; i++) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const near = sessions.length && r() < 0.5 ? pick(r, sessions) : null;      // half of the sessions are placed to touch or overlap an earlier one, on the same days
      const date = near ? near.date : addDays(buildAt.ymd, pick(r, [0, 0, 0, 0, 1, 2, -1, -2, 3, 5, -5, 9]));
      const start = near ? (r() < 0.5 ? near.end : Math.max(0, near.end - int(r, 1, 40))) : int(r, 0, 1380);
      const end = Math.min(1439, start + int(r, 5, 150));
      const weekly = near ? near.days.length > 0 : r() < 0.5;
      const days = near ? [...near.days] : weekly ? [...new Set(Array.from({ length: int(r, 1, 7) }, () => int(r, 0, 6)))].sort((a, b) => a - b) : [];
      const until = near ? near.until : weekly && r() < 0.4 ? addDays(date, int(r, 0, 21)) : null;
      const draft: SessionDraft = { title: pick(r, TITLES), subject: r() < 0.9 ? pick(r, SUBJECTS) : "", notes: "private notes that never leave the app", date, start, end, days, until };
      if (validateDraft(draft).length) continue;
      const s = newSession(draft, `${pick(r, ["a", "B", "c", "9", "Z"])}${i}${int(r, 0, 9)}`, 1_700_000_000_000);
      if (r() < 0.35) {
        const marks = () => Array.from({ length: int(r, 0, 3) }, () => addDays(buildAt.ymd, int(r, -1, 8))).sort();
        s.skip = [...new Set(marks())];
        s.done = [...new Set(marks())];
      }
      sessions.push(s);
      break;
    }
  }

  const enabled = r() < 0.93, auto = r() < 0.95;
  const apps = Array.from({ length: r() < 0.95 ? int(r, 1, 3) : 0 }, (_, k) => ({ packageName: `com.example.app${k}`, label: `App ${k}` }));
  const snapshot = buildSnapshot({ enabled, auto, apps, sessions }, buildAt);
  const body = serializeSnapshot(snapshot);

  // moments to ask about: the edges of a session that happens today (start, last second, end) and a few random ones
  const today = buildAt.ymd;
  const todays = sessions.filter((s) => occursOn(s, today));
  const moments: Moment[] = [];
  if (todays.length) {
    const o = pick(r, todays);
    for (const sec of [o.start * 60, o.end * 60 - 1, o.end * 60, Math.floor((o.start + o.end) * 30)]) moments.push({ ymd: today, sec });
  }
  while (moments.length < 5) moments.push({ ymd: addDays(today, pick(r, [0, 0, 1, 2])), sec: int(r, 0, 86399) });
  const probes = moments.map((m) => ({ ymd: m.ymd, sec: m.sec, expect: evaluateSnapshot(snapshot, m) }));
  return { n, text: body, rules: snapshot.rules.length, apps: snapshot.blocked.length, fingerprint: fnv1a(body), probes, weekly: sessions.filter((s) => s.days.length).length, marks: sessions.filter((s) => s.skip.length || s.done.length).length };
}

const CASES: Case[] = (() => { const r = rng(20261208); return Array.from({ length: 600 }, (_, n) => makeCase(n, r)); })();

test("the generated plans cover what matters: running, overlapping, weekly, completed/removed days, accents and emoji, nothing planned", () => {
  const probes = CASES.flatMap((c) => c.probes);
  const count = (f: (p: Probe) => boolean) => probes.filter(f).length;
  assert.ok(probes.length >= 2500, `moments: ${probes.length}`);
  assert.ok(count((p) => p.expect.active) > 150, "moments with a running session");
  assert.ok(count((p) => p.expect.activeCount > 1) > 10, "moments with overlapping sessions");
  assert.ok(count((p) => !p.expect.active && p.expect.nextChangeSec === null) > 5, "moments with nothing planned");
  assert.ok(count((p) => !p.expect.active && p.expect.nextChangeSec !== null) > 150, "moments waiting for the next session");
  assert.ok(CASES.filter((c) => c.weekly > 0).length > 100, "plans with weekly sessions");
  assert.ok(CASES.filter((c) => c.marks > 0).length > 20, "plans with completed or removed days");
  assert.ok(CASES.filter((c) => /[^\x00-\x7f]/.test(c.text) || c.text.includes("\\u")).length > 20, "plans with non-ASCII text");
  assert.ok(CASES.filter((c) => c.rules === 0).length > 10, "empty plans");
  const withSessions = CASES.filter((c) => c.rules > 0);
  assert.ok(withSessions.length > 350 && new Set(withSessions.map((c) => c.text)).size === withSessions.length, "plans with sessions: plenty, and all different");
  assert.ok(CASES.some((c) => /\\ud83d"/.test(c.text)), "a label that was cut in the middle of an emoji (JSON escapes the half as \\ud83d)");
  // the app never hands over notes or titles — only the label
  assert.ok(CASES.every((c) => !c.text.includes("private notes")));
});

test("the plan text is exactly what the app builds: same plan, same text, same fingerprint", () => {
  const a = makeCase(7, rng(7));
  const b = makeCase(7, rng(7));
  assert.equal(a.text, b.text);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.fingerprint, fnv1a(a.text));
});

// ---------------------------------------------------------------------------------------------------------------- 1. the Java tests
type Jdk = { ok: true; major: number } | { ok: false; why: string };
function findJdk(): Jdk {
  const r = spawnSync("javac", ["-version"], { encoding: "utf8" });
  if (r.error) return { ok: false, why: "no JDK found (javac is not on the PATH) — install JDK 17 or newer to run the native rule tests" };
  const m = /javac\s+(?:1\.)?(\d+)/.exec(noise(`${r.stdout}\n${r.stderr}`));
  const major = m ? Number(m[1]) : 0;
  if (major < 17) return { ok: false, why: `JDK 17 or newer is needed for the native rule tests (found: ${noise(`${r.stdout}\n${r.stderr}`) || "unknown"})` };
  return { ok: true, major };
}
const jdk = findJdk();

test("native rules in plain Java: rules, plan reader, clock arithmetic — and the TypeScript rule on the same plans",
  { skip: jdk.ok ? false : (jdk as { why: string }).why, timeout: 300_000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), "tve-native-policy-"));
    try {
      const classes = join(dir, "classes");
      const cross = join(dir, "cross-cases.json");
      writeFileSync(cross, JSON.stringify({ cases: CASES.map(({ weekly: _w, marks: _m, ...c }) => c) }));

      const sources = ["Civil", "FocusPolicy", "ForegroundTracker", "MiniJson", "SnapshotCodec"].map((n) => join(javaMain, `${n}.java`));
      const compile = spawnSync("javac", ["-encoding", "UTF-8", "-Xlint:all", "-d", classes, ...sources, policyCheck], { encoding: "utf8" });
      const compileLog = noise(compile.stderr);
      assert.equal(compile.status, 0, `javac failed:\n${compileLog}`);
      assert.deepEqual(compileLog.split("\n").filter((l) => l.startsWith(javaMain) && /warning:/.test(l)), [], "the plugin's rule classes compile without warnings");

      const run = spawnSync("java", ["-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-cp", classes, "com.techverse.focusmode.PolicyCheck", join(root, "tests", "fixtures"), cross], { encoding: "utf8", timeout: 240_000, maxBuffer: 64 * 1024 * 1024 });
      const log = noise(run.stdout);
      const summary = /(\d+) passed, (\d+) failed/.exec(log);
      assert.ok(summary, `PolicyCheck printed no summary:\n${log}\n${noise(run.stderr)}`);
      assert.equal(Number(summary![2]), 0, `native rule tests failed:\n${log}`);
      assert.equal(run.status, 0, `PolicyCheck exited with ${run.status}:\n${log}\n${noise(run.stderr)}`);
      assert.ok(Number(summary![1]) >= 28, `expected at least 28 native checks, saw ${summary![1]}`);
      assert.match(log, /^ok\s+differential:/m, "the TypeScript ↔ Java comparison ran");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
