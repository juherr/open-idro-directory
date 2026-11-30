import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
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

  function decide(head: string, deployed: string | undefined, force = false) {
    const git = history();
    const decision = deployDecision({
      target: "web",
      head,
      deployed,
      force,
      webPaths,
      changedFilesSince: git.changedFilesSince,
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

  it("diffs against the deployed commit whatever order the runs finished in", () => {
    const { bases } = decide(B, D);

    expect(bases).toEqual([D]);
  });

  it("skips a re-run of the deployed commit and deploys a manual dispatch", () => {
    expect(decide(B, B).decision).toEqual({
      deploy: false,
      reason: "no change affects the website",
    });
    expect(decide(B, B, true).decision).toEqual({ deploy: true, reason: "manual dispatch" });
  });

  it("diffs against a rolled-back commit older than main", () => {
    // A dashboard rollback to A while C was live: a re-run of C must redeploy
    // what B added, though a run already deployed C once.
    const { decision, bases } = decide(C, A);

    expect(bases).toEqual([A]);
    expect(decision.deploy).toBe(true);
  });

  it("deploys when the deployed commit is unknown or missing from the clone", () => {
    expect(decide(D, undefined).decision).toEqual({
      deploy: true,
      reason: "no previous successful deployment",
    });
    expect(decide(D, "e".repeat(40)).decision.deploy).toBe(true);
  });
});
