// The site the browser suite runs against, and the server that serves it on
// the fixture D1: the website of apps/web, built, with its `API` binding.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_DIR, E2E_D1_STATE_DIR, WEB_DIR, WRANGLER_BIN } from "./paths.js";
import { shellQuote } from "./shell.js";

/** The running site named by `E2E_BASE_URL`, none when it is unset or blank. */
export function externalBaseUrl(value: string | undefined): string | undefined {
  const url = value?.trim();
  return url ? url : undefined;
}

/**
 * Not 8787, so a developer's `api:dev` is never mistaken for the suite's
 * server. Another checkout running the suite at the same time sets another
 * port through `E2E_ASTRO_PORT`.
 */
const DEFAULT_PORT = 8789;
const PORT_VARIABLE = "E2E_ASTRO_PORT";

export function sitePort(env: Record<string, string | undefined>): number {
  const value = env[PORT_VARIABLE];
  if (value === undefined || value === "") return DEFAULT_PORT;
  const parsed = Number(value);
  // The inspector listens 1000 ports higher: keep it in range too.
  if (!/^\d+$/.test(value) || parsed < 1 || parsed > 64535) {
    throw new Error(`${PORT_VARIABLE}: expected a TCP port number up to 64535, got "${value}"`);
  }
  return parsed;
}

/**
 * The inspector port of the server's wrangler process, derived from its HTTP
 * port: never the default 9229 of `api:dev`, and distinct for each suite
 * that runs on its own port.
 */
function inspectorPort(port: number) {
  return port + 1000;
}

export interface SiteServer {
  command: string;
  cwd: string;
  /** The readiness URL, on the address the scenarios use. */
  url: string;
}

const prepareFixture = `node --import tsx ${shellQuote(fileURLToPath(new URL("prepare-fixture.ts", import.meta.url)))}`;

/**
 * The server of the site: it loads the fixture D1, builds the website, then
 * runs the website's Worker first, the one exposed on the port. The API
 * Worker runs in the same process as a secondary Worker that only the `API`
 * service binding reaches, so the binding can never resolve to another
 * checkout's API through the machine-wide dev registry. The fixture setup
 * project checks the data the site serves before any scenario runs.
 */
export function webServer(port: number): SiteServer {
  const wranglerDev = [
    `${shellQuote(WRANGLER_BIN)} dev`,
    `-c ${shellQuote(resolve(WEB_DIR, "dist/server/wrangler.json"))}`,
    `-c ${shellQuote(resolve(API_DIR, "wrangler.jsonc"))}`,
    `--ip 127.0.0.1 --port ${port} --inspector-port ${inspectorPort(port)}`,
    `--persist-to ${shellQuote(E2E_D1_STATE_DIR)}`,
  ].join(" ");
  return {
    command: [prepareFixture, `bun run --cwd ${shellQuote(WEB_DIR)} build`, wranglerDev].join(
      " && ",
    ),
    cwd: API_DIR,
    url: `${targetBaseUrl(port)}/api/v1/health`,
  };
}

export function targetBaseUrl(port: number) {
  return `http://127.0.0.1:${port}`;
}
