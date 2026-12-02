#!/usr/bin/env node
// Helpers for the "Android APK" workflow, kept out of the YAML so they can be unit-tested (tests/release-check.test.ts).
//
// Why: a phone installs a new APK as an UPDATE (keeping the login and data) only when it carries the same signing key as the installed app and
// a higher version code. Every release therefore stores a hidden line with both values, and every new build compares itself with the last release
// BEFORE anyone installs it, so a broken update chain shows up in the Actions log instead of on a student's phone.
//
//   node scripts/release-check.mjs marker  --code 1006560 --signer 77E5F0…
//        → prints the hidden line (an HTML comment) that goes at the end of the release notes
//   node scripts/release-check.mjs compare --prev-tag build-12 --body-file prev-notes.md --code 1006561 --signer 77E5F0…
//        → prints  level=ok|warn|info  and  message=…   (advisory: always exits 0)
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const normalizeSigner = (s) => String(s ?? "").replace(/[^0-9a-f]/gi, "").toUpperCase();

export function formatMarker({ code, signer }) {
  return `<!-- tve-build versionCode=${Number(code)} signer=${normalizeSigner(signer)} -->`;
}

export function parseMarker(text) {
  const m = /<!--\s*tve-build\s+versionCode=(\d+)\s+signer=([0-9A-Fa-f]*)\s*-->/.exec(String(text ?? ""));
  return m ? { code: Number(m[1]), signer: normalizeSigner(m[2]) } : null;
}

/** prev: the parsed marker of the previous release (or null), next: { code, signer } of the APK that was just built. */
export function compareBuilds(prev, next, prevTag = "") {
  const code = Number(next.code);
  const signer = normalizeSigner(next.signer);
  if (!prevTag) return { level: "info", message: "This is the first published build, so there is nothing to compare it with." };
  if (!prev) return { level: "info", message: `${prevTag} was made before builds recorded their signing key, so this cannot be compared. If a phone says "App not installed", uninstall that older copy once — every build from now on updates normally.` };
  if (signer && prev.signer && signer !== prev.signer) return { level: "warn", message: `The signing key CHANGED since ${prevTag}: phones that have that build must uninstall it once before this one installs. Keep the same key from now on.` };
  if (!(code > prev.code)) return { level: "warn", message: `Version code ${code} is not higher than ${prevTag}'s ${prev.code}, so Android will refuse to install this over it.` };
  const same = signer && prev.signer ? "same signing key" : "signing key not compared";
  return { level: "ok", message: `Installs over ${prevTag} as an update: ${same}, higher version code (${prev.code} → ${code}).` };
}

function options(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? "" : (argv[++i] ?? "");
  return o;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const o = options(rest);
  if (cmd === "marker") {
    if (!/^\d+$/.test(o.code || "")) { console.error("✗ --code must be the APK's version code."); process.exit(1); }
    console.log(formatMarker({ code: o.code, signer: o.signer }));
  } else if (cmd === "compare") {
    const body = o["body-file"] && existsSync(o["body-file"]) ? readFileSync(o["body-file"], "utf8") : "";
    const r = compareBuilds(parseMarker(body), { code: o.code, signer: o.signer }, o["prev-tag"] || "");
    console.log(`level=${r.level}`);
    console.log(`message=${r.message.replace(/\s+/g, " ")}`);
  } else {
    console.error("Usage: node scripts/release-check.mjs <marker | compare> [--code N] [--signer HEX] [--prev-tag TAG] [--body-file FILE]");
    process.exit(1);
  }
}

// Run main() only when this file is started directly (not when a test imports it). realpath on both sides, so a symlinked folder
// (or macOS's /tmp → /private/tmp) cannot make the check fail silently and leave the workflow with empty output.
const isMain = (() => {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (isMain) main(process.argv.slice(2));
