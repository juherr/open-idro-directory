// Browser suite of the public site, the website of apps/web. The scenarios
// target a base URL, not an app: `E2E_BASE_URL` points them at a running
// site; unset, the webServer below loads the fixture into a D1 of its own
// and serves the website, with the API behind its `API` binding, on a
// dedicated port (`E2E_ASTRO_PORT`).
import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";
import { E2E_BUILD_DIR } from "./tests/e2e/support/paths.js";
import {
  externalBaseUrl,
  sitePort,
  targetBaseUrl,
  webServer,
} from "./tests/e2e/support/targets.js";

const externalUrl = externalBaseUrl(process.env.E2E_BASE_URL);
const port = sitePort(process.env);
const baseURL = externalUrl ?? targetBaseUrl(port);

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
  projects: [
    { name: "fixture", testMatch: "fixture.setup.ts", use: { baseURL } },
    {
      name: "chromium",
      dependencies: ["fixture"],
      use: { ...devices["Desktop Chrome"], baseURL },
    },
  ],
  ...(externalUrl
    ? {}
    : {
        webServer: {
          ...webServer(port),
          // A server already on the port is not the suite's: fail rather than
          // run the scenarios against unknown data.
          reuseExistingServer: false,
          timeout: 120_000,
          env: { WRANGLER_SEND_METRICS: "false" },
          stdout: "pipe",
        },
      }),
});
