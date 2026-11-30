// Tags that keep a scenario on one target, read by the projects'
// `grepInvert` in playwright.config.ts. Each tagged test still runs on the
// other target and shows in `--list`: nothing is skipped silently.

/** The Astro site does not serve this page yet (/explore/ in #142, /countries/ in #141), which remove the tag. */
export const LEGACY_PENDING_ASTRO = "@legacy-pending-astro";

/** Behaviour only the Astro site has (stale-response guards, filter labels); the frozen legacy is not fixed. */
export const ASTRO_ONLY = "@astro-only";
