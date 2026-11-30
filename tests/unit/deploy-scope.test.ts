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
      [[]],
    ])("skips when every change is web, browser-test or documentation only: %j", (files) => {
      expect(deployScope("api", files, webPaths)).toEqual({
        deploy: false,
        reason: "every change is web, browser-test or documentation only",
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
    deployed: string | undefined,
    { force = false, allowOlder = false } = {},
  ) {
    const git = history();
    const decision = deployDecision({
      target: "web",
      head,
      deployed,
      force,
      allowOlder,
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

    it("deploys with a notice when the deployed commit is unknown", () => {
      expect(decide(D, undefined).decision).toEqual({
        deploy: true,
        reason: "no previous successful deployment",
        notice: "No known deployed commit: deploying.",
      });
    });

    it("deploys with a notice when the deployed commit is not in the clone", () => {
      const E = "e".repeat(40);

      expect(decide(D, E).decision).toEqual({
        deploy: true,
        reason: `${E} is not in this clone`,
        notice: `The deployed commit ${E} is not in this clone: deploying.`,
      });
    });

    it("deploys with a notice when the deployed commit is off main's history", () => {
      expect(decide(D, X).decision).toEqual({
        deploy: true,
        reason: `${X} and ${D} have diverged`,
        notice: `The deployed commit ${X} is not an ancestor of ${D}: deploying.`,
      });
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
