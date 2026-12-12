// Installed apps as the Focus Mode picker sees them, and the apps that can never be blocked.
// The list of apps comes from the phone at run time (native plugin, `listApps`) — nothing in here is a fixed list of "distracting" apps.

/** One launchable app on the phone. The Android package name is the app's ID everywhere (names can repeat or change; package names don't). */
export interface InstalledApp {
  packageName: string;
  label: string;
  /** Android's own category: "social", "video", "audio", "image", "game", "news", "maps", "productivity", "accessibility" or "undefined". */
  category: string;
  /** Came with the phone (YouTube, Chrome …). They are listed too — only the protected ones below are hidden. */
  system: boolean;
  /** false = can never be blocked (the phone, Settings, the home screen, keyboards, Tech Verse itself …). The picker leaves these out. */
  blockable: boolean;
}

/** What is remembered about a chosen app: its ID, and its name so the list can still be shown if the app is later uninstalled. */
export interface BlockedApp { packageName: string; label: string }

// ---------------------------------------------------------------------------------------------------------------- never blocked
// Blocking any of these could lock a student out of the phone, out of calling for help, out of typing, or out of this very screen.
// The same list is in the native code (FocusPolicy.java, compared line by line by tests/native-policy.test.ts), which adds what only the phone knows:
// its own package name, the installed home screens and the enabled keyboards. Both sides enforce it — the picker is just the friendly part.
// PROTECTED-BEGIN
export const PROTECTED_PACKAGES: readonly string[] = [
  // this app
  "com.techverse.exam",
  // Android itself, Settings (so the permission can always be turned off), permission and install dialogs, Google Play services
  "android", "com.android.systemui", "com.android.settings",
  "com.android.permissioncontroller", "com.google.android.permissioncontroller",
  "com.android.packageinstaller", "com.google.android.packageinstaller", "com.samsung.android.packageinstaller",
  "com.google.android.setupwizard", "com.google.android.gms",
  // calls and emergency functions (several phone makers ship the dialer as "contacts")
  "com.android.phone", "com.android.server.telecom", "com.android.incallui", "com.android.dialer", "com.android.contacts",
  "com.google.android.dialer", "com.samsung.android.dialer", "com.samsung.android.incallui",
  "com.android.emergency", "com.google.android.apps.safetyhub",
  "com.android.cellbroadcastreceiver", "com.android.cellbroadcastservice", "com.google.android.cellbroadcastreceiver",
  // home screens
  "com.android.launcher", "com.android.launcher2", "com.android.launcher3", "com.google.android.apps.nexuslauncher",
  "com.sec.android.app.launcher", "com.miui.home", "com.huawei.android.launcher", "com.oppo.launcher", "com.bbk.launcher2",
  "net.oneplus.launcher", "com.asus.launcher", "com.transsion.hilauncher",
  // keyboards
  "com.google.android.inputmethod.latin", "com.android.inputmethod.latin", "com.samsung.android.honeyboard",
  "com.sec.android.inputmethod", "com.touchtype.swiftkey",
  // screen readers
  "com.google.android.marvin.talkback", "com.samsung.android.accessibility.talkback",
];
// PROTECTED-END

const PROTECTED = new Set(PROTECTED_PACKAGES);
/** `extra` = what the phone itself reports as protected (its home screens, keyboards, this app's real package name). */
export const isProtectedPackage = (pkg: string, extra?: ReadonlySet<string> | readonly string[]): boolean =>
  PROTECTED.has(pkg) || (extra ? (extra instanceof Set ? extra.has(pkg) : (extra as readonly string[]).includes(pkg)) : false);

// ---------------------------------------------------------------------------------------------------------------- validating what is stored / sent
const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/;
export const isPackageName = (v: unknown): v is string => typeof v === "string" && v.length <= 255 && PACKAGE_RE.test(v);

export const MAX_BLOCKED_APPS = 300;
const labelOf = (v: unknown, fallback: string): string => {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return t || fallback;
};

/** A clean selection: valid package names only, no repeats, nothing protected, nothing beyond the limit. First occurrence wins. */
export function sanitizeApps(list: unknown, extraProtected?: ReadonlySet<string> | readonly string[]): BlockedApp[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: BlockedApp[] = [];
  for (const item of list) {
    const rec = (typeof item === "string" ? { packageName: item } : item) as { packageName?: unknown; label?: unknown } | null;
    const pkg = rec && typeof rec === "object" ? rec.packageName : undefined;
    if (!isPackageName(pkg) || seen.has(pkg) || isProtectedPackage(pkg, extraProtected)) continue;
    seen.add(pkg);
    out.push({ packageName: pkg, label: labelOf(rec!.label, pkg) });
    if (out.length >= MAX_BLOCKED_APPS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- categories
export type AppCategory = "social" | "entertainment" | "games" | "news" | "other";
export type AppFilter = "all" | "selected" | AppCategory;

export const CATEGORY_LABELS: Record<AppCategory, string> = {
  social: "Social & chat", entertainment: "Video & entertainment", games: "Games", news: "News", other: "Other",
};
export const FILTER_ORDER: readonly AppFilter[] = ["all", "selected", "social", "entertainment", "games", "news", "other"];
export const FILTER_LABELS: Record<AppFilter, string> = { all: "All", selected: "Selected", ...CATEGORY_LABELS };

/** Android's category name → the groups the picker offers. Apps that declare no category fall under "Other". */
export function categoryOf(android: string): AppCategory {
  switch (android) {
    case "social": return "social";
    case "video": case "audio": case "image": return "entertainment";
    case "game": return "games";
    case "news": return "news";
    default: return "other";
  }
}

// ---------------------------------------------------------------------------------------------------------------- list helpers
/** Lower-case, accents removed, single spaces — so "Café" is found by "cafe". */
export const normalizeText = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export const displayName = (a: { label: string; packageName: string }): string => a.label.trim() || a.packageName;

export function sortApps(apps: readonly InstalledApp[]): InstalledApp[] {
  return [...apps].sort((a, b) => displayName(a).localeCompare(displayName(b), undefined, { sensitivity: "base", numeric: true }) || (a.packageName < b.packageName ? -1 : a.packageName > b.packageName ? 1 : 0));
}

/** The apps the person can choose from: what the phone reported, minus anything that can never be blocked. */
export function selectableApps(apps: readonly InstalledApp[], extraProtected?: ReadonlySet<string> | readonly string[]): InstalledApp[] {
  const seen = new Set<string>();
  const out: InstalledApp[] = [];
  for (const a of apps) {
    if (!a || !isPackageName(a.packageName) || seen.has(a.packageName)) continue;
    seen.add(a.packageName);
    if (a.blockable === false || isProtectedPackage(a.packageName, extraProtected)) continue;
    out.push({ packageName: a.packageName, label: typeof a.label === "string" ? a.label : "", category: typeof a.category === "string" ? a.category : "undefined", system: !!a.system, blockable: true });
  }
  return sortApps(out);
}

/** Search (every word must match the app's name or its package name — without the leading "com." unless the word itself contains a dot) and filter (a group, or only the selected ones). */
export function filterApps(apps: readonly InstalledApp[], o: { query?: string; filter?: AppFilter; selected?: ReadonlySet<string> }): InstalledApp[] {
  const words = normalizeText(o.query ?? "").split(" ").filter(Boolean);
  const filter = o.filter ?? "all";
  return apps.filter((a) => {
    if (filter === "selected" && !o.selected?.has(a.packageName)) return false;
    if (filter !== "all" && filter !== "selected" && categoryOf(a.category) !== filter) return false;
    if (!words.length) return true;
    const full = a.packageName.toLowerCase();
    const hay = `${normalizeText(displayName(a))} ${full.replace(/^(com|org|net|io)\./, "")}`;   // (the "com." every ID starts with would match any letter "m")
    return words.every((w) => hay.includes(w) || (w.includes(".") && full.includes(w)));          // …but a word with a dot in it is an ID being typed ("com.insta"), so it is matched against the whole ID
  });
}

/** How many apps are in each group (for the little counts on the filter chips). */
export function countByFilter(apps: readonly InstalledApp[], selected: ReadonlySet<string>): Record<AppFilter, number> {
  const c: Record<AppFilter, number> = { all: apps.length, selected: 0, social: 0, entertainment: 0, games: 0, news: 0, other: 0 };
  for (const a of apps) { c[categoryOf(a.category)]++; if (selected.has(a.packageName)) c.selected++; }
  return c;
}

/** "Facebook", "Facebook and Instagram", "Facebook, Instagram and WhatsApp", "Facebook, Instagram and 3 more" (never "and 1 more"). */
export function summarizeApps(apps: readonly { label: string; packageName: string }[], show = 2): string {
  const names = apps.map(displayName);
  if (names.length === 0) return "No apps";
  if (names.length <= show + 1) return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const rest = names.length - show;
  return `${names.slice(0, show).join(", ")} and ${rest} more`;
}
