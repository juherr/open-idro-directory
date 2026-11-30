// Browser suite of the public site, on two targets: `legacy`, the frontend
// of apps/api, and `astro`, the website of apps/web. The scenarios target a
// base URL, not an app: `E2E_BASE_URL` points the project of the one target
// `E2E_TARGETS` selects at a running site (the config refuses more than
// one); unset, the webServers below load the fixture into a D1 of their own
// and serve each selected target on a dedicated port. `E2E_TARGETS`
// (`legacy,astro` by default) selects the targets, servers and projects
// alike: Playwright starts every webServer whatever `--project` says.
import { defineConfig, devices, type PlaywrightTestProject } from "@playwright/test";
import { resolve } from "node:path";
import { E2E_BUILD_DIR } from "./tests/e2e/support/paths.js";
import { ASTRO_ONLY, LEGACY_PENDING_ASTRO } from "./tests/e2e/support/tags.js";
import {
  externalBaseUrl,
  selectedTargets,
  targetBaseUrl,
  targetPorts,
  webServers,
  type E2eTarget,
} from "./tests/e2e/support/targets.js";

const targets = selectedTargets(process.env.E2E_TARGETS);
const externalUrl = externalBaseUrl(process.env.E2E_BASE_URL, targets);
const ports = targetPorts(process.env);

/** The tag of the scenarios each target leaves to the other one. */
const excludedTag: Record<E2eTarget, string> = {
  legacy: ASTRO_ONLY,
  astro: LEGACY_PENDING_ASTRO,
};

function targetProjects(target: E2eTarget): PlaywrightTestProject[] {
  const baseURL = externalUrl ?? targetBaseUrl(ports[target]);
  return [
    { name: `${target}-fixture`, testMatch: "fixture.setup.ts", use: { baseURL } },
    {
      name: target,
      dependencies: [`${target}-fixture`],
      grepInvert: new RegExp(excludedTag[target]),
      use: { ...devices["Desktop Chrome"], baseURL },
    },
  ];
}

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  outputDir: resolve(E2E_BUILD_DIR, "test-results"),
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: resolve(E2E_BUILD_DIR, "report"), open: "never" }]],
  use: {
    // The explorer falls back to the browser language: pin it so a run reads
    // the same on every machine.
    locale: "en-US",
    trace: "retain-on-failure",
  },
  projects: targets.flatMap(targetProjects),
  ...(externalUrl
    ? {}
    : {
        webServer: webServers(targets, ports).map(({ target, command, cwd, url }) => ({
          name: target,
          command,
          cwd,
          url,
          // A server already on the port is not the suite's: fail rather than
          // run the scenarios against unknown data.
          reuseExistingServer: false,
          timeout: 120_000,
          env: { WRANGLER_SEND_METRICS: "false" },
          stdout: "pipe" as const,
        })),
      }),
});
