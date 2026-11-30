// What the transition harness's single origin dispatches where: the production
// routing of `routeOwner`, with the website's Worker split into two builds,
// so a scenario can flip the cutover, roll it back, or deploy build B. In both
// phases `/_astro/*` goes to the current build, as the web Worker holds that
// route before the cutover too.
import { routeOwner, type RoutingPhase } from "../../operations/route-table.js";

export type AstroBuild = "a" | "b";
export type Upstream = "legacy" | `astro-${AstroBuild}`;

export interface TransitionState {
  phase: RoutingPhase;
  /** The website build the web routes serve (`/_astro/*` always, `/*` once `astro`). */
  build: AstroBuild;
}

/** The local server that answers `path`: the API Worker is the legacy server. */
export function upstreamFor(path: string, { phase, build }: TransitionState): Upstream {
  return routeOwner(path, phase) === "api" ? "legacy" : `astro-${build}`;
}

export type TransitionPorts = Record<"proxy" | Upstream, number>;

const DEFAULT_BASE_PORT = 8790;

/**
 * The proxy listens on `E2E_TRANSITION_PORT` (8790 by default) and the three
 * servers on the next ports; their wrangler inspectors 1000 ports higher.
 */
export function transitionPorts(env: Record<string, string | undefined>): TransitionPorts {
  const value = env.E2E_TRANSITION_PORT;
  let base = DEFAULT_BASE_PORT;
  if (value !== undefined && value !== "") {
    base = Number(value);
    if (!/^\d+$/.test(value) || base < 1 || base + 3 > 64535) {
      throw new Error(
        `E2E_TRANSITION_PORT: expected a TCP port number up to 64532, got "${value}"`,
      );
    }
  }
  return { proxy: base, legacy: base + 1, "astro-a": base + 2, "astro-b": base + 3 };
}
