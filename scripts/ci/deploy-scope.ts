// Decides whether a deploy workflow run has anything to deploy, from the files
// changed since the commit of the last successful run of that workflow (#143).
//
//   bun scripts/ci/deploy-scope.ts --target web|api --head <sha> [--runs-json <file>] [--force]
//
// `--runs-json`: the output of `gh run list --status success --json displayTitle`
// for the workflow; each run's title names the commit it deployed. `--force`
// (a manual dispatch) always deploys. Writes `deploy=true|false` to
// `$GITHUB_OUTPUT` when set, and prints the reason.
//
// The website uses an allow-list: it deploys only when a file it is built from
// changed, so a data-only registry update never redeploys it. The API uses a
// deny-list: it skips only when every change is web, browser-test or
// documentation only, and otherwise errs on the side of deploying.

import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type DeployTarget = "web" | "api";

export interface PackageManifest {
  /** The package directory, relative to the repository root. */
  readonly dir: string;
  readonly name: string;
  readonly dependencies: Readonly<Record<string, string>>;
}

export interface DeployDecision {
  readonly deploy: boolean;
  readonly reason: string;
}

const WEB_APP_DIR = "apps/web";

/** Files outside the website's packages that its deploy job builds or runs from. */
const WEB_DEPLOY_INPUTS = [
  "package.json",
  "bun.lock",
  ".github/workflows/deploy-web.yml",
  "scripts/ci/",
];

/** Changes that never reach the API Worker: the website, browser tests and documentation. */
const API_IGNORED_PREFIXES = [
  "apps/web/",
  "tests/e2e/",
  "docs/",
  ".github/workflows/deploy-web.yml",
];

/** The manifests of the workspace packages (`apps/*`, `packages/*`). */
export function readPackageManifests(root: string): PackageManifest[] {
  return ["apps", "packages"].flatMap((parent) =>
    readdirSync(resolve(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => {
        const dir = `${parent}/${entry.name}`;
        let manifest: { name?: string; dependencies?: Record<string, string> };
        try {
          manifest = JSON.parse(readFileSync(resolve(root, dir, "package.json"), "utf8"));
        } catch {
          return [];
        }
        if (manifest.name === undefined) return [];
        return [{ dir, name: manifest.name, dependencies: manifest.dependencies ?? {} }];
      }),
  );
}

/**
 * The path prefixes (directories end with `/`) whose change requires a website
 * deploy: apps/web, the workspace packages it depends on, transitively, and the
 * deploy job's own inputs.
 */
export function webSourcePaths(manifests: readonly PackageManifest[]): string[] {
  const byName = new Map(manifests.map((manifest) => [manifest.name, manifest]));
  const web = manifests.find((manifest) => manifest.dir === WEB_APP_DIR);
  if (web === undefined) throw new Error(`no package in ${WEB_APP_DIR}`);
  const dirs: string[] = [];
  const pending = [web];
  while (pending.length > 0) {
    const manifest = pending.shift()!;
    if (dirs.includes(manifest.dir)) continue;
    dirs.push(manifest.dir);
    for (const [name, version] of Object.entries(manifest.dependencies)) {
      const dependency = byName.get(name);
      if (version.startsWith("workspace:") && dependency !== undefined) pending.push(dependency);
    }
  }
  return [...dirs.map((dir) => `${dir}/`), ...WEB_DEPLOY_INPUTS];
}

function matches(file: string, prefix: string): boolean {
  return prefix.endsWith("/") ? file.startsWith(prefix) : file === prefix;
}

/** A Markdown file at the repository root (README, AGENTS, CHANGELOG...). */
function isRootDocument(file: string): boolean {
  return !file.includes("/") && file.endsWith(".md");
}

/**
 * Whether `target` must deploy, given the files changed since its last
 * successful deployment (`undefined` when none is known).
 */
export function deployScope(
  target: DeployTarget,
  changedFiles: readonly string[] | undefined,
  webPaths: readonly string[],
): DeployDecision {
  if (changedFiles === undefined) {
    return { deploy: true, reason: "no previous successful deployment" };
  }
  if (target === "web") {
    const trigger = changedFiles.find((file) => webPaths.some((path) => matches(file, path)));
    return trigger === undefined
      ? { deploy: false, reason: "no change affects the website" }
      : { deploy: true, reason: `${trigger} affects the website` };
  }
  const trigger = changedFiles.find(
    (file) =>
      !isRootDocument(file) && !API_IGNORED_PREFIXES.some((prefix) => matches(file, prefix)),
  );
  return trigger === undefined
    ? { deploy: false, reason: "every change is web, browser-test or documentation only" }
    : { deploy: true, reason: `${trigger} may affect the API` };
}

/** The commit named in the title of the most recent run that names one. */
export function deployedShaFromRuns(
  runs: readonly { readonly displayTitle: string }[],
): string | undefined {
  for (const run of runs) {
    const sha = /\b[0-9a-f]{40}\b/.exec(run.displayTitle)?.[0];
    if (sha !== undefined) return sha;
  }
  return undefined;
}

function changedFilesSince(base: string, head: string): string[] | undefined {
  try {
    return execFileSync("git", ["diff", "--name-only", base, head], { encoding: "utf8" })
      .split("\n")
      .filter((line) => line !== "");
  } catch {
    // The base commit is gone (a rewritten history) or was never fetched.
    return undefined;
  }
}

function argValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  return index === -1 ? undefined : argv[index + 1];
}

function main(argv: readonly string[]): number {
  const target = argValue(argv, "--target");
  const head = argValue(argv, "--head");
  const runsFile = argValue(argv, "--runs-json");
  if ((target !== "web" && target !== "api") || head === undefined || head === "") {
    console.error(
      "usage: bun scripts/ci/deploy-scope.ts --target web|api --head <sha> [--runs-json <file>] [--force]",
    );
    return 2;
  }
  let decision: DeployDecision;
  if (argv.includes("--force")) {
    decision = { deploy: true, reason: "manual dispatch" };
  } else {
    const runs = runsFile === undefined ? [] : JSON.parse(readFileSync(runsFile, "utf8"));
    const base = deployedShaFromRuns(runs);
    const changed = base === undefined ? undefined : changedFilesSince(base, head);
    console.log(base === undefined ? "No previous deployment found." : `Changes since ${base}:`);
    for (const file of changed ?? []) console.log(`  ${file}`);
    decision = deployScope(target, changed, webSourcePaths(readPackageManifests(process.cwd())));
  }
  console.log(`${decision.deploy ? "Deploy" : "Skip"} ${target}: ${decision.reason}`);
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `deploy=${decision.deploy}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
