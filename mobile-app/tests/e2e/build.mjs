// Browser smoke-test bundle: the REAL app code, with Firebase swapped for the website's in-memory test doubles
// (../../../tests/e2e/mock) and Ionic / the router replaced by tiny stand-ins. Optional; needs esbuild + global react.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "..", "..");
const site = resolve(app, "..");
const out = join(here, ".out");
const sh = join(out, "shims");
mkdirSync(sh, { recursive: true });
const G = process.env.GLOBAL_NODE_MODULES || execFileSync("npm", ["root", "-g"]).toString().trim();
const ESBUILD = process.env.ESBUILD || "esbuild";
const w = (n, s) => { writeFileSync(join(sh, n), s); return join(sh, n); };
const mock = (n) => join(site, "tests", "e2e", "mock", n);

// every icon name the app imports from ionicons becomes a harmless string
const icons = new Set();
(function scan(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== "shared") scan(p); } else if (/\.tsx?$/.test(f)) for (const m of readFileSync(p, "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*"ionicons\/icons"/g)) m[1].split(",").map((x) => x.trim()).filter(Boolean).forEach((x) => icons.add(x)); } })(join(app, "src"));
// The value of every icon stays its NAME (tests look at data-icon); the real drawing is looked up by that name so screenshots show real icons.
const real = await import(pathToFileURL(join(app, "node_modules", "ionicons", "icons", "index.mjs")).href).catch(() => ({}));
const ICON_CSS = "<style>.ionicon{fill:%23000;stroke:%23000}.ionicon-fill-none{fill:none}.ionicon-stroke-width{stroke-width:32px}</style>";
const drawing = (n) => (typeof real[n] === "string" ? real[n].replace(/^(data:image\/svg\+xml;utf8,<svg[^>]*>)/, `$1${ICON_CSS}`) : "");
const iconsShim = w("icons.js", [...icons].map((n) => `export const ${n} = "${n}";`).join("\n") + `\nexport const __SVG = ${JSON.stringify(Object.fromEntries([...icons].map((n) => [n, drawing(n)])))};`);

const ionic = w("ionic.jsx", `
import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
const R = createContext(null); const P = createContext({});
const match = (pat, path, exact) => { if (pat === undefined) return {}; const a = pat.split("/").filter(Boolean), b = path.split("/").filter(Boolean); if (exact && a.length !== b.length) return null; const params = {}; for (let i = 0; i < a.length; i++) { if (a[i].startsWith(":")) params[a[i].slice(1)] = b[i]; else if (a[i] !== b[i]) return null; } return b.length >= a.length ? params : null; };
export function IonReactRouter({ children }) {
  const [loc, setLoc] = useState({ pathname: location.pathname, search: location.search, hash: "" });
  useEffect(() => { const f = () => setLoc({ pathname: location.pathname, search: location.search, hash: "" }); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const api = useMemo(() => ({ loc, push(path, dir, action) { const [p, s = ""] = path.split("?"); (action === "replace" ? history.replaceState : history.pushState).call(history, {}, "", path); window.__NAV__ = (window.__NAV__ || []).concat(path); setLoc({ pathname: p, search: s ? "?" + s : "", hash: "" }); }, goBack() { history.back(); }, canGoBack() { return history.length > 1; } }), [loc]);
  return <R.Provider value={api}>{children}</R.Provider>;
}
export const useIonRouter = () => useContext(R);
export const useLocation = () => useContext(R).loc;
export const useParams = () => useContext(P);
export const Route = () => null;
export function Redirect({ to }) { const r = useContext(R); useEffect(() => { r.push(to, "root", "replace"); }, [to]); return null; }
export function IonRouterOutlet({ children }) { const { loc } = useContext(R); let hit = null, params = {}; React.Children.forEach(children, (c) => { if (hit || !c || !c.props) return; const m = match(c.props.path, loc.pathname, c.props.exact); if (m) { hit = c; params = m; } }); return <P.Provider value={params}>{hit ? hit.props.children : null}</P.Provider>; }
export const IonApp = ({ children }) => <div id="ionapp">{children}</div>;
export const IonPage = ({ children }) => <div className="ion-page">{children}</div>;
export const IonContent = ({ children }) => <div className="ion-content">{children}</div>;
export const IonRefresher = () => null; export const IonRefresherContent = () => null;
import { __SVG } from "./icons.js";
export const IonIcon = ({ icon, className }) => { const svg = __SVG[icon]; const url = svg ? 'url("' + svg + '")' : undefined;
  return React.createElement("ion-icon", { "data-icon": icon, class: className, "aria-hidden": "true", style: url ? { display: "inline-block", width: "1em", height: "1em", backgroundColor: "currentColor", WebkitMaskImage: url, maskImage: url, WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskSize: "contain", maskSize: "contain", WebkitMaskPosition: "center", maskPosition: "center" } : undefined }); };
export const IonModal = ({ isOpen, children }) => (isOpen ? <div role="dialog">{children}</div> : null);
export const IonToggle = ({ checked, onIonChange }) => <input type="checkbox" checked={!!checked} onChange={(e) => onIonChange({ detail: { checked: e.target.checked } })} />;
export const setupIonicReact = () => {};
export const useIonAlert = () => [(o) => { window.__ALERTS__ = (window.__ALERTS__ || []).concat(o.header || ""); if (window.__ALERT_ACCEPT__ === false) { const c = (o.buttons || []).find((b) => b.role === "cancel"); c?.handler?.(); return; } const ok = [...(o.buttons || [])].reverse().find((b) => b.role !== "cancel"); const vals = {}; (o.inputs || []).forEach((i) => (vals[i.name] = window.__ALERT_INPUT__ ?? i.value)); ok?.handler?.(vals); }];
export const useIonToast = () => [(o) => { window.__TOASTS__ = (window.__TOASTS__ || []).concat(o.message); }];
export const useIonActionSheet = () => [(o) => { window.__SHEET__ = o; }];
`);
const rr = w("rr.jsx", `export { useLocation, useParams, Route, Redirect } from "./ionic.jsx";`);
const rrIonic = w("ionrr.jsx", `export { IonReactRouter } from "./ionic.jsx";`);
const cap = (n, s) => w(n, s);
// A scripted stand-in for the native FocusMode plugin (plugins/tve-focus-mode). TEST DOUBLE: it exercises the app's screens and its hand-over logic.
// It is NOT the Android blocker (usage access + a window over other apps) - whether another app is really blocked can only be proven on a phone (see docs/STUDY-FOCUS.md).
// Creating window.__FOCUS__ before the app starts gives the build "the plugin" (without it: an Android build that was made without the plugin):
//   { permission, usage, overlay, notifications, running, starting, sdk, ownPackage, apps, protectedExtra, plan, plans: [], calls: [], opened: [], fail: { status, set, list, icons }, noIcon: [], delay: { list } }
// "permission" is shorthand for BOTH required switches ("Usage access" and "Display over other apps"); give usage / overlay to set one on its own.
// "notifications" (optional switch) is on unless set to false. "starting" = the service was just asked to start and is not up yet.
// Test hooks: window.__FOCUS_EMIT__() = Android tells the app "status changed" · window.__FOCUS_WOULD_BLOCK__(pkg) = would this stand-in blocker block that app right now?
const fakeFocus = cap("fake-focus.js", `
import { evaluateSnapshot, shouldBlock } from ${JSON.stringify(join(app, "src", "core", "focus", "schedule.ts"))};
import { momentOf } from ${JSON.stringify(join(app, "src", "core", "study", "dates.ts"))};
const A = (packageName, label, category = "undefined", more = {}) => ({ packageName, label, category, system: false, blockable: true, ...more });
const defaultApps = () => [
  A("com.facebook.katana", "Facebook", "social"), A("com.instagram.android", "Instagram", "social"), A("com.whatsapp", "WhatsApp", "social"),
  A("com.google.android.youtube", "YouTube", "video"), A("com.spotify.music", "Spotify", "audio"), A("com.supercell.clashofclans", "Clash of Clans", "game"),
  A("com.android.chrome", "Chrome"), A("com.google.android.calculator", "Calculator", "undefined", { system: true }),
  A("com.android.settings", "Settings", "undefined", { system: true }), A("com.android.dialer", "Phone", "undefined", { system: true }),
  A("com.example.keyboard", "Fancy Keyboard"), A("com.techverse.exam", "Tech Verse Exam"),
  ...Array.from({ length: 52 }, (_, i) => A("com.example.sample" + String(i + 1).padStart(2, "0"), "Sample app " + String(i + 1).padStart(2, "0"), i % 5 === 0 ? "news" : "undefined")),
];
const sw = (s, k) => (s[k] !== undefined ? !!s[k] : !!s.permission);
const S = () => {
  const s = (window.__FOCUS__ = window.__FOCUS__ || {});
  s.permission ??= false; s.running ??= sw(s, "usage") && sw(s, "overlay"); s.starting ??= false; s.sdk ??= 34; s.ownPackage ??= "com.techverse.exam";
  s.apps ??= defaultApps(); s.protectedExtra ??= ["com.example.keyboard"]; s.plan ??= ""; s.plans ??= []; s.calls ??= []; s.opened ??= [];
  s.fail ??= {}; s.noIcon ??= []; s.delay ??= {};
  return s;
};
const listeners = new Set();
// The blocker lives in Android, not in the app: its state (and the plan it holds) must survive the app being closed and reopened. A page reload is the stand-in.
const save = () => { try { localStorage.setItem("__focus_native", JSON.stringify(window.__FOCUS__)); } catch {} };
window.__FOCUS_SAVE__ = save;
function fnv1a(text) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
const parse = (text) => { try { const o = JSON.parse(text); return o && typeof o === "object" && Array.isArray(o.rules) && Array.isArray(o.blocked) ? o : null; } catch { return null; } };
const decide = () => { const s = S(); const snap = s.plan ? parse(s.plan) : null; return { s, snap, d: snap ? evaluateSnapshot(snap, momentOf(new Date())) : { active: false } }; };
function status() {
  const { s, snap, d } = decide();
  const usage = sw(s, "usage"), overlay = sw(s, "overlay");
  const armed = !!(snap && snap.enabled && snap.blocked.length > 0);
  const out = { available: true, usageAccess: usage, overlayAllowed: overlay, notificationsOn: s.notifications === undefined ? true : !!s.notifications,
    serviceRunning: !!s.running, serviceStarting: !!s.starting && !s.running, active: !!(usage && overlay && s.running && armed && d.active), armed,
    rules: snap ? snap.rules.length : 0, apps: snap ? snap.blocked.length : 0, fingerprint: fnv1a(s.plan), ownPackage: s.ownPackage, sdk: s.sdk };
  if (out.active) { out.label = d.label; out.endsAtMin = d.endsAtMin; }
  return out;
}
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const later = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
export const fakeFocusPlugin = {
  async getStatus() { const s = S(); s.calls.push("getStatus"); if (s.fail.status) throw new Error("status failed"); return status(); },
  async setSnapshot(o) { const s = S(); s.calls.push("setSnapshot"); if (s.fail.set) throw new Error("set failed"); s.plan = String(o && o.json); s.plans.push(s.plan); save(); return status(); },
  async clearSnapshot() { const s = S(); s.calls.push("clearSnapshot"); s.plan = ""; save(); return status(); },
  async listApps() { const s = S(); s.calls.push("listApps"); await later(s.delay.list); if (s.fail.list) throw new Error("list failed"); return { apps: s.apps, ownPackage: s.ownPackage, protectedExtra: s.protectedExtra }; },
  async getIcons(o) { const s = S(); const pk = (o && o.packages) || []; s.calls.push("getIcons:" + pk.length); if (s.fail.icons) throw new Error("icons failed"); const icons = {}; for (const p of pk) if (!s.noIcon.includes(p)) icons[p] = PNG; return { icons }; },
  async openUsageAccessSettings() { S().opened.push("usage"); save(); return { opened: true }; },
  async openOverlaySettings() { S().opened.push("overlay"); save(); return { opened: true }; },
  async openNotificationSettings() { S().opened.push("notifications"); save(); return { opened: true }; },
  async openAppSettings() { S().opened.push("appInfo"); save(); return { opened: true }; },
  async previewBlockScreen() { const s = S(); if (!sw(s, "overlay")) return { opened: false }; s.opened.push("preview"); save(); return { opened: true }; },
  async addListener(ev, cb) { if (ev === "statusChanged") listeners.add(cb); return { remove: async () => { listeners.delete(cb); } }; },
};
window.__FOCUS_EMIT__ = () => { const st = status(); [...listeners].forEach((f) => f(st)); };
window.__FOCUS_WOULD_BLOCK__ = (pkg) => { const { s, snap, d } = decide(); return !!(sw(s, "usage") && sw(s, "overlay") && s.running && snap && snap.enabled && shouldBlock(snap, d, pkg, [s.ownPackage, ...s.protectedExtra])); };
`);
const capCore = cap("cap-core.js", `import { fakeFocusPlugin } from "./fake-focus.js";
export const Capacitor = { isNativePlatform: () => !!window.__NATIVE__, getPlatform: () => (window.__NATIVE__ ? "android" : "web"), isPluginAvailable: (n) => n === "FocusMode" && !!window.__FOCUS__ };
export const registerPlugin = (name) => { if (name === "FocusMode") return fakeFocusPlugin; throw new Error("no test double for the Capacitor plugin " + name); };
export const CapacitorHttp = { request: async () => ({ status: 200, headers: { date: new Date().toUTCString() }, data: "" }), post: async (o) => { (window.__POSTS__ = window.__POSTS__ || []).push(o); return { status: 200, headers: {}, data: { ok: true, job: { id: "j1" } } }; } };`);
const noop = w("cap-noop.js", `const h = { remove() {} }; const any = new Proxy({}, { get: (_, k) => (k === "then" ? undefined : async () => ({ connected: true, ...h })) });
export const App = any, Network = any, Haptics = any, Keyboard = any, PushNotifications = any, SplashScreen = any, StatusBar = any; export const ImpactStyle = {}, NotificationType = {}, Style = {};`);
// App lifecycle the tests can drive: window.__APP_EMIT__("appStateChange", { isActive: false }) = the app goes to the background.
const capApp = cap("cap-app.js", `const L = (window.__APPL__ = window.__APPL__ || {});
export const App = {
  addListener: async (ev, cb) => { if (window.__APP_DELAY__) await new Promise((r) => setTimeout(r, window.__APP_DELAY__)); (L[ev] = L[ev] || new Set()).add(cb); return { remove: async () => { L[ev] && L[ev].delete(cb); } }; },
  exitApp: async () => { window.__EXITED__ = (window.__EXITED__ || 0) + 1; },
  minimizeApp: async () => { window.__MINIMIZED__ = (window.__MINIMIZED__ || 0) + 1; },
};
window.__APP_EMIT__ = (ev, data) => { (L[ev] ? [...L[ev]] : []).forEach((f) => f(data)); };`);
const capSplash = cap("cap-splash.js", `export const SplashScreen = { hide: async (o) => { (window.__SPLASH_HIDES__ = window.__SPLASH_HIDES__ || []).push(o || {}); }, show: async () => {} };`);
const capStatus = cap("cap-status.js", `export const StatusBar = { setStyle: async (o) => { (window.__STATUS__ = window.__STATUS__ || []).push({ style: o.style }); }, setBackgroundColor: async (o) => { (window.__STATUS__ = window.__STATUS__ || []).push({ color: o.color }); } };
export const Style = { Dark: "DARK", Light: "LIGHT" };`);
// A scripted stand-in for @aparajita/capacitor-biometric-auth (same export names and shapes as the real 9.x API).
// window.__BIO__ = { available, strong, secure, code, results: ["ok" | <BiometryErrorType>, ...], prompts: [], checks: 0, delay, checkError }
const fakeBio = cap("fake-biometric.js", `const S = () => { const s = (window.__BIO__ = window.__BIO__ || {}); s.available ??= true; s.strong ??= true; s.secure ??= true; s.code ??= ""; s.results ??= []; s.prompts ??= []; s.checks ??= 0; return s; };
export const AndroidBiometryStrength = { weak: 0, strong: 1 };
export const BiometricAuth = {
  async checkBiometry() {
    const s = S(); s.checks++;
    if (s.checkError) { const e = new Error(s.checkError); e.code = s.checkError; throw e; }
    const strong = !!(s.available && s.strong);
    return { isAvailable: !!s.available, strongBiometryIsAvailable: strong, deviceIsSecure: !!s.secure, biometryType: 3, biometryTypes: [3], reason: "", code: s.available ? "" : s.code, strongReason: "", strongCode: strong ? "" : s.code };
  },
  async authenticate(o) {
    const s = S(); s.prompts.push(o);
    const next = s.results.length ? s.results.shift() : "ok";
    if (s.delay) await new Promise((r) => setTimeout(r, s.delay));
    if (next === "ok") return;
    const e = new Error(String(next)); e.code = String(next); throw e;
  },
};`);
const fAuth = w("f-auth.js", `export * from ${JSON.stringify(mock("firebase-auth.js"))}; import { getAuth, onAuthStateChanged as baseOnAuth } from ${JSON.stringify(mock("firebase-auth.js"))};
export const initializeAuth = (a) => getAuth(a); export const indexedDBLocalPersistence = 1, browserLocalPersistence = 2; export const sendEmailVerification = async () => {};
// Test hooks (all optional): window.__MOCK__.authNever = auth never answers · authDelayMs = it answers late · reauthErrors = ["auth/wrong-password", …]
// makes the next password re-checks fail with those Firebase codes (one per call).
export function onAuthStateChanged(a, cb) {
  const M = window.__MOCK__;
  if (M.authNever) return () => {};
  if (M.authDelayMs) { let off = () => {}; let dead = false; const id = setTimeout(() => { if (!dead) off = baseOnAuth(a, cb); }, M.authDelayMs); return () => { dead = true; clearTimeout(id); off(); }; }
  return baseOnAuth(a, cb);
}
export const reauthenticateWithCredential = async () => { const code = (window.__MOCK__.reauthErrors || []).shift(); if (code) { const e = new Error(code); e.code = code; throw e; } };`);
const fStore = w("f-store.js", `export * from ${JSON.stringify(mock("firebase-firestore.js"))}; import { getFirestore } from ${JSON.stringify(mock("firebase-firestore.js"))};
export const initializeFirestore = (a) => getFirestore(a); export const persistentLocalCache = () => ({}); export const persistentSingleTabManager = () => ({});`);
const empty = w("empty.css", "");

const args = [
  join(app, "src", "main.tsx"), "--bundle", "--format=iife", `--outfile=${join(out, "app.js")}`, "--jsx=automatic", "--loader:.js=jsx", "--log-level=warning",
  "--define:process.env.NODE_ENV=\"development\"", "--define:import.meta.env={}",
  `--alias:react=${join(G, "react")}`, `--alias:react-dom=${join(G, "react-dom")}`,
  `--alias:react-router-dom=${rr}`, `--alias:@ionic/react-router=${rrIonic}`, `--alias:@ionic/react=${ionic}`, `--alias:ionicons/icons=${iconsShim}`,
  `--alias:firebase/app=${mock("firebase-app.js")}`, `--alias:firebase/auth=${fAuth}`, `--alias:firebase/firestore=${fStore}`,
  `--alias:@capacitor/core=${capCore}`, ...["haptics", "keyboard", "network", "push-notifications"].map((n) => `--alias:@capacitor/${n}=${noop}`),
  `--alias:@capacitor/app=${capApp}`, `--alias:@capacitor/splash-screen=${capSplash}`, `--alias:@capacitor/status-bar=${capStatus}`, `--alias:@aparajita/capacitor-biometric-auth=${fakeBio}`,
  "--loader:.png=dataurl",
];
for (const css of ["core", "normalize", "structure", "typography", "palettes/dark.class"]) args.push(`--alias:@ionic/react/css/${css}.css=${empty}`);
execFileSync(ESBUILD, args, { stdio: "inherit" });
// (.e2e-overlay is switched on by a suite that wants open sheets drawn over the screen like the real app's modals; the stand-in modal is otherwise inline)
writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>.e2e-overlay [role=dialog]{position:fixed;inset:0;z-index:50;overflow:auto;background:var(--c-bg)}</style><div id="root"></div><script src="/app.js"></script>`);
for (const f of ["logo-white.png", "favicon.png"]) copyFileSync(join(app, "public", f), join(out, f));   // the real logo files, served like the app does
console.log("e2e bundle ready:", join(out, "app.js"));
