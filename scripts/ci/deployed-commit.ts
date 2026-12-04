// Reads the commit a Worker currently serves from Cloudflare (#143): the deploy
// workflows tag each Worker version with its commit (`wrangler deploy --tag`),
// so the active deployment names what is actually live, whichever run, manual
// deploy or dashboard rollback put it there.
//
// Two Wrangler calls, both read-only and covered by the deploy token
// ("Workers Scripts Write" may read deployments and versions):
//   wrangler deployments status --json  -> the latest deployment and its versions
//   wrangler versions view <id> --json  -> that version's `workers/tag` annotation
//
// The result is classified so the deploy guard can fail closed: only a
// positively identified "Worker not found" or "no deployments" answer counts
// as no deployment; any other failure or unexpected output is a read error.

import { execFileSync } from "node:child_process";

/** What Cloudflare says the Worker serves. */
export type DeployedCommit =
  /** The version serving all the traffic is tagged with this commit. */
  | { readonly state: "tagged"; readonly sha: string }
  /** Cloudflare confirmed that the Worker has no deployment. */
  | { readonly state: "none"; readonly detail: string }
  /** A deployment exists, but names no single commit (no tag, a gradual rollout). */
  | { readonly state: "unverifiable"; readonly detail: string }
  /** Wrangler failed or printed something unexpected. */
  | { readonly state: "error"; readonly detail: string };

type Unverified = Extract<DeployedCommit, { state: "unverifiable" | "error" }>;

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The Cloudflare API codes Wrangler itself reads as "Worker not found"
 * (isWorkerNotFoundError, wrangler-dist/cli.js:59971-59972).
 */
const WORKER_NOT_FOUND_CODES = [10007, 10090];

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
export function activeVersionId(output: string): { readonly versionId: string } | Unverified {
  const versions = parseObject(output)?.versions;
  if (!Array.isArray(versions)) {
    return { state: "error", detail: "wrangler deployments status printed no deployment" };
  }
  const full = versions.find(
    (entry: { version_id?: unknown; percentage?: unknown }) =>
      entry?.percentage === 100 && typeof entry.version_id === "string",
  );
  if (full !== undefined) return { versionId: full.version_id };
  return versions.length > 1
    ? {
        state: "unverifiable",
        detail: "a gradual rollout splits the traffic between several versions",
      }
    : { state: "error", detail: "the deployment serves no version" };
}

/** The commit in the `workers/tag` of the version printed by `wrangler versions view --json`. */
export function commitFromVersion(
  output: string,
): Extract<DeployedCommit, { state: "tagged" }> | Unverified {
  const version = parseObject(output);
  if (version === undefined) {
    return { state: "error", detail: "wrangler versions view printed no version" };
  }
  const annotations = version.annotations;
  const tag =
    typeof annotations === "object" && annotations !== null
      ? (annotations as Record<string, unknown>)["workers/tag"]
      : undefined;
  return typeof tag === "string" && COMMIT.test(tag)
    ? { state: "tagged", sha: tag }
    : { state: "unverifiable", detail: "the active version is not tagged with a commit" };
}

/** The line of `output` that best explains a failure: the API error, else the last line. */
function failureLine(output: string): string | undefined {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.find((line) => /\[code: \d+\]/.test(line)) ?? lines.at(-1);
}

/**
 * Classifies the output of a failed `wrangler deployments status` for
 * `worker`. A failed API call prints `A request to the Cloudflare API
 * (<path>) failed.` with each API error as `<message> [code: <code>]`
 * (throwFetchError, cli.js:18966-18983; renderError, cli.js:18927-18931), on
 * stderr (handleError, cli.js:216653-216655). A Worker with an empty
 * deployment list fails with `The Worker <name> has no deployments.`
 * (cli.js:209202-209203). Only these two, about this Worker's deployments,
 * mean no deployment.
 */
export function statusFailure(
  worker: string,
  output: string,
): Extract<DeployedCommit, { state: "none" | "error" }> {
  // Collapse line wrapping: a path or a code never contains a space.
  const text = output.replace(/\s+/g, " ");
  const deployments = `/workers/scripts/${worker}/deployments)`;
  const notFound = WORKER_NOT_FOUND_CODES.find(
    (code) => text.includes(deployments) && text.includes(`[code: ${code}]`),
  );
  const line = failureLine(output);
  if (notFound !== undefined) {
    return { state: "none", detail: `Worker not found [code: ${notFound}]` };
  }
  if (text.includes(`The Worker ${worker} has no deployments.`)) {
    return { state: "none", detail: `the Worker ${worker} has no deployments` };
  }
  return {
    state: "error",
    detail: `wrangler deployments status failed${line === undefined ? "" : `: ${line}`}`,
  };
}

/** Runs `wrangler <args> --json` and returns its stdout; throws as `execFileSync` does. */
export type WranglerRunner = (args: readonly string[]) => string;

/** A runner using the locked Wrangler with the configuration in `cwd`. */
export function wranglerIn(cwd: string): WranglerRunner {
  return (args) =>
    execFileSync("bunx", ["wrangler", ...args, "--json"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
}

/** Everything a failed command printed: stderr, then stdout, else its message. */
export function printed(error: unknown): string {
  const { stdout, stderr, message } = error as {
    stdout?: unknown;
    stderr?: unknown;
    message?: unknown;
  };
  const parts = [stderr, stdout].filter((part): part is string => typeof part === "string");
  if (parts.some((part) => part.trim() !== "")) return parts.join("\n");
  return typeof message === "string" ? message : "";
}

/** The commit `worker` serves. */
export function readDeployedCommit(worker: string, run: WranglerRunner): DeployedCommit {
  let status: string;
  try {
    status = run(["deployments", "status", "--name", worker]);
  } catch (error) {
    return statusFailure(worker, printed(error));
  }
  const version = activeVersionId(status);
  if ("state" in version) return version;
  let view: string;
  try {
    view = run(["versions", "view", version.versionId, "--name", worker]);
  } catch (error) {
    // The deployment exists: whatever this says, it is a read error.
    const line = failureLine(printed(error));
    return {
      state: "error",
      detail: `wrangler versions view failed${line === undefined ? "" : `: ${line}`}`,
    };
  }
  return commitFromVersion(view);
}
