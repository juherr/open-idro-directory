import { describe, expect, it } from "vitest";

import { activeVersionId, commitFromVersion } from "../../scripts/ci/deployed-commit.js";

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

describe("activeVersionId", () => {
  it("reads the version serving all the traffic", () => {
    expect(activeVersionId(deployment([{ version_id: VERSION_A, percentage: 100 }]))).toEqual({
      versionId: VERSION_A,
    });
  });

  it("finds no single version during a gradual rollout", () => {
    const result = activeVersionId(
      deployment([
        { version_id: VERSION_A, percentage: 90 },
        { version_id: VERSION_B, percentage: 10 },
      ]),
    );

    expect(result).toEqual({ unknown: expect.stringContaining("gradual") });
  });

  it.each([
    ["no version", deployment([])],
    ["not JSON", "The Worker open-idro-directory-web has no deployments."],
    ["no versions field", JSON.stringify({ id: "x" })],
    ["a JSON array", "[]"],
  ])("knows nothing from %s", (_, output) => {
    expect(activeVersionId(output)).toHaveProperty("unknown");
  });
});

describe("commitFromVersion", () => {
  it("reads the commit from the version tag", () => {
    expect(commitFromVersion(version({ "workers/tag": SHA, "workers/message": "x" }))).toEqual({
      sha: SHA,
    });
  });

  it.each([
    ["no annotations", version(undefined)],
    ["no tag", version({ "workers/message": SHA })],
    ["a tag that is not a commit", version({ "workers/tag": "v1.2.3" })],
    ["an abbreviated commit", version({ "workers/tag": SHA.slice(0, 7) })],
    ["not JSON", "oops"],
  ])("knows nothing from %s", (_, output) => {
    expect(commitFromVersion(output)).toHaveProperty("unknown");
  });
});
