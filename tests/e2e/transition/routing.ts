// What the transition harness's single origin dispatches where: the production
// routing of `routeOwner`, with the website's Worker split into two builds, so
// a scenario can deploy build B over build A.
import { routeOwner } from "../../operations/route-table.js";

export type AstroBuild = "a" | "b";
export type Upstream = "api" | `astro-${AstroBuild}`;

export interface TransitionState {
  /** The website build the web routes serve. */
  build: AstroBuild;
  /**
   * The build that answers `/_astro/*` when it differs from `build`: a
   * location still on the old version served the HTML, the new one serves
   * its scripts (version skew during a deploy, #168).
   */
  assets?: AstroBuild;
}

/** The local server that answers `path`. */
export function upstreamFor(path: string, { build, assets }: TransitionState): Upstream {
  if (routeOwner(path) === "api") return "api";
  if (assets !== undefined && path.startsWith("/_astro/")) return `astro-${assets}`;
  return `astro-${build}`;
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
  return { proxy: base, api: base + 1, "astro-a": base + 2, "astro-b": base + 3 };
}
