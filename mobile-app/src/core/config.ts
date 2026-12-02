const env = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;

/** The website. Its /api/push serverless API and its clock are reused by the app. */
export const SITE_URL = (env.VITE_SITE_URL || "https://tvexam.vercel.app").replace(/\/+$/, "");
export const API_BASE = `${(env.VITE_API_BASE || SITE_URL).replace(/\/+$/, "")}/api/push/`;
export const APP_VERSION = env.VITE_APP_VERSION || "1.0.0";
/** The build number of the APK (the GitHub Actions run number). Shown next to the version, so after an update you can see on the phone that the NEW build is running. Empty on a local build. */
export const APP_BUILD = (env.VITE_APP_BUILD || "").trim();
export const SUPPORT_EMAIL = "";
