import { resolve } from "node:path";
import { ROOT_DIR } from "../support/paths.js";
import type { AstroBuild } from "./routing.js";

/** Everything a transition-harness run writes, gitignored, beside the browser suite's fixture. */
export const TRANSITION_DIR = resolve(ROOT_DIR, "build/e2e/transition");
export const TRANSITION_D1_STATE_DIR = resolve(TRANSITION_DIR, "fixture/d1");

/** The copy of apps/web/dist that serves build `build`. */
export function buildDir(build: AstroBuild) {
  return resolve(TRANSITION_DIR, `astro-${build}`);
}
