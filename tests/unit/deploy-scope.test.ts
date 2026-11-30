import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  deployedShaFromRuns,
  deployScope,
  readPackageManifests,
  webSourcePaths,
} from "../../scripts/ci/deploy-scope.js";

const ROOT = resolve(import.meta.dirname, "../..");
const SHA = "0123456789abcdef0123456789abcdef01234567";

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

describe("deployedShaFromRuns", () => {
  it("reads the commit of the latest successful run from its title", () => {
    const runs = [
      { displayTitle: `Deploy web ${SHA}` },
      { displayTitle: "Deploy web ffffffffffffffffffffffffffffffffffffffff" },
    ];

    expect(deployedShaFromRuns(runs)).toBe(SHA);
  });

  it("skips the runs whose title names no commit", () => {
    expect(deployedShaFromRuns([{ displayTitle: "Deploy API" }, { displayTitle: SHA }])).toBe(SHA);
  });

  it("finds nothing in an empty or title-less history", () => {
    expect(deployedShaFromRuns([])).toBeUndefined();
    expect(deployedShaFromRuns([{ displayTitle: "Deploy API" }])).toBeUndefined();
  });
});
