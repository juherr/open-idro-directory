// Reads the commit a Worker currently serves from Cloudflare (#143): the deploy
// workflows tag each Worker version with its commit (`wrangler deploy --tag`),
// so the active deployment names what is actually live, whichever run, manual
// deploy or dashboard rollback put it there.
//
// Two Wrangler calls, both read-only and covered by the deploy token
// ("Workers Scripts Write" may read deployments and versions):
//   wrangler deployments status --json  -> the latest deployment and its versions
//   wrangler versions view <id> --json  -> that version's `workers/tag` annotation

import { execFileSync } from "node:child_process";

export type Lookup<T> = T | { readonly unknown: string };

const COMMIT = /^[0-9a-f]{40}$/;

function parseObject(output: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(output);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The version serving all the traffic of the deployment printed by
 * `wrangler deployments status --json`. A gradual rollout (several versions
 * sharing the traffic) has none.
 */
export function activeVersionId(output: string): Lookup<{ readonly versionId: string }> {
  const versions = parseObject(output)?.versions;
  if (!Array.isArray(versions)) return { unknown: "no deployment found" };
  const full = versions.find(
    (entry: { version_id?: unknown; percentage?: unknown }) =>
      entry?.percentage === 100 && typeof entry.version_id === "string",
  );
  if (full !== undefined) return { versionId: full.version_id };
  return versions.length > 1
    ? { unknown: "a gradual rollout splits the traffic between several versions" }
    : { unknown: "the deployment serves no version" };
}

/** The commit in the `workers/tag` of the version printed by `wrangler versions view --json`. */
export function commitFromVersion(output: string): Lookup<{ readonly sha: string }> {
  const annotations = parseObject(output)?.annotations;
  const tag =
    typeof annotations === "object" && annotations !== null
      ? (annotations as Record<string, unknown>)["workers/tag"]
      : undefined;
  return typeof tag === "string" && COMMIT.test(tag)
    ? { sha: tag }
    : { unknown: "the active version is not tagged with a commit" };
}

function wrangler(args: readonly string[], cwd: string): string {
  return execFileSync("bunx", ["wrangler", ...args, "--json"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Why a Wrangler call failed: the last line it wrote to stderr, when any. */
function failure(command: string, error: unknown): { readonly unknown: string } {
  const stderr = (error as { stderr?: unknown }).stderr;
  const detail =
    typeof stderr === "string"
      ? stderr
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "")
          .at(-1)
      : undefined;
  return { unknown: `${command} failed${detail === undefined ? "" : `: ${detail}`}` };
}

/** The commit `worker` serves, read with the Wrangler configuration in `cwd`. */
export function readDeployedCommit(worker: string, cwd: string): Lookup<{ readonly sha: string }> {
  let version: Lookup<{ readonly versionId: string }>;
  try {
    version = activeVersionId(wrangler(["deployments", "status", "--name", worker], cwd));
  } catch (error) {
    return failure("wrangler deployments status", error);
  }
  if ("unknown" in version) return version;
  try {
    return commitFromVersion(
      wrangler(["versions", "view", version.versionId, "--name", worker], cwd),
    );
  } catch (error) {
    return failure("wrangler versions view", error);
  }
}
