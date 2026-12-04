import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type CarryLimits,
  assetFileName,
  collectServedAssets,
  main,
  nestedAssetUrls,
  parseCarryArgs,
  planCarry,
} from "../../scripts/ci/carry-web-assets.js";
import { PROBE_PAGES } from "../../tests/operations/deploy-transition-core.js";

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

  it("stops once its signal has aborted, without loading anything more", async () => {
    const loaded: string[] = [];
    const result = await collectServedAssets(
      [EXPLORE_HTML],
      ORIGIN,
      async (path) => {
        loaded.push(path);
        return load(path);
      },
      undefined,
      AbortSignal.abort(),
    );
    expect(loaded).toEqual([]);
    expect(result).toEqual({ assets: [], missing: [], truncated: true });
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
    [["--origin", "https://a.test", "--client-dir", "d", "--force"], /Unknown option '--force'/],
  ])("refuses %j", (argv, message) => {
    const command = parseCarryArgs(argv);
    expect(command.kind).toBe("error");
    expect(command.kind === "error" && command.message).toMatch(message);
  });
});

type Route = (response: ServerResponse) => void;

const served =
  (contentType: string, body: string): Route =>
  (response) => {
    response.writeHead(200, { "content-type": contentType });
    response.end(body);
  };
const redirectTo =
  (location: string): Route =>
  (response) => {
    response.writeHead(302, { location });
    response.end();
  };

/** A local origin answering `routes` by request URL, and a 404 page otherwise. */
async function origin(routes: Record<string, Route>) {
  const server = createServer((request, response) => {
    const route = routes[request.url ?? ""];
    if (route) return route(response);
    response.writeHead(404, { "content-type": "text/html" });
    response.end("<h1>Not found</h1>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const servers: ReturnType<typeof createServer>[] = [];
const dirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const PAGE = '<script type="module" src="/_astro/entry.Aa1.js"></script>';
const ENTRY = 'import"./chunk.Bb2.js";import"./own.Cc3.js";';
const CHUNK = "export const chunk=1;";

/** Every probe page answers `page`; `/_astro/*` routes come from `assets`. */
function site(assets: Record<string, Route>, page: Route = served("text/html", PAGE)) {
  return Object.fromEntries([
    ...PROBE_PAGES.map((path) => [path, page] as const),
    ...Object.entries(assets),
  ]);
}

/** A built client directory whose `_astro/` holds `own.Cc3.js`. */
async function clientDir() {
  const dir = await mkdtemp(join(tmpdir(), "carry-web-assets-"));
  dirs.push(dir);
  await mkdir(join(dir, "_astro"));
  await writeFile(join(dir, "_astro/own.Cc3.js"), "export const own=1;");
  return dir;
}

/** Runs the step and answers its exit code, the files of `_astro/` and its warnings. */
async function carry(from: string, dir: string, limits?: CarryLimits) {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const code = await main(["--origin", from, "--client-dir", dir], limits);
  const warnings = log.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.startsWith("::warning::"));
  return { code, files: (await readdir(join(dir, "_astro"))).sort(), warnings };
}

describe("main", () => {
  it("carries the scripts the served pages load and the chunks they import", async () => {
    const dir = await clientDir();
    const result = await carry(
      await origin(
        site({
          "/_astro/entry.Aa1.js": served("text/javascript", ENTRY),
          "/_astro/chunk.Bb2.js": served("application/javascript; charset=utf-8", CHUNK),
        }),
      ),
      dir,
    );
    expect(result).toEqual({
      code: 0,
      files: ["chunk.Bb2.js", "entry.Aa1.js", "own.Cc3.js"],
      warnings: [],
    });
    expect(await readFile(join(dir, "_astro/chunk.Bb2.js"), "utf8")).toBe(CHUNK);
    expect(await readFile(join(dir, "_astro/own.Cc3.js"), "utf8")).toBe("export const own=1;");
  });

  it("never carries an HTML page served 200 under a script's name", async () => {
    const dir = await clientDir();
    const result = await carry(
      await origin(
        site({
          "/_astro/entry.Aa1.js": served("text/javascript", ENTRY),
          "/_astro/chunk.Bb2.js": served("text/html; charset=utf-8", "<h1>Oops</h1>"),
        }),
      ),
      dir,
    );
    expect(result.code).toBe(0);
    expect(result.files).toEqual(["entry.Aa1.js", "own.Cc3.js"]);
    expect(result.warnings).toEqual([
      expect.stringMatching(/\/_astro\/chunk\.Bb2\.js served as "text\/html; charset=utf-8"/),
    ]);
  });

  it("does not follow an asset's redirect, even to the same script on another origin", async () => {
    const elsewhere = await origin({ "/_astro/chunk.Bb2.js": served("text/javascript", CHUNK) });
    const dir = await clientDir();
    const result = await carry(
      await origin(
        site({
          "/_astro/entry.Aa1.js": served("text/javascript", ENTRY),
          "/_astro/chunk.Bb2.js": redirectTo(`${elsewhere}/_astro/chunk.Bb2.js`),
        }),
      ),
      dir,
    );
    expect(result.files).toEqual(["entry.Aa1.js", "own.Cc3.js"]);
    expect(result.warnings).toEqual([expect.stringMatching(/chunk\.Bb2\.js answered 302/)]);
  });

  it("carries nothing when a page redirects to another origin", async () => {
    const elsewhere = await origin(site({}));
    const dir = await clientDir();
    const result = await carry(
      await origin(
        site(
          { "/_astro/entry.Aa1.js": served("text/javascript", ENTRY) },
          redirectTo(`${elsewhere}/`),
        ),
      ),
      dir,
    );
    expect(result.files).toEqual(["own.Cc3.js"]);
    expect(result.warnings).toEqual([expect.stringMatching(/\/ answered 302: no asset carried/)]);
  });

  it("refuses a file that is neither a script nor a stylesheet", async () => {
    const dir = await clientDir();
    const result = await carry(
      await origin(
        site({
          "/_astro/entry.Aa1.js": served(
            "text/javascript",
            'import"./chunk.Bb2.js";fetch("./data.Dd4.json");',
          ),
          "/_astro/chunk.Bb2.js": served("text/javascript", CHUNK),
          "/_astro/data.Dd4.json": served("application/json", "{}"),
        }),
      ),
      dir,
    );
    expect(result.files).toEqual(["chunk.Bb2.js", "entry.Aa1.js", "own.Cc3.js"]);
    expect(result.warnings).toEqual([
      expect.stringMatching(/\/_astro\/data\.Dd4\.json is not a script or a stylesheet/),
    ]);
  });

  // A request that never answers: only a timeout ends it.
  const silent: Route = () => {};

  it("gives up on an asset that does not answer within the request timeout", async () => {
    const dir = await clientDir();
    const started = Date.now();
    const result = await carry(
      await origin(
        site({
          "/_astro/entry.Aa1.js": served("text/javascript", ENTRY),
          "/_astro/chunk.Bb2.js": silent,
        }),
      ),
      dir,
      { requestMs: 200, budgetMs: 60_000 },
    );
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(result.code).toBe(0);
    expect(result.files).toEqual(["entry.Aa1.js", "own.Cc3.js"]);
    expect(result.warnings).toEqual([
      expect.stringMatching(/chunk\.Bb2\.js failed .*: not carried/),
    ]);
  });

  it("carries nothing once the time budget is spent, whatever the request timeout", async () => {
    const dir = await clientDir();
    const started = Date.now();
    const result = await carry(await origin(site({}, silent)), dir, {
      requestMs: 60_000,
      budgetMs: 300,
    });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(result.code).toBe(0);
    expect(result.files).toEqual(["own.Cc3.js"]);
    expect(result.warnings).toEqual([expect.stringMatching(/\/ failed .*: no asset carried/)]);
  });
});
