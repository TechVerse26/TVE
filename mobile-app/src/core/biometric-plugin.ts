// The one file that talks to the native biometric plugin: @aparajita/capacitor-biometric-auth (9.1.x = Capacitor 7).
// It is imported on demand, so the app starts — and Fingerprint Unlock reports "not available" — even if the plugin is missing.
import type { BiometricBackend, BiometryInfo, PromptOptions } from "./biometric";

type PluginModule = typeof import("@aparajita/capacitor-biometric-auth");
let loaded: Promise<PluginModule> | null = null;
const load = (): Promise<PluginModule> => {
  if (!loaded) loaded = import("@aparajita/capacitor-biometric-auth").catch((err) => { loaded = null; throw err; });
  return loaded;
};

export const pluginBackend: BiometricBackend = {
  async check(): Promise<BiometryInfo> {
    const { BiometricAuth } = await load();
    const r = await BiometricAuth.checkBiometry();
    return {
      isAvailable: r.isAvailable, strongBiometryIsAvailable: r.strongBiometryIsAvailable, deviceIsSecure: r.deviceIsSecure,
      code: r.code, strongCode: r.strongCode, reason: r.reason, strongReason: r.strongReason,
    };
  },

  async authenticate(o: PromptOptions): Promise<void> {
    const { BiometricAuth, AndroidBiometryStrength } = await load();
    await BiometricAuth.authenticate({
      reason: o.reason,
      cancelTitle: o.cancelTitle,
      androidTitle: o.title,
      androidSubtitle: o.subtitle,
      androidConfirmationRequired: false,
      // a fingerprint only (strong biometry); the phone's PIN / pattern is NOT accepted here — the app's own password fallback covers that
      androidBiometryStrength: AndroidBiometryStrength.strong,
      allowDeviceCredential: false,
    });
  },
};
