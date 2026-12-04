import { describe, expect, it } from "vitest";

import {
  ACTIVE_FINGERPRINT_SQL,
  decideImport,
  parseActiveFingerprint,
  readActiveFingerprint,
} from "../../scripts/ci/import-scope.js";

const BUNDLE = "3a3f60866bf6bf04d75813d4999a52f3bb3c55fb38105c086feb7efa7a731c15";
const OTHER = "0".repeat(64);

// Verbatim `wrangler d1 execute open-idro-directory --local --command
// "<ACTIVE_FINGERPRINT_SQL>" --json` outputs (Wrangler 4.125.0): before the
// first import, after it, and for a query naming a missing column (exit 1).
const NO_ACTIVE_RELEASE = `[
  {
    "results": [],
    "success": true,
    "meta": {
      "duration": 0
    }
  }
]
`;
const ACTIVE_RELEASE = `[
  {
    "results": [
      {
        "import_fingerprint": "${BUNDLE}"
      }
    ],
    "success": true,
    "meta": {
      "duration": 1
    }
  }
]
`;
const FAILED_QUERY = `{
  "error": {
    "text": "no such column: r.import_fingerprint at offset 7: SQLITE_ERROR"
  }
}
`;

describe("parseActiveFingerprint", () => {
  it("reads the fingerprint of the active release", () => {
    expect(parseActiveFingerprint(ACTIVE_RELEASE)).toEqual({
      state: "found",
      fingerprint: BUNDLE,
    });
  });

  it("reads a release imported before the fingerprint as found without one", () => {
    expect(parseActiveFingerprint(ACTIVE_RELEASE.replace(`"${BUNDLE}"`, "null"))).toEqual({
      state: "found",
      fingerprint: null,
    });
  });

  it("reads an empty result as no active release", () => {
    expect(parseActiveFingerprint(NO_ACTIVE_RELEASE)).toEqual({ state: "none" });
  });

  it.each([
    ["not JSON", "Something went wrong"],
    ["an object", FAILED_QUERY],
    ["an empty list", "[]"],
    ["a failed statement", NO_ACTIVE_RELEASE.replace('"success": true', '"success": false')],
    ["no results", '[{ "success": true }]'],
    ["a fingerprint of another type", ACTIVE_RELEASE.replace(`"${BUNDLE}"`, "42")],
    ["a row without the column", '[{ "results": [{}], "success": true }]'],
  ])("reads %s as an error", (_, output) => {
    expect(parseActiveFingerprint(output)).toMatchObject({ state: "error" });
  });
});

describe("readActiveFingerprint", () => {
  it("queries the active release of the remote database by default", () => {
    const calls: Array<readonly string[]> = [];

    const active = readActiveFingerprint((args) => {
      calls.push(args);
      return ACTIVE_RELEASE;
    });

    expect(active).toEqual({ state: "found", fingerprint: BUNDLE });
    expect(calls).toEqual([
      ["d1", "execute", "open-idro-directory", "--remote", "--command", ACTIVE_FINGERPRINT_SQL],
    ]);
  });

  it("queries the local database when asked", () => {
    const calls: Array<readonly string[]> = [];

    readActiveFingerprint(
      (args) => {
        calls.push(args);
        return NO_ACTIVE_RELEASE;
      },
      { local: true },
    );

    expect(calls[0]).toContain("--local");
    expect(calls[0]).not.toContain("--remote");
  });

  it("reads a failed command as an error naming what it printed", () => {
    const active = readActiveFingerprint(() => {
      throw Object.assign(new Error("Command failed"), { stdout: FAILED_QUERY, stderr: "" });
    });

    expect(active).toEqual({
      state: "error",
      detail: expect.stringContaining("no such column: r.import_fingerprint"),
    });
  });

  it("names the JSON error even when a warning precedes it on stderr", () => {
    const active = readActiveFingerprint(() => {
      throw Object.assign(new Error("Command failed"), {
        stdout: FAILED_QUERY,
        stderr: "\n[WARNING] Processing wrangler.jsonc configuration\n",
      });
    });

    expect(active).toEqual({
      state: "error",
      detail:
        "wrangler d1 execute failed: no such column: r.import_fingerprint at offset 7: SQLITE_ERROR",
    });
  });

  it("names the first line a failure printed without JSON", () => {
    const active = readActiveFingerprint(() => {
      throw Object.assign(new Error("Command failed"), {
        stdout: "",
        stderr: "\n  Authentication error [code: 10000]\nmore detail\n",
      });
    });

    expect(active).toEqual({
      state: "error",
      detail: "wrangler d1 execute failed: Authentication error [code: 10000]",
    });
  });
});

describe("decideImport", () => {
  it("skips when the active release carries the bundle's fingerprint", () => {
    expect(
      decideImport({
        bundleFingerprint: BUNDLE,
        active: { state: "found", fingerprint: BUNDLE },
        force: false,
      }),
    ).toEqual({ import: false, reason: expect.stringContaining(BUNDLE) });
  });

  it.each([
    ["the fingerprints differ", { state: "found", fingerprint: OTHER }],
    ["the active release has no fingerprint", { state: "found", fingerprint: null }],
    ["there is no active release", { state: "none" }],
    ["the active fingerprint cannot be read", { state: "error", detail: "boom" }],
  ] as const)("imports when %s", (_, active) => {
    expect(decideImport({ bundleFingerprint: BUNDLE, active, force: false })).toMatchObject({
      import: true,
    });
  });

  it("names the read error in its reason", () => {
    expect(
      decideImport({
        bundleFingerprint: BUNDLE,
        active: { state: "error", detail: "boom" },
        force: false,
      }).reason,
    ).toContain("boom");
  });

  it("imports when forced, even over the same fingerprint", () => {
    expect(
      decideImport({
        bundleFingerprint: BUNDLE,
        active: { state: "found", fingerprint: BUNDLE },
        force: true,
      }),
    ).toEqual({ import: true, reason: expect.stringContaining("forced") });
  });
});
