import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  type CommitRelation,
  commitRelation,
  deployDecision,
  deployScope,
  readPackageManifests,
  webSourcePaths,
} from "../../scripts/ci/deploy-scope.js";
import type { DeployedCommit } from "../../scripts/ci/deployed-commit.js";

const ROOT = resolve(import.meta.dirname, "../..");

describe("webSourcePaths", () => {
  it("lists the website, its workspace packages and what its deploy job reads", () => {
    expect(webSourcePaths(readPackageManifests(ROOT))).toEqual([
      "apps/web/",
      "packages/api-client/",
      "package.json",
      "bun.lock",
      ".github/workflows/deploy-web.yml",
      "scripts/ci/",
    ]);
  });

  it("follows workspace dependencies transitively and ignores registry ones", () => {
    const manifests = [
      { dir: "apps/web", name: "web", dependencies: { a: "workspace:*", astro: "^7" } },
      { dir: "packages/a", name: "a", dependencies: { b: "workspace:^" } },
      { dir: "packages/b", name: "b", dependencies: { a: "workspace:*" } },
      { dir: "packages/c", name: "c", dependencies: {} },
    ];

    expect(webSourcePaths(manifests).slice(0, 3)).toEqual([
      "apps/web/",
      "packages/a/",
      "packages/b/",
    ]);
  });
});

describe("deployScope", () => {
  const webPaths = ["apps/web/", "packages/api-client/", "package.json", "bun.lock"];

  it("deploys both Workers when no previous deployment is known", () => {
    expect(deployScope("web", undefined, webPaths)).toEqual({
      deploy: true,
      reason: "no previous successful deployment",
    });
    expect(deployScope("api", undefined, webPaths).deploy).toBe(true);
  });

  describe("web (allow-list)", () => {
    it.each([
      ["apps/web/src/pages/index.astro"],
      ["packages/api-client/src/index.ts"],
      ["package.json"],
      ["bun.lock"],
    ])("deploys on a change to %s", (file) => {
      expect(deployScope("web", ["README.md", file], webPaths)).toEqual({
        deploy: true,
        reason: `${file} affects the website`,
      });
    });

    it.each([
      [["data/registry.json", "data/stats.json", "data/raw/fr.json"]],
      [["apps/api/src/index.ts"]],
      [["packages/registry-model/src/index.ts", "apps/web-other/x.ts", "apps/webby"]],
      [["apps/package.json", "docs/bun.lock"]],
      [[]],
    ])("skips %j", (files) => {
      expect(deployScope("web", files, webPaths)).toEqual({
        deploy: false,
        reason: "no change affects the website",
      });
    });
  });

  describe("api (deny-list)", () => {
    it.each([
      [["apps/web/src/a.ts", "tests/e2e/a.spec.ts", "docs/operations.md", "README.md"]],
      [["AGENTS.md", ".github/workflows/deploy-web.yml"]],
      [
        [
          "tests/unit/production-frontend.test.ts",
          "tests/fixtures/fr-afirev/sample.json",
          "tests/integration/pipeline.test.ts",
        ],
      ],
      [
        [
          "apps/api/tests/parties.test.ts",
          "apps/api/tests/smoke-local.ts",
          "packages/api-client/tests/types.test.ts",
        ],
      ],
      [["packages/registry-import/src/bundle.test.ts", "packages/registry-import/src/a/b.test.ts"]],
      [[]],
    ])("skips when every change is web, test or documentation only: %j", (files) => {
      expect(deployScope("api", files, webPaths)).toEqual({
        deploy: false,
        reason: "every change is web, test or documentation only",
      });
    });

    it.each([
      [["tests/unit/x.test.ts", "apps/api/tests/x.test.ts"], "apps/api/src/index.ts"],
      [["tests/unit/x.test.ts"], "tests/operations/site-smoke.ts"],
      [["packages/registry-import/src/bundle.test.ts"], "packages/registry-import/src/bundle.ts"],
      [["tests/unit/x.test.ts"], "packages/registry-model/src/index.test.ts"],
      [["tests/unit/x.test.ts"], "packages/registry-import/tests/x.test.ts"],
    ])("deploys when tests %j come with %s", (tests, file) => {
      expect(deployScope("api", [...tests, file], webPaths)).toEqual({
        deploy: true,
        reason: `${file} may affect the API`,
      });
    });

    it.each([
      ["data/registry.json"],
      ["data/README.md"],
      ["apps/api/src/index.ts"],
      ["apps/api/README.md"],
      ["packages/api-client/src/index.ts"],
      ["config/sources/fr.yaml"],
      ["bun.lock"],
      [".github/workflows/deploy-api.yml"],
      ["tests/operations/site-smoke.ts"],
    ])("deploys when %s changed", (file) => {
      expect(deployScope("api", ["docs/x.md", file], webPaths)).toEqual({
        deploy: true,
        reason: `${file} may affect the API`,
      });
    });
  });
});

describe("deployDecision", () => {
  // main: A -> B -> C -> D. B only touched the website, C and D only data.
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const C = "c".repeat(40);
  const D = "d".repeat(40);
  const order = [A, B, C, D];
  const changes: Record<string, string[]> = {
    [B]: ["apps/web/src/pages/index.astro"],
    [C]: ["data/registry.json"],
    [D]: ["data/stats.json"],
  };
  const webPaths = ["apps/web/", "package.json", "bun.lock"];

  /** `git diff --name-only base head` over the history above, recording each base. */
  function history() {
    const bases: string[] = [];
    const changedFilesSince = (base: string, head: string): string[] | undefined => {
      bases.push(base);
      const from = order.indexOf(base);
      const to = order.indexOf(head);
      if (from === -1 || to === -1) return undefined;
      const [low, high] = from <= to ? [from, to] : [to, from];
      return order.slice(low + 1, high + 1).flatMap((sha) => changes[sha] ?? []);
    };
    return { bases, changedFilesSince };
  }

  /** X sits on a branch that left main at A; E was never fetched. */
  const X = "f".repeat(40);
  function relation(deployed: string, head: string): CommitRelation {
    if (deployed === head) return "same";
    const from = order.indexOf(deployed);
    const to = order.indexOf(head);
    if (from !== -1 && to !== -1) return from < to ? "newer" : "older";
    if ((deployed === X && to !== -1) || (head === X && from !== -1)) return "diverged";
    return "unknown";
  }

  function decide(
    head: string,
    deployed: string | DeployedCommit,
    { force = false, allowOlder = false, allowUnverified = false } = {},
  ) {
    const git = history();
    const decision = deployDecision({
      target: "web",
      head,
      deployed: typeof deployed === "string" ? { state: "tagged", sha: deployed } : deployed,
      force,
      allowOlder,
      allowUnverified,
      webPaths,
      changedFilesSince: git.changedFilesSince,
      relation,
    });
    return { decision, bases: git.bases };
  }

  it("diffs against the deployed commit, not a later run that skipped", () => {
    // The run for C skipped the website (data only), so A is still deployed:
    // the website change of B must reach production with D.
    const { decision, bases } = decide(D, A);

    expect(bases).toEqual([A]);
    expect(decision).toEqual({
      deploy: true,
      reason: "apps/web/src/pages/index.astro affects the website",
    });
  });

  it("skips a re-run of the deployed commit and deploys a manual dispatch", () => {
    expect(decide(B, B).decision).toEqual({
      deploy: false,
      reason: "no change affects the website",
    });
    expect(decide(B, B, { force: true }).decision).toEqual({
      deploy: true,
      reason: "manual dispatch",
    });
  });

  it("diffs against a rolled-back commit older than main", () => {
    // A dashboard rollback to A while C was live: a re-run of C must redeploy
    // what B added, though a run already deployed C once.
    const { decision, bases } = decide(C, A);

    expect(bases).toEqual([A]);
    expect(decision.deploy).toBe(true);
  });

  describe("stale deploy guard", () => {
    it("skips a run that finished after the deploy of a newer commit", () => {
      // CI for D finished first and D is live; the late run for B must not
      // ship B over it (and, for the API, migrate or import B's data).
      const { decision, bases } = decide(B, D);

      expect(bases).toEqual([]);
      expect(decision).toEqual({
        deploy: false,
        reason: `${B} is an ancestor of the deployed ${D}`,
        notice: `Skipped: ${B} is older than the deployed ${D}. Dispatch the workflow with allow_older to roll back.`,
      });
    });

    it("skips a manual re-run or dispatch of an older commit without allow_older", () => {
      expect(decide(B, D, { force: true }).decision.deploy).toBe(false);
    });

    it("deploys an older commit when allow_older asks for a rollback", () => {
      expect(decide(B, D, { force: true, allowOlder: true }).decision).toEqual({
        deploy: true,
        reason: `rollback from ${D} to ${B} (allow_older)`,
      });
    });

    it("deploys a newer commit by its scope", () => {
      expect(decide(D, C).decision).toEqual({
        deploy: false,
        reason: "no change affects the website",
      });
      expect(decide(D, A).decision.deploy).toBe(true);
    });

    it("deploys the same commit by its scope", () => {
      expect(decide(D, D).decision).toEqual({
        deploy: false,
        reason: "no change affects the website",
      });
    });

    it("deploys when Cloudflare confirms that no deployment exists", () => {
      expect(
        decide(D, { state: "none", detail: "Worker not found [code: 10007]" }).decision,
      ).toEqual({
        deploy: true,
        reason: "no previous successful deployment",
        notice: "No deployment exists (Worker not found [code: 10007]): first deploy.",
      });
    });

    it("fails the run without deploying when the deployed commit cannot be read", () => {
      const error = { state: "error", detail: "wrangler deployments status failed: 502" } as const;

      for (const options of [{}, { force: true, allowUnverified: true, allowOlder: true }]) {
        const { decision, bases } = decide(D, error, options);

        expect(bases).toEqual([]);
        expect(decision).toEqual({
          deploy: false,
          reason: "the deployed commit cannot be read",
          error:
            "Cannot read the commit Cloudflare serves (wrangler deployments status failed: 502): not deploying. Re-run the workflow once Cloudflare answers.",
        });
      }
    });

    describe("refuses what it cannot verify unless allow_unverified is dispatched", () => {
      const E = "e".repeat(40);
      const untagged = {
        state: "unverifiable",
        detail: "the active version is not tagged with a commit",
      } as const;
      const cases = [
        [
          "an active version without a commit tag",
          untagged,
          "the active version is not tagged with a commit",
        ],
        [
          "a deployed commit missing from the clone",
          E,
          `the deployed commit ${E} is not in this clone`,
        ],
        [
          "a deployed commit off main's history",
          X,
          `the deployed commit ${X} and ${D} have diverged`,
        ],
      ] as const;

      it.each(cases)("refuses %s", (_, deployed, why) => {
        for (const options of [{}, { force: true }, { allowUnverified: true }]) {
          const { decision, bases } = decide(D, deployed, options);

          expect(bases).toEqual([]);
          expect(decision).toEqual({
            deploy: false,
            reason: `cannot verify the deployed commit: ${why}`,
            error: `Cannot verify the deployed commit: ${why}. Not deploying: dispatch the workflow with allow_unverified to deploy anyway.`,
          });
        }
      });

      it.each(cases)(
        "deploys %s on a manual dispatch with allow_unverified",
        (_, deployed, why) => {
          expect(decide(D, deployed, { force: true, allowUnverified: true }).decision).toEqual({
            deploy: true,
            reason: "manual dispatch (allow_unverified)",
            notice: `Deploying over an unverified deployed commit (allow_unverified): ${why}.`,
          });
        },
      );
    });

    it("fails when the changes since a reachable deployed commit cannot be listed", () => {
      const decision = deployDecision({
        target: "web",
        head: D,
        deployed: { state: "tagged", sha: A },
        force: false,
        allowOlder: false,
        allowUnverified: false,
        webPaths,
        changedFilesSince: () => undefined,
        relation,
      });

      expect(decision).toMatchObject({ deploy: false, error: expect.stringContaining(A) });
    });
  });
});

describe("commitRelation", () => {
  let repo: string;
  const commits: Record<string, string> = {};

  function git(...args: string[]): string {
    return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  }

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "deploy-scope-"));
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "test");
    for (const name of ["a", "b", "c"]) {
      git("commit", "-q", "--allow-empty", "-m", name);
      commits[name] = git("rev-parse", "HEAD");
    }
    git("checkout", "-q", "-b", "side", commits.a!);
    git("commit", "-q", "--allow-empty", "-m", "x");
    commits.x = git("rev-parse", "HEAD");
  });

  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it.each([
    ["a", "a", "same"],
    ["a", "c", "newer"],
    ["c", "b", "older"],
    ["x", "c", "diverged"],
    ["c", "x", "diverged"],
  ])("deployed %s, head %s: %s", (deployed, head, expected) => {
    expect(commitRelation(commits[deployed]!, commits[head]!, repo)).toBe(expected);
  });

  it("knows nothing of a commit missing from the clone", () => {
    expect(commitRelation("e".repeat(40), commits.c!, repo)).toBe("unknown");
  });
});
