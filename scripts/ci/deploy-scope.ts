// Decides whether a deploy workflow run has anything to deploy, from the files
// changed since the commit the Worker currently serves (#143).
//
//   bun scripts/ci/deploy-scope.ts --target web|api --head <sha> [--force] [--allow-older]
//
// The deployed commit is the tag of the Worker version Cloudflare serves
// (scripts/ci/deployed-commit.ts), so a run that skipped, a manual deploy or a
// dashboard rollback is accounted for. A commit older than the deployed one
// (an ancestor of it: a CI run that finished late) is skipped unless
// `--allow-older` asks for a rollback. `--force` (a manual dispatch) otherwise
// always deploys. Writes `deploy=true|false` to `$GITHUB_OUTPUT` when set, and
// prints the reason.
//
// The website uses an allow-list: it deploys only when a file it is built from
// changed, so a data-only registry update never redeploys it. The API uses a
// deny-list: it skips only when every change is web, browser-test or
// documentation only, and otherwise errs on the side of deploying.

import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { readDeployedCommit } from "./deployed-commit.js";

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
  /** Shown as a workflow notice: a skipped stale run or an unverified deploy. */
  readonly notice?: string;
}

/** Where the commit to deploy (head) stands against the deployed one. */
export type CommitRelation = "same" | "newer" | "older" | "diverged" | "unknown";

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

export interface DeployInputs {
  readonly target: DeployTarget;
  /** The commit this run would deploy. */
  readonly head: string;
  /** The commit the Worker serves, `undefined` when unknown. */
  readonly deployed: string | undefined;
  /** A manual dispatch: deploy whatever changed. */
  readonly force: boolean;
  /** A manual rollback: deploy `head` even when it is older than the deployed commit. */
  readonly allowOlder: boolean;
  readonly webPaths: readonly string[];
  /** The files changed between two commits, `undefined` when one is missing. */
  readonly changedFilesSince: (base: string, head: string) => string[] | undefined;
  readonly relation: (deployed: string, head: string) => CommitRelation;
}

/**
 * Whether this run deploys. CI runs can finish out of order, so a run never
 * ships a commit older than the deployed one unless `allowOlder` asks for a
 * rollback; otherwise the changes since the deployed commit decide.
 */
export function deployDecision(inputs: DeployInputs): DeployDecision {
  const { deployed, head } = inputs;
  const byScope = (changed: readonly string[] | undefined): DeployDecision =>
    inputs.force
      ? { deploy: true, reason: "manual dispatch" }
      : deployScope(inputs.target, changed, inputs.webPaths);
  if (deployed === undefined) {
    return { ...byScope(undefined), notice: "No known deployed commit: deploying." };
  }
  switch (inputs.relation(deployed, head)) {
    case "older":
      return inputs.allowOlder
        ? { deploy: true, reason: `rollback from ${deployed} to ${head} (allow_older)` }
        : {
            deploy: false,
            reason: `${head} is an ancestor of the deployed ${deployed}`,
            notice: `Skipped: ${head} is older than the deployed ${deployed}. Dispatch the workflow with allow_older to roll back.`,
          };
    case "unknown":
      return {
        deploy: true,
        reason: `${deployed} is not in this clone`,
        notice: `The deployed commit ${deployed} is not in this clone: deploying.`,
      };
    case "diverged":
      return {
        deploy: true,
        reason: `${deployed} and ${head} have diverged`,
        notice: `The deployed commit ${deployed} is not an ancestor of ${head}: deploying.`,
      };
    case "same":
    case "newer":
      return byScope(inputs.changedFilesSince(deployed, head));
  }
}

function isAncestor(ancestor: string, descendant: string, cwd: string): boolean | undefined {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
      cwd,
      stdio: "ignore",
    });
    return true;
  } catch (error) {
    // Exit status 1 means "not an ancestor"; anything else, a missing commit.
    return (error as { status?: unknown }).status === 1 ? false : undefined;
  }
}

/** Where `head` stands against `deployed` in the git history of `cwd`. */
export function commitRelation(
  deployed: string,
  head: string,
  cwd = process.cwd(),
): CommitRelation {
  if (deployed === head) return "same";
  const deployedIsOlder = isAncestor(deployed, head, cwd);
  if (deployedIsOlder === undefined) return "unknown";
  if (deployedIsOlder) return "newer";
  const headIsOlder = isAncestor(head, deployed, cwd);
  if (headIsOlder === undefined) return "unknown";
  return headIsOlder ? "older" : "diverged";
}

/** The Worker of each target and the directory holding its Wrangler configuration. */
const WORKERS: Record<DeployTarget, { readonly name: string; readonly dir: string }> = {
  web: { name: "open-idro-directory-web", dir: "apps/web" },
  api: { name: "open-idro-directory-api", dir: "apps/api" },
};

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
  if ((target !== "web" && target !== "api") || head === undefined || head === "") {
    console.error(
      "usage: bun scripts/ci/deploy-scope.ts --target web|api --head <sha> [--force] [--allow-older]",
    );
    return 2;
  }
  const worker = WORKERS[target];
  const lookup = readDeployedCommit(worker.name, resolve(process.cwd(), worker.dir));
  const deployed = "sha" in lookup ? lookup.sha : undefined;
  console.log(
    "unknown" in lookup
      ? `The commit ${worker.name} serves is unknown: ${lookup.unknown}.`
      : `${worker.name} serves ${lookup.sha}.`,
  );
  const decision = deployDecision({
    target,
    head,
    deployed,
    force: argv.includes("--force"),
    allowOlder: argv.includes("--allow-older"),
    relation: (from, to) => commitRelation(from, to),
    webPaths: webSourcePaths(readPackageManifests(process.cwd())),
    changedFilesSince: (base, to) => {
      const changed = changedFilesSince(base, to);
      console.log(
        changed === undefined ? `${base} is not in this clone.` : `Changes since ${base}:`,
      );
      for (const file of changed ?? []) console.log(`  ${file}`);
      return changed;
    },
  });
  if (decision.notice !== undefined) console.log(`::notice::${decision.notice}`);
  console.log(`${decision.deploy ? "Deploy" : "Skip"} ${target}: ${decision.reason}`);
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `deploy=${decision.deploy}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
