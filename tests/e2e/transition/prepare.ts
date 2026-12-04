// Prepares the transition harness: the browser-suite fixture in a D1 of its
// own, and two builds of the website. Build B (the marker config) is built
// first and build A (a plain `astro build`) last, each copied out of
// apps/web/dist, so apps/web/dist and the adapter's deploy redirect are left
// on a plain build. Build B then carries build A's `_astro` files, as a deploy
// does (#168). The first webServer of the harness runs this.
import { execFileSync } from "node:child_process";
import { cp, readdir, rm, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import {
  buildImportBundle,
  writeImportBundle,
} from "../../../packages/registry-import/src/bundle.js";
import { assetFileName, planCarry } from "../../../scripts/ci/carry-web-assets.js";
import { writeE2eDataset } from "../fixtures/dataset.js";
import { API_DIR, WEB_DIR, WRANGLER_BIN } from "../support/paths.js";
import { BUILD_B_OWN_ASSETS, TRANSITION_DIR, TRANSITION_D1_STATE_DIR, buildDir } from "./paths.js";

const env = { ...process.env, WRANGLER_SEND_METRICS: "false", ASTRO_TELEMETRY_DISABLED: "1" };

function run(command: string, args: string[], cwd: string) {
  execFileSync(command, args, { cwd, stdio: "inherit", env });
}

await rm(TRANSITION_DIR, { recursive: true, force: true });

const fixtureDir = resolve(TRANSITION_DIR, "fixture");
await writeE2eDataset(resolve(fixtureDir, "data"));
const manifest = await writeImportBundle(
  await buildImportBundle({ dataDir: resolve(fixtureDir, "data") }),
  { outputDir: resolve(fixtureDir, "bundle") },
);
const d1 = ["open-idro-directory", "--local", "--persist-to", TRANSITION_D1_STATE_DIR];
run(WRANGLER_BIN, ["d1", "migrations", "apply", ...d1], API_DIR);
run(
  WRANGLER_BIN,
  ["d1", "execute", ...d1, "--yes", "--file", resolve(fixtureDir, "bundle/import.sql")],
  API_DIR,
);
console.log(`Loaded ${manifest.recordCount} fixture record(s) into ${TRANSITION_D1_STATE_DIR}.`);

const astro = resolve(WEB_DIR, "node_modules/.bin/astro");
// Astro resolves `--config` against the project root, not the working directory.
const markerConfig = relative(WEB_DIR, resolve(import.meta.dirname, "marker.astro.config.mjs"));
run(astro, ["build", "--config", markerConfig], WEB_DIR);
await cp(resolve(WEB_DIR, "dist"), buildDir("b"), { recursive: true });
run(astro, ["build"], WEB_DIR);
await cp(resolve(WEB_DIR, "dist"), buildDir("a"), { recursive: true });
console.log(`Built the website twice into ${buildDir("a")} and ${buildDir("b")}.`);

const assetsA = resolve(buildDir("a"), "client/_astro");
const assetsB = resolve(buildDir("b"), "client/_astro");
const ownB = (await readdir(assetsB)).sort();
await writeFile(BUILD_B_OWN_ASSETS, `${JSON.stringify(ownB)}\n`);
// The deploy workflow's carry step (#168), from disk: build A stands for the
// release production serves, and every file of it stands for what its pages
// load. `planCarry` decides, as in the workflow, and never overwrites.
const plan = planCarry(
  (await readdir(assetsA)).map((name) => `/_astro/${name}`),
  new Set(ownB),
);
for (const path of plan.write) {
  const name = assetFileName(path) ?? "";
  await cp(resolve(assetsA, name), resolve(assetsB, name), { force: false, errorOnExist: true });
}
console.log(`Carried ${plan.write.length} asset(s) of build A into build B.`);
