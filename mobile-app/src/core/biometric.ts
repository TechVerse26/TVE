// Fingerprint unlock — what the phone can do, what to tell the student, and the "turn it on" rule.
// No native or React imports: the plugin is passed in (see biometric-plugin.ts), so every rule below is unit-tested without a phone.

/** The part of the plugin's `CheckBiometryResult` this app reads (names match @aparajita/capacitor-biometric-auth 9.x). */
export interface BiometryInfo {
  /** Some biometry that apps may use is available AND the user has enrolled in it. */
  isAvailable: boolean;
  /** Strong (Class 3 — in practice a fingerprint) biometry is available AND enrolled. */
  strongBiometryIsAvailable: boolean;
  /** The phone has a PIN, pattern or password. */
  deviceIsSecure: boolean;
  code?: string;
  strongCode?: string;
  reason?: string;
  strongReason?: string;
}

export interface PromptOptions { title: string; subtitle: string; reason: string; cancelTitle: string }

/** The native side. Both calls may reject when the plugin is missing or the OS refuses. */
export interface BiometricBackend {
  check(): Promise<BiometryInfo>;
  /** Resolves ONLY when the user passes the system fingerprint prompt; otherwise rejects with an error carrying `code`. */
  authenticate(options: PromptOptions): Promise<void>;
}

export type AvailabilityState =
  | "ready" | "not-enrolled" | "no-hardware" | "weak-only" | "no-screen-lock" | "lockout" | "os-blocked" | "no-plugin" | "not-native";

export interface Availability {
  state: AvailabilityState;
  /** Fingerprint unlock can be turned on / used right now. */
  ready: boolean;
  /** Plain-language status for the Settings screen. */
  message: string;
  /** Does the phone have usable biometric hardware? (null = unknown) */
  sensor: boolean | null;
  /** Is a fingerprint saved on the phone? (null = unknown) */
  enrolled: boolean | null;
  /** Does the phone have a screen lock (PIN / pattern / password)? (null = unknown) */
  screenLock: boolean | null;
}

export const AVAILABILITY_TEXT: Record<AvailabilityState, string> = {
  ready: "Fingerprint authentication is available.",
  "not-enrolled": "No fingerprint has been enrolled. Please configure fingerprint authentication in your device settings.",
  "no-hardware": "Biometric hardware is unavailable on this device.",
  "weak-only": "Only face or another lower-security unlock is set up on this phone. Add a fingerprint in your device settings to use Fingerprint Unlock.",
  "no-screen-lock": "Set a screen lock (PIN, pattern or password) and add a fingerprint in your device settings first.",
  lockout: "Fingerprint is temporarily locked after too many failed attempts. Try again in a little while.",
  "os-blocked": "Android isn't letting apps use biometrics right now. Check your device's security settings.",
  "no-plugin": "Fingerprint authentication isn't available in this build of the app.",
  "not-native": "Fingerprint Unlock works in the Android app only.",
};

export const ENABLED_MESSAGE = "Fingerprint authentication has been successfully enabled.";
export const STORAGE_FAILED_MESSAGE = "Couldn't save this setting on your phone. Free up some space and try again.";

/** Turns the plugin's answer (or its absence) into a state the UI can show. `native` = running inside the Android app. */
export function describeAvailability(info: BiometryInfo | null, native: boolean): Availability {
  const make = (state: AvailabilityState, sensor: boolean | null, enrolled: boolean | null, screenLock: boolean | null): Availability =>
    ({ state, ready: state === "ready", message: AVAILABILITY_TEXT[state], sensor, enrolled, screenLock });
  if (!native) return make("not-native", null, null, null);
  if (!info) return make("no-plugin", null, null, null);
  const secure = typeof info.deviceIsSecure === "boolean" ? info.deviceIsSecure : null;
  if (info.strongBiometryIsAvailable) return make("ready", true, true, secure);
  // Only a weak biometry (usually face unlock) is enrolled: it is NOT accepted for a *fingerprint* lock.
  if (info.isAvailable) return make("weak-only", true, false, secure);
  const code = info.strongCode || info.code || "";
  if (code === "biometryLockout") return make("lockout", true, null, secure);
  if (code === "biometryNotEnrolled") return info.deviceIsSecure === false ? make("no-screen-lock", true, false, false) : make("not-enrolled", true, false, secure);
  if (code === "passcodeNotSet" || code === "noDeviceCredential") return make("no-screen-lock", null, false, false);
  if (code === "biometryNotAvailable") return make("no-hardware", false, false, secure);
  return make("os-blocked", null, null, secure);
}

/** States in which a fingerprint can not work until the student changes something on the phone (lockout is only temporary). */
export const isHardAvailability = (s: AvailabilityState) => s === "not-enrolled" || s === "no-hardware" || s === "weak-only" || s === "no-screen-lock" || s === "os-blocked" || s === "no-plugin";

export async function checkAvailability(backend: BiometricBackend, native: boolean): Promise<Availability> {
  if (!native) return describeAvailability(null, false);
  try { return describeAvailability(await backend.check(), true); } catch { return describeAvailability(null, true); }
}

// ------------------------------------------------------------------------------------------------------------- the prompt
export type FailureKind = "cancelled" | "failed" | "lockout" | "not-enrolled" | "unavailable" | "no-plugin" | "error";

export const FAILURE_TEXT: Record<FailureKind, string> = {
  cancelled: "Fingerprint check was cancelled.",
  failed: "Fingerprint not recognised. Try again.",
  lockout: "Too many attempts. Fingerprint is locked for a short time — wait a moment or use your password.",
  "not-enrolled": "No fingerprint is saved on this phone any more. Use your password to continue.",
  unavailable: "Fingerprint isn't available right now. Use your password to continue.",
  "no-plugin": "Fingerprint unlock can't run on this device. Use your password to continue.",
  error: "Couldn't check your fingerprint. Try again or use your password.",
};

/** Maps whatever the plugin threw (a `BiometryError` carries a string `code`) to one of our kinds. Never throws. */
export function classifyFailure(err: unknown): FailureKind {
  const e = err as { code?: unknown; message?: unknown } | null | undefined;
  const code = typeof e?.code === "string" ? e.code : "";
  switch (code) {
    case "userCancel": case "userFallback": case "appCancel": case "systemCancel": return "cancelled";
    case "authenticationFailed": return "failed";
    case "biometryLockout": return "lockout";
    case "biometryNotEnrolled": return "not-enrolled";
    case "biometryNotAvailable": case "noDeviceCredential": case "passcodeNotSet": case "invalidContext": case "notInteractive": return "unavailable";
  }
  const message = typeof e?.message === "string" ? e.message : "";
  // Capacitor reports a plugin that is not in the build as UNIMPLEMENTED; a missing JS chunk shows up as a failed dynamic import.
  if (code === "UNIMPLEMENTED" || /unimplemented|not implemented|plugin is not|failed to fetch dynamically imported|cannot find module/i.test(message)) return "no-plugin";
  return "error";
}

export type PromptPurpose = "enable" | "unlock";
export const PROMPTS: Record<PromptPurpose, PromptOptions> = {
  enable: { title: "Turn on Fingerprint Unlock", subtitle: "Tech Verse Exam", reason: "Confirm your fingerprint to turn on Fingerprint Unlock.", cancelTitle: "Cancel" },
  unlock: { title: "Unlock Tech Verse Exam", subtitle: "Use your fingerprint to continue", reason: "Unlock Tech Verse Exam", cancelTitle: "Cancel" },
};

export type PromptResult = { ok: true } | { ok: false; kind: FailureKind; message: string };

/** Shows the native fingerprint dialog. `ok: true` ONLY when the plugin's promise resolved — nothing here can fake a success. */
export async function promptFingerprint(backend: BiometricBackend, purpose: PromptPurpose): Promise<PromptResult> {
  try { await backend.authenticate(PROMPTS[purpose]); return { ok: true }; }
  catch (err) { const kind = classifyFailure(err); return { ok: false, kind, message: FAILURE_TEXT[kind] }; }
}

// ------------------------------------------------------------------------------------------------------------- turning it on
export type EnableResult = { ok: true } | { ok: false; reason: AvailabilityState | FailureKind | "storage"; message: string };

/**
 * The only way the preference is ever switched on: (1) the phone must have an enrolled fingerprint, (2) the student must pass
 * the native prompt right now, (3) only then is the setting saved. A failed or cancelled prompt saves nothing.
 * `save` returns false when the phone could not store the setting — that is reported, never hidden.
 */
export async function enableFingerprintUnlock(deps: { backend: BiometricBackend; native: boolean; uid: string; save: (uid: string) => boolean }): Promise<EnableResult> {
  const availability = await checkAvailability(deps.backend, deps.native);
  if (!availability.ready) return { ok: false, reason: availability.state, message: availability.message };
  const prompt = await promptFingerprint(deps.backend, "enable");
  if (!prompt.ok) return { ok: false, reason: prompt.kind, message: prompt.message };
  if (!deps.save(deps.uid)) return { ok: false, reason: "storage", message: STORAGE_FAILED_MESSAGE };
  return { ok: true };
}
