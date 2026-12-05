// The deployment-transition harness (#143), apart from the browser suite:
// `bun run web:e2e:transition`. One origin, the proxy the scenarios start on
// `E2E_TRANSITION_PORT` (8790), dispatches each request to the API Worker
// (apps/api) or to one of two builds of the website, following the production
// route table. The servers read a fixture D1 of their own.
import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_DIR, WRANGLER_BIN } from "../support/paths.js";
import { shellQuote } from "../support/shell.js";
import { TRANSITION_D1_STATE_DIR, TRANSITION_DIR, buildDir } from "./paths.js";
import { transitionPorts, type Upstream } from "./routing.js";

const ports = transitionPorts(process.env);
const prepare = `node --import tsx ${shellQuote(fileURLToPath(new URL("prepare.ts", import.meta.url)))}`;

function wranglerDev(configs: string[], port: number) {
  return [
    `${shellQuote(WRANGLER_BIN)} dev`,
    ...configs.map((config) => `-c ${shellQuote(config)}`),
    `--ip 127.0.0.1 --port ${port} --inspector-port ${port + 1000}`,
    `--persist-to ${shellQuote(TRANSITION_D1_STATE_DIR)}`,
  ].join(" ");
}

// The website's Worker first, with the API Worker in the same process so the
// `API` binding never resolves to another checkout's API.
function astroServer(build: "a" | "b") {
  return wranglerDev(
    [resolve(buildDir(build), "server/wrangler.json"), resolve(API_DIR, "wrangler.jsonc")],
    ports[`astro-${build}`],
  );
}

// The deploy workflow's carry step (#168), as it runs there: build A, already
// serving, stands for the release production serves, and the step fetches
// its pages over HTTP and downloads the scripts they load into build B before
// build B starts.
const carry = [
  "bun",
  shellQuote(fileURLToPath(new URL("../../../scripts/ci/carry-web-assets.ts", import.meta.url))),
  `--origin http://127.0.0.1:${ports["astro-a"]}`,
  `--client-dir ${shellQuote(resolve(buildDir("b"), "client"))}`,
].join(" ");

// Playwright starts the webServers one after another, so the first one's
// `prepare` has built both websites before the others start, and build A
// serves before the carry into build B runs.
const servers: { name: Upstream; command: string }[] = [
  { name: "api", command: `${prepare} && ${wranglerDev([], ports.api)}` },
  { name: "astro-a", command: astroServer("a") },
  { name: "astro-b", command: `${carry} && ${astroServer("b")}` },
];

export default defineConfig({
  testDir: ".",
  testMatch: "*.transition.ts",
  outputDir: resolve(TRANSITION_DIR, "test-results"),
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  timeout: 60_000,
  webServer: servers.map(({ name, command }) => ({
    name,
    command,
    cwd: API_DIR,
    url: `http://127.0.0.1:${ports[name]}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: { WRANGLER_SEND_METRICS: "false" },
    stdout: "pipe" as const,
  })),
});
