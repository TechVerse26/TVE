// Optional developer check — NOT part of the app build and not run by `npm test`.
//
// Compiles the plugin's Android-dependent Java (FocusEngine, FocusMonitorService, BlockOverlay, FocusBootReceiver, AppCatalog, FocusModePlugin …) with
// javac against the *signatures of the real Android API*, for machines that have no Android SDK (Gradle needs one; this needs only a JDK,
// Python and network access to PyPI). It catches typos, wrong method names / argument types, bad overrides and missing imports — the things
// that would otherwise only show up when the APK is built. It does NOT run anything, and it cannot check resources or the manifest.
//
//   node plugins/tve-focus-mode/jvm-tests/compile-check/run.mjs [--stubs <folder holding android-stubs/, org-stubs/, java-stubs/>]
//
// How: the PyPI package "chaquopy-stubs-android" ships type stubs (.pyi) generated from android.jar. pyi2java.py projects them into Java
// source stubs (see its header for what is lost in the projection and how that is compensated), a few hand-written stubs stand in for
// androidx and Capacitor's Plugin/PluginCall, and Capacitor's real JSObject / JSArray / annotations are taken from node_modules.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "../../../..");                                   // mobile-app/
const pluginJava = join(app, "plugins/tve-focus-mode/android/src/main/java/com/techverse/focusmode");
const capacitorJava = join(app, "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor");

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.error) { console.error(`cannot run ${cmd}: ${r.error.message}`); process.exit(2); }
  return r;
};
const need = (cmd, args = ["--version"]) => { const r = spawnSync(cmd, args, { encoding: "utf8" }); if (r.error) { console.error(`${cmd} is required for this check`); process.exit(2); } };

need("javac", ["-version"]); need("java", ["-version"]); need("python3");
if (!existsSync(capacitorJava)) { console.error("run `npm ci` first (Capacitor's Android sources are read from node_modules)"); process.exit(2); }

const work = mkdtempSync(join(tmpdir(), "tve-compile-check-"));
const keep = process.argv.includes("--keep");
const done = (code) => { if (!keep) rmSync(work, { recursive: true, force: true }); process.exit(code); };

// 1. the stubs: given, or downloaded from PyPI
let stubs = process.argv.includes("--stubs") ? resolve(process.argv[process.argv.indexOf("--stubs") + 1]) : null;
if (!stubs) {
  console.log("downloading chaquopy-stubs-android from PyPI …");
  const dl = run("python3", ["-m", "pip", "download", "chaquopy-stubs-android", "--no-deps", "--only-binary=:all:", "-d", join(work, "dl"), "-q"]);
  if (dl.status !== 0) { console.error(dl.stderr || dl.stdout); console.error("could not download the stubs (or pass --stubs <folder>)"); done(2); }
  const wheel = readdirSync(join(work, "dl")).find((f) => f.endsWith(".whl"));
  stubs = join(work, "stubs");
  const un = run("python3", ["-m", "zipfile", "-e", join(work, "dl", wheel), stubs]);
  if (un.status !== 0) { console.error(un.stderr); done(2); }
}

// 2. Java stubs from the .pyi files
const javaStubs = join(work, "javastubs");
mkdirSync(javaStubs, { recursive: true });
const gen = run("python3", ["-I", join(here, "pyi2java.py"), stubs, javaStubs]);
if (gen.status !== 0) { console.error(gen.stderr || gen.stdout); done(2); }
console.log(gen.stdout.trim());

// 3. hand-written stubs + Capacitor's real helper classes
const hand = join(work, "hand");
cpSync(join(here, "handstubs"), hand, { recursive: true });
mkdirSync(join(hand, "com/getcapacitor/annotation"), { recursive: true });
for (const f of ["JSObject.java", "JSArray.java", "PluginMethod.java"]) cpSync(join(capacitorJava, f), join(hand, "com/getcapacitor", f));
for (const f of ["CapacitorPlugin.java", "Permission.java"]) cpSync(join(capacitorJava, "annotation", f), join(hand, "com/getcapacitor/annotation", f));

// 4. compile the plugin
const sources = readdirSync(pluginJava).filter((f) => f.endsWith(".java")).map((f) => join(pluginJava, f));
const out = join(work, "out");
mkdirSync(out);
const javac = run("javac", ["-encoding", "UTF-8", "-proc:none", "-Xmaxerrs", "100", "-Xlint:deprecation", "-d", out, "-sourcepath", `${javaStubs}:${hand}`, ...sources]);
const log = (javac.stderr || "").split("\n").filter((l) => !l.startsWith("Picked up"));
const errors = log.filter((l) => l.includes(": error:"));
const removal = log.filter((l) => l.includes("[removal]") && l.startsWith(pluginJava));      // the plugin used a constructor the real API does not have
if (javac.status !== 0 || errors.length || removal.length) {
  console.error(log.join("\n"));
  console.error(`\ncompile check FAILED (${errors.length} error(s), ${removal.length} use(s) of a constructor that does not exist)`);
  done(1);
}
console.log(`compile check passed: ${sources.length} source files compile against the Android API signatures`);
done(0);
