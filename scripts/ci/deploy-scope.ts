// Decides whether a deploy workflow run has anything to deploy, from the files
// changed since the commit the Worker currently serves (#143).
//
//   bun scripts/ci/deploy-scope.ts --target web|api --head <sha>
//     [--force] [--allow-older] [--allow-unverified]
//
// The deployed commit is the tag of the Worker version Cloudflare serves
// (scripts/ci/deployed-commit.ts), so a run that skipped, a manual deploy or a
// dashboard rollback is accounted for. A commit older than the deployed one
// (an ancestor of it: a CI run that finished late) is skipped unless
// `--allow-older` asks for a rollback. `--force` (a manual dispatch) otherwise
// always deploys.
//
// The guard fails closed. A Wrangler read error exits 1 without deploying. A
// deployed commit that cannot be compared with this one (an untagged version,
// a gradual rollout, a commit missing from the clone or off this history)
// exits 1 too, unless a manual dispatch passes `--force --allow-unverified`.
// Only a deployment Cloudflare confirms is absent deploys without comparison.
// Writes `deploy=true|false` to `$GITHUB_OUTPUT` when set, prints the reason,
// and an `::error::` naming the way out when it exits 1.
//
// The website uses an allow-list: it deploys only when a file it is built from
// changed, so a data-only registry update never redeploys it. The API uses a
// deny-list: it skips only when every change is web, test or documentation
// only, and otherwise errs on the side of deploying (#178). The ignored tests
// never reach the Worker bundle or the D1 import. `apps/api/tests/` holds
// `smoke-local.ts`, which the deploy job runs from the checkout: a change to it
// alone does not deploy and is exercised by the next deploy. `tests/operations/`
// (deploy tooling) is not ignored.

import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { type DeployedCommit, readDeployedCommit, wranglerIn } from "./deployed-commit.js";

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
  /** Shown as a workflow notice: a skipped stale run, a first or unverified deploy. */
  readonly notice?: string;
  /** Set when the run must fail without deploying: a read error or a refusal. */
  readonly error?: string;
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

/**
 * Changes that never reach the API Worker or the D1 import: the website,
 * tests and documentation.
 */
const API_IGNORED_PREFIXES = [
  "apps/web/",
  "tests/e2e/",
  "tests/unit/",
  "tests/fixtures/",
  "tests/integration/",
  "apps/api/tests/",
  "packages/api-client/tests/",
  "docs/",
  ".github/workflows/deploy-web.yml",
];

/** Source directories whose colocated `*.test.ts` files the API ignores. */
const API_IGNORED_COLOCATED_TEST_DIRS = ["packages/registry-import/src/"];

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

function isApiIgnored(file: string): boolean {
  return (
    isRootDocument(file) ||
    API_IGNORED_PREFIXES.some((prefix) => matches(file, prefix)) ||
    (file.endsWith(".test.ts") &&
      API_IGNORED_COLOCATED_TEST_DIRS.some((dir) => file.startsWith(dir)))
  );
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
  const trigger = changedFiles.find((file) => !isApiIgnored(file));
  return trigger === undefined
    ? { deploy: false, reason: "every change is web, test or documentation only" }
    : { deploy: true, reason: `${trigger} may affect the API` };
}

export interface DeployInputs {
  readonly target: DeployTarget;
  /** The commit this run would deploy. */
  readonly head: string;
  /** What Cloudflare says the Worker serves. */
  readonly deployed: DeployedCommit;
  /** A manual dispatch: deploy whatever changed. */
  readonly force: boolean;
  /** A manual rollback: deploy `head` even when it is older than the deployed commit. */
  readonly allowOlder: boolean;
  /**
   * With `force`: deploy even when the deployed commit cannot be verified (an
   * untagged version, a gradual rollout, a commit missing from the clone or
   * off `head`'s history).
   */
  readonly allowUnverified: boolean;
  readonly webPaths: readonly string[];
  /** The files changed between two commits, `undefined` when one is missing. */
  readonly changedFilesSince: (base: string, head: string) => string[] | undefined;
  readonly relation: (deployed: string, head: string) => CommitRelation;
}

/**
 * Whether this run deploys. CI runs can finish out of order, so a run never
 * ships a commit older than the deployed one unless `allowOlder` asks for a
 * rollback; otherwise the changes since the deployed commit decide.
 *
 * The guard fails closed: a deployed commit that cannot be read fails the run,
 * and one that cannot be compared with `head` refuses it unless a manual
 * dispatch sets `allowUnverified`. Only a deployment Cloudflare confirms is
 * absent deploys without a comparison.
 */
export function deployDecision(inputs: DeployInputs): DeployDecision {
  const { deployed, head } = inputs;
  const byScope = (changed: readonly string[] | undefined): DeployDecision =>
    inputs.force
      ? { deploy: true, reason: "manual dispatch" }
      : deployScope(inputs.target, changed, inputs.webPaths);
  const unverified = (why: string): DeployDecision =>
    inputs.force && inputs.allowUnverified
      ? {
          deploy: true,
          reason: "manual dispatch (allow_unverified)",
          notice: `Deploying over an unverified deployed commit (allow_unverified): ${why}.`,
        }
      : {
          deploy: false,
          reason: `cannot verify the deployed commit: ${why}`,
          error: `Cannot verify the deployed commit: ${why}. Not deploying: dispatch the workflow with allow_unverified to deploy anyway.`,
        };
  switch (deployed.state) {
    case "error":
      return {
        deploy: false,
        reason: "the deployed commit cannot be read",
        error: `Cannot read the commit Cloudflare serves (${deployed.detail}): not deploying. Re-run the workflow once Cloudflare answers.`,
      };
    case "none":
      return {
        ...byScope(undefined),
        notice: `No deployment exists (${deployed.detail}): first deploy.`,
      };
    case "unverifiable":
      return unverified(deployed.detail);
    case "tagged":
      break;
  }
  const { sha } = deployed;
  switch (inputs.relation(sha, head)) {
    case "older":
      return inputs.allowOlder
        ? { deploy: true, reason: `rollback from ${sha} to ${head} (allow_older)` }
        : {
            deploy: false,
            reason: `${head} is an ancestor of the deployed ${sha}`,
            notice: `Skipped: ${head} is older than the deployed ${sha}. Dispatch the workflow with allow_older to roll back.`,
          };
    case "unknown":
      return unverified(`the deployed commit ${sha} is not in this clone`);
    case "diverged":
      return unverified(`the deployed commit ${sha} and ${head} have diverged`);
    case "same":
    case "newer": {
      const changed = inputs.changedFilesSince(sha, head);
      if (changed === undefined) {
        return {
          deploy: false,
          reason: `the changes since ${sha} cannot be listed`,
          error: `Cannot list the changes since the deployed commit ${sha}: not deploying.`,
        };
      }
      return byScope(changed);
    }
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

/** The value following `flag` in `argv`, if any. */
export function argValue(argv: readonly string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  return index === -1 ? undefined : argv[index + 1];
}

function describeDeployed(worker: string, deployed: DeployedCommit): string {
  switch (deployed.state) {
    case "tagged":
      return `${worker} serves ${deployed.sha}.`;
    case "none":
      return `${worker} has no deployment: ${deployed.detail}.`;
    case "unverifiable":
      return `The commit ${worker} serves cannot be verified: ${deployed.detail}.`;
    case "error":
      return `The commit ${worker} serves cannot be read: ${deployed.detail}.`;
  }
}

function main(argv: readonly string[]): number {
  const target = argValue(argv, "--target");
  const head = argValue(argv, "--head");
  if ((target !== "web" && target !== "api") || head === undefined || head === "") {
    console.error(
      "usage: bun scripts/ci/deploy-scope.ts --target web|api --head <sha> [--force] [--allow-older] [--allow-unverified]",
    );
    return 2;
  }
  const worker = WORKERS[target];
  const deployed = readDeployedCommit(worker.name, wranglerIn(resolve(process.cwd(), worker.dir)));
  console.log(describeDeployed(worker.name, deployed));
  const decision = deployDecision({
    target,
    head,
    deployed,
    force: argv.includes("--force"),
    allowOlder: argv.includes("--allow-older"),
    allowUnverified: argv.includes("--allow-unverified"),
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
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `deploy=${decision.deploy}\n`);
  if (decision.error !== undefined) {
    console.log(`::error::${decision.error}`);
    return 1;
  }
  console.log(`${decision.deploy ? "Deploy" : "Skip"} ${target}: ${decision.reason}`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
