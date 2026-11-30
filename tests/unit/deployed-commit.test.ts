import { describe, expect, it } from "vitest";

import {
  activeVersionId,
  commitFromVersion,
  readDeployedCommit,
  statusFailure,
} from "../../scripts/ci/deployed-commit.js";

const WORKER = "open-idro-directory-web";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const VERSION_A = "11111111-1111-4111-8111-111111111111";
const VERSION_B = "22222222-2222-4222-8222-222222222222";

// `wrangler deployments status --json` prints the latest deployment as the
// API returns it (wrangler-dist/cli.js:209202-209205, the first item of
// GET .../deployments, cli.js:62227-62232): its versions are
// `{ version_id, percentage }` pairs (cli.js:62236).
function deployment(versions: { version_id: string; percentage: number }[]): string {
  return JSON.stringify({
    id: "33333333-3333-4333-8333-333333333333",
    source: "wrangler",
    strategy: "percentage",
    author_email: "ci@example.com",
    created_on: "2026-11-30T10:00:00.000000Z",
    annotations: { "workers/triggered_by": "deployment" },
    versions,
  });
}

// `wrangler versions view <id> --json` prints the version as the API returns
// it (cli.js:209853-209855); `wrangler deploy --tag` stores the tag in its
// `workers/tag` annotation (cli.js:70523-70526), read back at cli.js:209863.
function version(annotations: Record<string, string> | undefined): string {
  return JSON.stringify({
    id: VERSION_A,
    number: 7,
    metadata: { author_email: "ci@example.com", created_on: "2026-11-30T10:00:00.000000Z" },
    ...(annotations === undefined ? {} : { annotations }),
    resources: { script: {}, bindings: [] },
  });
}

// A failed API call is thrown as an APIError whose notes render each API
// error as `<message> [code: <code>]` (throwFetchError, cli.js:18966-18983,
// renderError, cli.js:18927-18931), and printed on stderr by the logger
// (handleError, cli.js:216653-216655; console[level], cli.js:25511-25516).
function apiFailure(path: string, message: string, code: number): string {
  return [
    "",
    `✘ [ERROR] A request to the Cloudflare API (/accounts/0123/workers/scripts/${path}) failed.`,
    "",
    `  ${message} [code: ${code}]`,
    "",
    "  If you think this is a bug, please open an issue at: https://github.com/cloudflare/workers-sdk/issues/new/choose",
    "",
  ].join("\n");
}

describe("activeVersionId", () => {
  it("reads the version serving all the traffic", () => {
    expect(activeVersionId(deployment([{ version_id: VERSION_A, percentage: 100 }]))).toEqual({
      versionId: VERSION_A,
    });
  });

  it("cannot verify a gradual rollout, which has no single version", () => {
    const result = activeVersionId(
      deployment([
        { version_id: VERSION_A, percentage: 90 },
        { version_id: VERSION_B, percentage: 10 },
      ]),
    );

    expect(result).toEqual({ state: "unverifiable", detail: expect.stringContaining("gradual") });
  });

  it.each([
    ["no version", deployment([])],
    ["not JSON", "The Worker open-idro-directory-web has no deployments."],
    ["no versions field", JSON.stringify({ id: "x" })],
    ["a JSON array", "[]"],
  ])("treats %s as a read error", (_, output) => {
    expect(activeVersionId(output)).toMatchObject({ state: "error" });
  });
});

describe("commitFromVersion", () => {
  it("reads the commit from the version tag", () => {
    expect(commitFromVersion(version({ "workers/tag": SHA, "workers/message": "x" }))).toEqual({
      state: "tagged",
      sha: SHA,
    });
  });

  it.each([
    ["no annotations", version(undefined)],
    ["no tag", version({ "workers/message": SHA })],
    ["a tag that is not a commit", version({ "workers/tag": "v1.2.3" })],
    ["an abbreviated commit", version({ "workers/tag": SHA.slice(0, 7) })],
  ])("cannot verify a version with %s", (_, output) => {
    expect(commitFromVersion(output)).toMatchObject({ state: "unverifiable" });
  });

  it.each([
    ["not JSON", "oops"],
    ["a JSON array", "[]"],
  ])("treats %s as a read error", (_, output) => {
    expect(commitFromVersion(output)).toMatchObject({ state: "error" });
  });
});

describe("statusFailure", () => {
  // Wrangler itself reads codes 10007 and 10090 as "Worker not found"
  // (isWorkerNotFoundError, cli.js:59971-59972).
  it.each([10007, 10090])(
    "reads API code %s on the Worker's deployments as no deployment",
    (code) => {
      const stderr = apiFailure(
        `${WORKER}/deployments`,
        "This Worker does not exist on your account.",
        code,
      );

      expect(statusFailure(WORKER, stderr)).toEqual({ state: "none", detail: expect.any(String) });
    },
  );

  it("reads a Worker without deployments as no deployment", () => {
    // versionsDeploymentsStatusHandler, cli.js:209202-209203.
    const stderr = `\n✘ [ERROR] The Worker ${WORKER} has no deployments.\n\n`;

    expect(statusFailure(WORKER, stderr)).toMatchObject({ state: "none" });
  });

  it("finds the code when the message is wrapped over several lines", () => {
    const stderr = apiFailure(`${WORKER}/deployments`, "This Worker does not\n  exist.", 10007);

    expect(statusFailure(WORKER, stderr)).toMatchObject({ state: "none" });
  });

  it.each([
    ["an authentication error", apiFailure(`${WORKER}/deployments`, "Authentication error", 10000)],
    ["a server error", apiFailure(`${WORKER}/deployments`, "Internal server error", 10013)],
    ["not found on another Worker", apiFailure("other-worker/deployments", "Not found", 10007)],
    ["not found on another resource", apiFailure(`${WORKER}/versions/x`, "Not found", 10007)],
    ["another Worker without deployments", "✘ [ERROR] The Worker other has no deployments."],
    ["a timeout", "✘ [ERROR] The request to Cloudflare's API timed out."],
    ["no output", ""],
  ])("treats %s as a read error, with its last line", (_, stderr) => {
    const result = statusFailure(WORKER, stderr);

    expect(result).toMatchObject({ state: "error" });
    expect(result.detail).toContain("wrangler deployments status failed");
  });
});

describe("readDeployedCommit", () => {
  /** A Wrangler runner answering each command from `answers`, in order. */
  function runner(...answers: (string | Error)[]) {
    const calls: string[][] = [];
    const run = (args: readonly string[]): string => {
      calls.push([...args]);
      const answer = answers.shift();
      if (answer === undefined) throw new Error("unexpected call");
      if (answer instanceof Error) throw answer;
      return answer;
    };
    return { run, calls };
  }

  /** What `execFileSync` throws when the command exits non-zero. */
  function exited(stderr: string): Error {
    return Object.assign(new Error("Command failed"), { status: 1, stdout: "", stderr });
  }

  it("reads the commit of the version serving all the traffic", () => {
    const { run, calls } = runner(
      deployment([{ version_id: VERSION_A, percentage: 100 }]),
      version({ "workers/tag": SHA }),
    );

    expect(readDeployedCommit(WORKER, run)).toEqual({ state: "tagged", sha: SHA });
    expect(calls).toEqual([
      ["deployments", "status", "--name", WORKER],
      ["versions", "view", VERSION_A, "--name", WORKER],
    ]);
  });

  it("confirms that no deployment exists", () => {
    const { run, calls } = runner(
      exited(apiFailure(`${WORKER}/deployments`, "This Worker does not exist.", 10007)),
    );

    expect(readDeployedCommit(WORKER, run)).toMatchObject({ state: "none" });
    expect(calls).toHaveLength(1);
  });

  it("fails on any other status error", () => {
    const { run } = runner(exited(apiFailure(`${WORKER}/deployments`, "Bad gateway", 10013)));

    expect(readDeployedCommit(WORKER, run)).toEqual({
      state: "error",
      detail: "wrangler deployments status failed: Bad gateway [code: 10013]",
    });
  });

  it("fails when Wrangler cannot be started", () => {
    const { run } = runner(Object.assign(new Error("spawn bunx ENOENT"), { code: "ENOENT" }));

    expect(readDeployedCommit(WORKER, run)).toMatchObject({ state: "error" });
  });

  it("fails when the version cannot be read, even with a not-found code", () => {
    const { run } = runner(
      deployment([{ version_id: VERSION_A, percentage: 100 }]),
      exited(apiFailure(`${WORKER}/versions/${VERSION_A}`, "Not found", 10007)),
    );

    expect(readDeployedCommit(WORKER, run)).toMatchObject({
      state: "error",
      detail: expect.stringContaining("wrangler versions view failed"),
    });
  });

  it("cannot verify an untagged active version", () => {
    const { run } = runner(deployment([{ version_id: VERSION_A, percentage: 100 }]), version({}));

    expect(readDeployedCommit(WORKER, run)).toMatchObject({ state: "unverifiable" });
  });
});
