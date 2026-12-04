import { describe, expect, it } from "vitest";
import {
  ASSET_CACHE_CONTROL,
  HTML_CACHE_CONTROL,
  PROBE_PAGES,
  conditionalHeaders,
  exitCode,
  extractAssetUrls,
  formatReport,
  judgeAsset,
  judgeCachePolicy,
  judgeConditional,
  judgeOldAsset,
  judgeBrowserResponse,
  parseArgs,
  recordPage,
  sameCacheControl,
  type PageRecord,
} from "./deploy-transition-core.js";

const ORIGIN = "https://idro.example.test";

const PAGE_HTML = `<!doctype html><html><head>
<link rel="stylesheet" href="/_astro/index.AbC123.css">
<link rel="modulepreload" href="/_astro/core.Def456.js">
<link rel="stylesheet" href="/styles.css">
<link rel="icon" href="/_astro/favicon.svg">
<link rel="stylesheet" href="https://cdn.example.org/_astro/other.css">
<script type="module" src="/_astro/page.Ghi789.js"></script>
<script type="module" src="${ORIGIN}/_astro/abs.Jkl012.js"></script>
<script src="/shared.js"></script>
<script type="module">import "/_astro/inline.Mno345.js";</script>
</head><body><a href="/_astro/not-an-asset.js">link</a></body></html>`;

function headers(entries: Record<string, string>) {
  return new Headers(entries);
}

function record(overrides: Partial<PageRecord> = {}): PageRecord {
  return {
    path: "/countries/fr/",
    status: 200,
    cacheControl: HTML_CACHE_CONTROL,
    etag: '"old"',
    lastModified: null,
    assets: ["/_astro/a.js", "/_astro/b.css"],
    ...overrides,
  };
}

describe("policy constants", () => {
  it("matches the policy of apps/web (cache.ts and public/_headers)", () => {
    expect(HTML_CACHE_CONTROL).toBe("public, max-age=0, must-revalidate");
    expect(ASSET_CACHE_CONTROL).toBe("public, max-age=31536000, immutable");
  });

  it("probes the four pages of the brief", () => {
    expect(PROBE_PAGES).toEqual(["/", "/explore/", "/countries/fr/", "/countries/fr/?lang=en"]);
  });
});

describe("extractAssetUrls", () => {
  it("keeps the same-origin /_astro/ scripts, styles and modulepreloads, sorted", () => {
    expect(extractAssetUrls(PAGE_HTML, ORIGIN)).toEqual([
      "/_astro/abs.Jkl012.js",
      "/_astro/core.Def456.js",
      "/_astro/index.AbC123.css",
      "/_astro/inline.Mno345.js",
      "/_astro/page.Ghi789.js",
    ]);
  });

  it("deduplicates and accepts unquoted or single-quoted attributes", () => {
    const html = `<script src='/_astro/x.js'></script><script src=/_astro/x.js></script>
      <link href="/_astro/y.css" rel="preload stylesheet">`;
    expect(extractAssetUrls(html, ORIGIN)).toEqual(["/_astro/x.js", "/_astro/y.css"]);
  });

  it("returns an empty list for a legacy page", () => {
    const html = `<link rel="stylesheet" href="/styles.css"><script src="/explorer.js"></script>`;
    expect(extractAssetUrls(html, ORIGIN)).toEqual([]);
  });
});

describe("recordPage", () => {
  it("keeps the status, the cache headers and the asset set", () => {
    const page = recordPage("/", {
      status: 200,
      headers: headers({
        "cache-control": HTML_CACHE_CONTROL,
        etag: '"abc"',
        "last-modified": "Sun, 29 Nov 2026 10:00:00 GMT",
      }),
      body: PAGE_HTML,
      origin: ORIGIN,
    });
    expect(page).toEqual({
      path: "/",
      status: 200,
      cacheControl: HTML_CACHE_CONTROL,
      etag: '"abc"',
      lastModified: "Sun, 29 Nov 2026 10:00:00 GMT",
      assets: extractAssetUrls(PAGE_HTML, ORIGIN),
    });
  });

  it("records missing headers as null", () => {
    const page = recordPage("/", { status: 200, headers: headers({}), body: "", origin: ORIGIN });
    expect(page).toMatchObject({ cacheControl: null, etag: null, lastModified: null, assets: [] });
  });
});

describe("sameCacheControl", () => {
  it("ignores directive order, case and spacing", () => {
    expect(
      sameCacheControl("must-revalidate,PUBLIC,  max-age=0", "public, max-age=0, must-revalidate"),
    ).toBe(true);
  });

  it("rejects a different or missing value", () => {
    expect(sameCacheControl("public, max-age=3600", HTML_CACHE_CONTROL)).toBe(false);
    expect(sameCacheControl(null, HTML_CACHE_CONTROL)).toBe(false);
  });
});

describe("judgeCachePolicy", () => {
  it("passes on the HTML policy", () => {
    expect(judgeCachePolicy("/", 200, HTML_CACHE_CONTROL).level).toBe("pass");
  });

  it("fails on the legacy country policy", () => {
    const finding = judgeCachePolicy(
      "/countries/fr/",
      200,
      "public, max-age=3600, stale-while-revalidate=86400",
    );
    expect(finding.level).toBe("fail");
    expect(finding.message).toContain("max-age=3600");
  });

  it("fails on a non-200 page", () => {
    expect(judgeCachePolicy("/", 500, HTML_CACHE_CONTROL).level).toBe("fail");
  });
});

describe("conditionalHeaders", () => {
  it("sends If-None-Match and If-Modified-Since when recorded", () => {
    expect(conditionalHeaders(record({ lastModified: "Sun, 29 Nov 2026 10:00:00 GMT" }))).toEqual({
      "if-none-match": '"old"',
      "if-modified-since": "Sun, 29 Nov 2026 10:00:00 GMT",
    });
  });

  it("returns null without a recorded ETag", () => {
    expect(conditionalHeaders(record({ etag: null, lastModified: "x" }))).toBeNull();
  });
});

describe("judgeConditional", () => {
  const same = ["/_astro/a.js", "/_astro/b.css"];
  const changed = ["/_astro/a2.js", "/_astro/b.css"];

  const answer = (status: number, cacheControl: string | null = HTML_CACHE_CONTROL) => ({
    status,
    cacheControl,
  });

  it("reports, without failing, that no ETag was recorded", () => {
    const finding = judgeConditional(record({ etag: null }), null, changed);
    expect(finding.level).toBe("info");
    expect(finding.message).toContain("no ETag");
  });

  it("fails on a 304 when the asset set changed", () => {
    const finding = judgeConditional(record(), answer(304), changed);
    expect(finding.level).toBe("fail");
    expect(finding.message).toContain("/_astro/a2.js");
  });

  it("passes on a 304 when the asset set is unchanged", () => {
    expect(judgeConditional(record(), answer(304), same).level).toBe("pass");
  });

  it("passes on a 200 whether or not the set changed", () => {
    expect(judgeConditional(record(), answer(200), changed).level).toBe("pass");
    expect(judgeConditional(record(), answer(200), same).level).toBe("pass");
  });

  it("compares the sets regardless of order", () => {
    expect(judgeConditional(record(), answer(304), [...same].reverse()).level).toBe("pass");
  });

  it("fails on any other status", () => {
    expect(judgeConditional(record(), answer(500), same).level).toBe("fail");
  });

  it.each([304, 200])("fails on a %i without the HTML cache policy", (status) => {
    for (const cacheControl of [null, "public, max-age=3600", "no-store"]) {
      const finding = judgeConditional(record(), answer(status, cacheControl), same);
      expect(finding.level).toBe("fail");
      expect(finding.message).toContain("Cache-Control");
    }
  });

  it("fails on a 304 that lacks both the policy and the asset set", () => {
    const finding = judgeConditional(record(), answer(304, null), changed);
    expect(finding.level).toBe("fail");
    expect(finding.message).toContain("Cache-Control");
    expect(finding.message).toContain("/_astro/a2.js");
  });

  it("accepts the policy with its directives in another order", () => {
    const reordered = "must-revalidate, max-age=0, public";
    expect(judgeConditional(record(), answer(304, reordered), same).level).toBe("pass");
    expect(judgeConditional(record(), answer(200, reordered), changed).level).toBe("pass");
  });
});

describe("judgeAsset", () => {
  const ok = { "cache-control": ASSET_CACHE_CONTROL, "content-type": "text/javascript" };

  it("passes on a 200 immutable script or stylesheet", () => {
    expect(judgeAsset("/_astro/a.js", 200, headers(ok)).level).toBe("pass");
    expect(
      judgeAsset(
        "/_astro/a.css",
        200,
        headers({ ...ok, "content-type": "text/css; charset=utf-8" }),
      ).level,
    ).toBe("pass");
    expect(
      judgeAsset("/_astro/a.js", 200, headers({ ...ok, "content-type": "application/javascript" }))
        .level,
    ).toBe("pass");
  });

  it("fails on a missing asset", () => {
    expect(judgeAsset("/_astro/a.js", 404, headers(ok)).level).toBe("fail");
  });

  it("fails on the platform default cache policy", () => {
    const finding = judgeAsset(
      "/_astro/a.js",
      200,
      headers({ ...ok, "cache-control": HTML_CACHE_CONTROL }),
    );
    expect(finding.level).toBe("fail");
    expect(finding.message).toContain("immutable");
  });

  it("fails on an HTML fallback served under an asset URL", () => {
    const finding = judgeAsset(
      "/_astro/a.js",
      200,
      headers({ ...ok, "content-type": "text/html" }),
    );
    expect(finding.level).toBe("fail");
    expect(finding.message).toContain("text/html");
  });
});

describe("judgeOldAsset", () => {
  // The deploy carries the previous release's assets (#168): HTML a browser
  // got before the deploy must still find its scripts after it.
  it("passes an asset of the previous deploy that still answers 200", () => {
    const finding = judgeOldAsset("/_astro/old.js", 200);
    expect(finding.level).toBe("pass");
    expect(finding.subject).toBe("/_astro/old.js (previous deploy)");
  });

  it.each([404, 500])("fails an asset of the previous deploy that answers %i", (status) => {
    const finding = judgeOldAsset("/_astro/old.js", status);
    expect(finding.level).toBe("fail");
    expect(finding.message).toContain(String(status));
  });
});

describe("judgeBrowserResponse", () => {
  it("flags a same-origin error response", () => {
    expect(judgeBrowserResponse(`${ORIGIN}/_astro/a.js`, 404, ORIGIN)?.level).toBe("fail");
  });

  it("ignores successes, redirects, 304 and other origins", () => {
    expect(judgeBrowserResponse(`${ORIGIN}/api/v1/parties`, 200, ORIGIN)).toBeNull();
    expect(judgeBrowserResponse(`${ORIGIN}/explore`, 301, ORIGIN)).toBeNull();
    expect(judgeBrowserResponse(`${ORIGIN}/_astro/a.js`, 304, ORIGIN)).toBeNull();
    expect(judgeBrowserResponse("https://analytics.example.org/x", 500, ORIGIN)).toBeNull();
  });
});

describe("report", () => {
  it("lists the findings and exits non-zero on a failure only", () => {
    const findings = [
      { level: "pass" as const, subject: "/", message: "ok" },
      { level: "info" as const, subject: "/x", message: "note" },
    ];
    expect(exitCode(findings)).toBe(0);
    const failing = [...findings, { level: "fail" as const, subject: "/y", message: "bad" }];
    expect(exitCode(failing)).toBe(1);
    const report = formatReport(failing);
    expect(report).toContain("FAIL  /y: bad");
    expect(report).toContain("INFO  /x: note");
    expect(report).toContain("1 failed, 1 passed, 1 info");
  });
});

describe("parseArgs", () => {
  it("reads --record and --verify with a base URL", () => {
    expect(parseArgs(["--base-url", "https://a.test/", "--record", "r.json"])).toEqual({
      kind: "record",
      baseUrl: "https://a.test",
      file: "r.json",
    });
    expect(parseArgs(["--verify=r.json", "--base-url=https://a.test"])).toEqual({
      kind: "verify",
      baseUrl: "https://a.test",
      file: "r.json",
    });
  });

  it("answers --help", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
  });

  it("rejects a missing base URL, a missing mode or both modes", () => {
    expect(parseArgs(["--record", "r.json"]).kind).toBe("error");
    expect(parseArgs(["--base-url", "https://a.test"]).kind).toBe("error");
    expect(parseArgs(["--base-url", "https://a.test", "--record", "a", "--verify", "b"]).kind).toBe(
      "error",
    );
    expect(parseArgs(["--base-url", "not a url", "--record", "a"]).kind).toBe("error");
    expect(parseArgs(["--base-url", "https://a.test", "--record"]).kind).toBe("error");
    expect(parseArgs(["--bogus"]).kind).toBe("error");
  });
});
