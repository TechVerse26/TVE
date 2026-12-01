// The animated start-up splash is shown ONCE per launch. These are its timing rules, kept pure so they can be tested.

export interface SplashTiming {
  /** The splash stays at least this long once it is on screen, so the logo animation can finish instead of flashing. */
  minVisibleMs: number;
  /** Still waiting for the saved Firebase session after this long → show "still starting…". */
  slowAfterMs: number;
  /** Still waiting after this long → offer "Try again" (never a splash that can't end). */
  failAfterMs: number;
  /** Fade-out length. 0 for people who asked the phone to reduce motion. */
  fadeMs: number;
}

export function splashTiming(reducedMotion: boolean): SplashTiming {
  return reducedMotion
    ? { minVisibleMs: 250, slowAfterMs: 6000, failAfterMs: 12000, fadeMs: 0 }
    : { minVisibleMs: 900, slowAfterMs: 6000, failAfterMs: 12000, fadeMs: 280 };
}

/** How much longer to wait before leaving, given that the app is ready `elapsedMs` after the splash appeared. */
export const leaveDelayMs = (elapsedMs: number, t: SplashTiming) => Math.max(0, t.minVisibleMs - Math.max(0, elapsedMs));

export type WaitingNotice = "none" | "slow" | "failed";
/** What to tell the person while the app still isn't ready (authentication restore). Once ready there is nothing to say. */
export function waitingNotice(elapsedMs: number, ready: boolean, t: SplashTiming): WaitingNotice {
  if (ready) return "none";
  if (elapsedMs >= t.failAfterMs) return "failed";
  if (elapsedMs >= t.slowAfterMs) return "slow";
  return "none";
}

export const WAITING_TEXT: Record<Exclude<WaitingNotice, "none">, string> = {
  slow: "Still starting… check your internet connection.",
  failed: "This is taking longer than it should.",
};
