import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { StatusBar, Style } from "@capacitor/status-bar";
import { SplashScreen } from "@capacitor/splash-screen";
import { Keyboard } from "@capacitor/keyboard";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";

export const isNative = () => Capacitor.isNativePlatform();
/** True only inside the Android app (not in a browser / PWA). Fingerprint Unlock is Android-only. */
export const isAndroidApp = () => { try { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android"; } catch { return false; } };

// While the animated splash is up the status bar stays navy like the splash; the theme's colour is applied when it hands over,
// so a light-theme phone doesn't flash a white status bar over the navy start-up screen.
let statusBarHeld = false;
let wantedDark: boolean | null = null;
export function holdStatusBar() { statusBarHeld = true; }
export async function releaseStatusBar() { statusBarHeld = false; if (wantedDark !== null) await styleStatusBar(wantedDark); }

/** Status bar colours follow the theme (light screens get dark icons). */
export async function styleStatusBar(dark: boolean) {
  wantedDark = dark;
  if (!isNative() || statusBarHeld) return;
  try {
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: dark ? "#0B1220" : "#FFFFFF" });
  } catch { /* not supported on this device */ }
}

let splashHidden = false;
/** Hides the NATIVE launch splash (once). Called as soon as the React splash — same navy, same logo — has painted its first frame. */
export async function hideSplash(fadeOutDuration = 250) {
  if (splashHidden || !isNative()) return;
  splashHidden = true;
  try { await SplashScreen.hide({ fadeOutDuration }); } catch { /* ignore */ }
}

export async function initNative() {
  if (!isNative()) return;
  try { await Keyboard.setAccessoryBarVisible({ isVisible: false }); } catch { /* android has none */ }
}

/** Calls `onChange(true)` when the app comes to the front and `onChange(false)` when it leaves. Uses Capacitor's app state and the page visibility as a backup. */
export function watchAppState(onChange: (active: boolean) => void): () => void {
  let dead = false;
  let handle: { remove: () => void | Promise<void> } | null = null;
  CapApp.addListener("appStateChange", (s) => onChange(!!s.isActive)).then((h) => { if (dead) void h.remove(); else handle = h; }).catch(() => { /* web: the visibility listener below is enough */ });
  const visibility = () => onChange(document.visibilityState === "visible");
  document.addEventListener("visibilitychange", visibility);
  return () => { dead = true; if (handle) void handle.remove(); document.removeEventListener("visibilitychange", visibility); };
}

/** Android Back on the lock screen sends the app to the background instead of walking back through hidden screens. */
export async function minimizeApp() {
  try { await CapApp.minimizeApp(); } catch { try { await CapApp.exitApp(); } catch { /* ignore */ } }
}

export async function haptic(kind: "tap" | "success" | "warning" = "tap") {
  if (!isNative()) return;
  try {
    if (kind === "tap") await Haptics.impact({ style: ImpactStyle.Light });
    else await Haptics.notification({ type: kind === "success" ? NotificationType.Success : NotificationType.Warning });
  } catch { /* ignore */ }
}
