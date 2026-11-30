import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const API_DIR = resolve(ROOT_DIR, "apps/api");
export const WEB_DIR = resolve(ROOT_DIR, "apps/web");
export const WRANGLER_BIN = resolve(ROOT_DIR, "node_modules/.bin/wrangler");

/** Everything a browser-suite run writes, gitignored. */
export const E2E_BUILD_DIR = resolve(ROOT_DIR, "build/e2e");
/** The fixture data, its D1 bundle and its D1 state, rebuilt on every run. */
export const E2E_FIXTURE_DIR = resolve(E2E_BUILD_DIR, "fixture");
export const E2E_D1_STATE_DIR = resolve(E2E_FIXTURE_DIR, "d1");
