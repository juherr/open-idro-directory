import { describe, expect, it } from "vitest";

import {
  CARRY_PAGES,
  assetFileName,
  collectServedAssets,
  nestedAssetUrls,
  parseCarryArgs,
  planCarry,
} from "../../scripts/ci/carry-web-assets.js";

const ORIGIN = "https://idro.example.test";

// The shapes of a real build (apps/web/dist/client): the page references its
// entry script, which imports the shared chunks by relative specifier.
const EXPLORE_HTML = `<!doctype html><html><head>
<link rel="stylesheet" href="/styles.css">
<script type="module" src="/_astro/Explorer.astro_astro_type_script_index_0_lang.B7kN_97S.js"></script>
</head><body></body></html>`;
const ENTRY_JS =
  'import{a as e,i as t}from"./format.CbHtidFZ.js";import{c as a}from"./shared.5Zo-ywr8.js";e();';
const FORMAT_JS = 'const n=1;export{n as a};import("./lazy.Q1w2E3r4.js");';

describe("CARRY_PAGES", () => {
  it("covers the landing page, the explorer and a country page in both languages", () => {
    expect(CARRY_PAGES).toEqual(["/", "/explore/", "/countries/fr/", "/countries/fr/?lang=en"]);
  });
});

describe("nestedAssetUrls", () => {
  it("resolves the relative imports of a minified chunk against the chunk's own URL", () => {
    expect(nestedAssetUrls(ENTRY_JS, "/_astro/entry.js", ORIGIN)).toEqual([
      "/_astro/format.CbHtidFZ.js",
      "/_astro/shared.5Zo-ywr8.js",
    ]);
  });

  it("finds dynamic imports and absolute /_astro/ literals", () => {
    expect(
      nestedAssetUrls(
        `${FORMAT_JS}fetch("/_astro/data.Zz9.json");`,
        "/_astro/format.CbHtidFZ.js",
        ORIGIN,
      ),
    ).toEqual(["/_astro/data.Zz9.json", "/_astro/lazy.Q1w2E3r4.js"]);
  });

  it("finds the url() references of a stylesheet", () => {
    const css =
      "@font-face{src:url(./font.Ab1.woff2) format('woff2')}" +
      'a{background:url("/_astro/icon.Cd2.svg")}b{background:url(/assets/x.png)}';
    expect(nestedAssetUrls(css, "/_astro/index.Ef3.css", ORIGIN)).toEqual([
      "/_astro/font.Ab1.woff2",
      "/_astro/icon.Cd2.svg",
    ]);
  });

  it("ignores references outside /_astro/ or on another origin", () => {
    const js =
      'import"../assets/x.js";import"https://cdn.example.test/_astro/y.js";' +
      'const u="/api/v1/parties";';
    expect(nestedAssetUrls(js, "/_astro/entry.js", ORIGIN)).toEqual([]);
  });
});

describe("assetFileName", () => {
  it("names the file of a flat /_astro/ asset", () => {
    expect(assetFileName("/_astro/shared.5Zo-ywr8.js")).toBe("shared.5Zo-ywr8.js");
  });

  it.each([
    "/_astro/",
    "/_astro/sub/x.js",
    "/_astro/..",
    "/_astro/.hidden.js",
    "/_astro/a%2Fb.js",
    "/assets/x.js",
  ])("refuses %s", (path) => {
    expect(assetFileName(path)).toBeNull();
  });
});

describe("planCarry", () => {
  it("writes only the served assets the new build lacks, never overwriting one", () => {
    const plan = planCarry(
      ["/_astro/shared.5Zo-ywr8.js", "/_astro/old.Aa1.js", "/_astro/sub/x.js"],
      new Set(["shared.5Zo-ywr8.js", "new.Bb2.js"]),
    );
    expect(plan).toEqual({
      write: ["/_astro/old.Aa1.js"],
      present: ["/_astro/shared.5Zo-ywr8.js"],
      refused: ["/_astro/sub/x.js"],
    });
  });

  it("carries nothing when nothing is served", () => {
    expect(planCarry([], new Set(["a.js"]))).toEqual({ write: [], present: [], refused: [] });
  });
});

describe("collectServedAssets", () => {
  const files: Record<string, string> = {
    "/_astro/Explorer.astro_astro_type_script_index_0_lang.B7kN_97S.js": ENTRY_JS,
    "/_astro/format.CbHtidFZ.js": FORMAT_JS,
    "/_astro/shared.5Zo-ywr8.js": 'import"./format.CbHtidFZ.js";',
    "/_astro/lazy.Q1w2E3r4.js": "export{};",
  };
  const load = async (path: string) => files[path] ?? null;

  it("follows the pages' scripts to every chunk they import, recursively", async () => {
    const result = await collectServedAssets([EXPLORE_HTML], ORIGIN, load);
    expect(result).toEqual({
      assets: [
        "/_astro/Explorer.astro_astro_type_script_index_0_lang.B7kN_97S.js",
        "/_astro/format.CbHtidFZ.js",
        "/_astro/lazy.Q1w2E3r4.js",
        "/_astro/shared.5Zo-ywr8.js",
      ],
      missing: [],
      truncated: false,
    });
  });

  it("reports an asset that did not load and keeps going", async () => {
    const result = await collectServedAssets([EXPLORE_HTML], ORIGIN, async (path) =>
      path.includes("format") ? null : load(path),
    );
    expect(result.missing).toEqual(["/_astro/format.CbHtidFZ.js"]);
    expect(result.assets).toEqual([
      "/_astro/Explorer.astro_astro_type_script_index_0_lang.B7kN_97S.js",
      "/_astro/shared.5Zo-ywr8.js",
    ]);
  });

  it("stops at the limit and says so", async () => {
    const result = await collectServedAssets([EXPLORE_HTML], ORIGIN, load, 2);
    expect(result.assets).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });
});

describe("parseCarryArgs", () => {
  it("reads the origin, the client directory and the dry-run flag", () => {
    expect(
      parseCarryArgs([
        "--origin",
        "https://idro.example.test/x",
        "--client-dir=apps/web/dist/client",
        "--dry-run",
      ]),
    ).toEqual({
      kind: "run",
      origin: "https://idro.example.test",
      clientDir: "apps/web/dist/client",
      dryRun: true,
    });
  });

  it.each([
    [[], /--origin/],
    [["--origin", "https://a.test"], /--client-dir/],
    [["--origin", "nope", "--client-dir", "d"], /not a URL/],
    [["--origin", "https://a.test", "--client-dir", "d", "--force"], /unknown/],
  ])("refuses %j", (argv, message) => {
    const command = parseCarryArgs(argv);
    expect(command.kind).toBe("error");
    expect(command.kind === "error" && command.message).toMatch(message);
  });
});
