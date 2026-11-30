// The sites the browser suite runs against, and the servers that serve them
// on the fixture D1. `legacy` is the frontend of apps/api; `astro` is the
// website of apps/web, built, with its `API` binding.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_DIR, E2E_D1_STATE_DIR, WEB_DIR, WRANGLER_BIN } from "./paths.js";
import { shellQuote } from "./shell.js";

export const E2E_TARGET_NAMES = ["legacy", "astro"] as const;
export type E2eTarget = (typeof E2E_TARGET_NAMES)[number];

/**
 * The targets named by `E2E_TARGETS` (comma-separated), in the canonical
 * order; all of them when it is unset or blank. Playwright starts every
 * webServer whatever `--project` says, so this variable, not `--project`,
 * decides which servers start.
 */
export function selectedTargets(value: string | undefined): E2eTarget[] {
  const names = (value ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) return [...E2E_TARGET_NAMES];
  const unknown = names.filter((name) => !(E2E_TARGET_NAMES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `E2E_TARGETS: unknown target(s) ${unknown.join(", ")}; expected ${E2E_TARGET_NAMES.join(", ")}`,
    );
  }
  return E2E_TARGET_NAMES.filter((target) => names.includes(target));
}

/**
 * The running site named by `E2E_BASE_URL`, none when it is unset or blank.
 * A site is one target: every selected project would run against it, so
 * the `legacy` project's `@legacy-pending-astro` scenarios would fail on an
 * Astro site and the landing scenarios run twice on a legacy one. Refuse
 * anything but exactly one target.
 */
export function externalBaseUrl(
  value: string | undefined,
  targets: readonly E2eTarget[],
): string | undefined {
  const url = value?.trim();
  if (!url) return undefined;
  if (targets.length !== 1) {
    throw new Error(
      `E2E_BASE_URL serves one target, not ${targets.join(", ")}: set E2E_TARGETS to the ` +
        `site's target, ${E2E_TARGET_NAMES.map((target) => `E2E_TARGETS=${target}`).join(" or ")}`,
    );
  }
  return url;
}

/**
 * Not 8787, so a developer's `api:dev` is never mistaken for the suite's
 * server. Another checkout running the suite at the same time sets other
 * ports through `E2E_LEGACY_PORT` and `E2E_ASTRO_PORT`.
 */
const DEFAULT_PORTS: Record<E2eTarget, number> = { legacy: 8788, astro: 8789 };
const PORT_VARIABLES: Record<E2eTarget, string> = {
  legacy: "E2E_LEGACY_PORT",
  astro: "E2E_ASTRO_PORT",
};

export function targetPorts(env: Record<string, string | undefined>): Record<E2eTarget, number> {
  const port = (target: E2eTarget) => {
    const name = PORT_VARIABLES[target];
    const value = env[name];
    if (value === undefined || value === "") return DEFAULT_PORTS[target];
    const parsed = Number(value);
    // The inspector listens 1000 ports higher: keep it in range too.
    if (!/^\d+$/.test(value) || parsed < 1 || parsed > 64535) {
      throw new Error(`${name}: expected a TCP port number up to 64535, got "${value}"`);
    }
    return parsed;
  };
  const ports = { legacy: port("legacy"), astro: port("astro") };
  if (ports.legacy === ports.astro) {
    throw new Error(`E2E_LEGACY_PORT and E2E_ASTRO_PORT name the same port ${ports.legacy}`);
  }
  return ports;
}

/**
 * The inspector port of a server's wrangler process, derived from its HTTP
 * port: never the default 9229 of `api:dev`, and distinct for each suite
 * that runs on its own ports.
 */
function inspectorPort(port: number) {
  return port + 1000;
}

export interface TargetServer {
  target: E2eTarget;
  command: string;
  cwd: string;
  /** The readiness URL, on the address the scenarios use. */
  url: string;
}

const prepareFixture = `node --import tsx ${shellQuote(fileURLToPath(new URL("prepare-legacy.ts", import.meta.url)))}`;

function wranglerDev(configs: string[], port: number) {
  return [
    `${shellQuote(WRANGLER_BIN)} dev`,
    ...configs.map((config) => `-c ${shellQuote(config)}`),
    `--ip 127.0.0.1 --port ${port} --inspector-port ${inspectorPort(port)}`,
    `--persist-to ${shellQuote(E2E_D1_STATE_DIR)}`,
  ].join(" ");
}

function serveCommand(target: E2eTarget, port: number) {
  if (target === "legacy") return wranglerDev([], port);
  // The website's Worker first: it is the one exposed on the port. The API
  // Worker runs in the same process as a secondary Worker that only the
  // `API` service binding reaches, so the binding can never resolve to
  // another checkout's API through the machine-wide dev registry.
  return [
    `bun run --cwd ${shellQuote(WEB_DIR)} build`,
    wranglerDev(
      [resolve(WEB_DIR, "dist/server/wrangler.json"), resolve(API_DIR, "wrangler.jsonc")],
      port,
    ),
  ].join(" && ");
}

/**
 * The servers of `targets`. Every server reads the same fixture D1, loaded
 * once, by the first server's command: Playwright 1.65 sets the webServers
 * up one after another, each awaited until its URL answers, before any
 * global setup (`createGlobalSetupTasks` and `WebServerPlugin.setup` in
 * playwright/lib/runner). The fixture setup projects check the data each
 * target serves before any scenario runs.
 */
export function webServers(
  targets: readonly E2eTarget[],
  ports: Record<E2eTarget, number>,
): TargetServer[] {
  return targets.map((target, index) => {
    const serve = serveCommand(target, ports[target]);
    return {
      target,
      command: index === 0 ? `${prepareFixture} && ${serve}` : serve,
      cwd: API_DIR,
      url: `${targetBaseUrl(ports[target])}/api/v1/health`,
    };
  });
}

export function targetBaseUrl(port: number) {
  return `http://127.0.0.1:${port}`;
}
