import { describe, expect, it } from "vitest";

import {
  ASTRO_HTML_CACHE_CONTROL,
  PROXY_MARKER_HEADER,
  PROXY_MARKER_VALUE,
  UsageError,
  detectFrontend,
  formatReport,
  parseArgs,
  runSmoke,
  type Fetch,
  type Frontend,
  type SmokeOptions,
} from "./site-smoke.js";

const BASE = "https://idro.example.test";

interface Canned {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

const astroPage = '<link href="/_astro/index.abc.css"><script src="/_astro/page.js"></script>';
const legacyPage = '<script src="/shared.js"></script><script src="/explorer.js"></script>';
const html = { "Content-Type": "text/html; charset=utf-8" };
const json = { "Content-Type": "application/json; charset=utf-8" };

/** A healthy site serving the given frontend, as production answers. */
function healthySite(frontend: Frontend): Record<string, Canned> {
  const page = frontend === "astro" ? astroPage : legacyPage;
  const countryCacheControl =
    frontend === "astro" ? ASTRO_HTML_CACHE_CONTROL : "public, max-age=3600";
  const script = { headers: { "Content-Type": "text/javascript" }, body: "export {};" };
  return {
    "GET /": { headers: html, body: page },
    "GET /explore/": { headers: html, body: page },
    "GET /countries/fr/": {
      headers: { ...html, "Cache-Control": countryCacheControl },
      body: page,
    },
    "GET /countries/FR": { status: 301, headers: { Location: `${BASE}/countries/fr/` } },
    "GET /countries/zz/": { status: 404, headers: { ...html, "Cache-Control": "no-store" } },
    "GET /styles.css": { headers: { "Content-Type": "text/css" } },
    "GET /assets/logo.png": { headers: { "Content-Type": "image/png" } },
    "GET /robots.txt": { headers: { "Content-Type": "text/plain; charset=utf-8" } },
    "GET /shared.js": script,
    "GET /explorer.js": script,
    "GET /explorer-core.js": script,
    "GET /explorer-copy.js": script,
    "GET /api/v1/health": { headers: json, body: '{"data":{"status":"ok"},"meta":{}}' },
    "GET /api/v1/sources": { headers: json, body: '{"data":{"items":[{"id":"a"},{"id":"b"}]}}' },
    "GET /api/v1/parties?limit=1": { headers: json, body: '{"data":{"items":[{"key":"AT:000"}]}}' },
    "GET /docs": { headers: html, body: "<redoc>" },
    "GET /openapi.json": { headers: json, body: '{"openapi":"3.1.0"}' },
    "POST /api/v1/parties": { status: 404, headers: json, body: "{}" },
  };
}

function fetcherFor(site: Record<string, Canned>): Fetch {
  return async (url, init) => {
    const target = new URL(url);
    const canned = site[`${init.method} ${target.pathname}${target.search}`];
    if (canned === undefined) throw new Error(`no canned response for ${init.method} ${url}`);
    return new Response(canned.body ?? "", {
      status: canned.status ?? 200,
      headers: canned.headers ?? {},
    });
  };
}

function options(expect: Frontend, allowProxy = false): SmokeOptions {
  return { baseUrl: BASE, expect, allowProxy };
}

async function failures(site: Record<string, Canned>, opts: SmokeOptions) {
  const results = await runSmoke(opts, fetcherFor(site));
  return Object.fromEntries(
    results
      .filter((result) => result.problems.length > 0)
      .map((result) => [`${result.method} ${result.path}`, result.problems]),
  );
}

function withMarker(site: Record<string, Canned>, keys: string[]): Record<string, Canned> {
  const marked = { ...site };
  for (const key of keys) {
    marked[key] = {
      ...marked[key],
      headers: { ...marked[key]!.headers, [PROXY_MARKER_HEADER]: PROXY_MARKER_VALUE },
    };
  }
  return marked;
}

const apiKeys = [
  "GET /api/v1/health",
  "GET /api/v1/sources",
  "GET /api/v1/parties?limit=1",
  "GET /docs",
  "GET /openapi.json",
  "POST /api/v1/parties",
];

describe("parseArgs", () => {
  it("reads the origin, the expected frontend and the proxy flag", () => {
    expect(
      parseArgs(["--base-url", "https://idro.juherr.dev/some/path", "--expect=astro"]),
    ).toEqual({ baseUrl: "https://idro.juherr.dev", expect: "astro", allowProxy: false });
    expect(
      parseArgs(["--base-url=https://x.workers.dev", "--expect", "legacy", "--allow-proxy"]),
    ).toEqual({ baseUrl: "https://x.workers.dev", expect: "legacy", allowProxy: true });
  });

  it.each([
    [[]],
    [["--expect=astro"]],
    [["--base-url", "https://x.test"]],
    [["--base-url", "https://x.test", "--expect=both"]],
    [["--base-url", "not a url", "--expect=astro"]],
    [["--base-url", "https://x.test", "--expect=astro", "--verbose"]],
    [["--base-url"]],
  ])("rejects %j with the usage", (argv) => {
    expect(() => parseArgs(argv)).toThrow(UsageError);
    expect(() => parseArgs(argv)).toThrow(/usage: bun tests\/operations\/site-smoke\.ts/);
  });
});

describe("detectFrontend", () => {
  it("tells the Astro pages from the legacy ones", () => {
    expect(detectFrontend(astroPage)).toBe("astro");
    expect(detectFrontend(legacyPage)).toBe("legacy");
    expect(detectFrontend("<p>maintenance</p>")).toBeUndefined();
  });
});

describe("runSmoke", () => {
  it.each(["astro", "legacy"] as const)("passes a healthy %s site", async (frontend) => {
    expect(await failures(healthySite(frontend), options(frontend))).toEqual({});
  });

  it("fails every page a legacy site renders when Astro is expected", async () => {
    const problems = await failures(healthySite("legacy"), options("astro"));

    expect(problems).toEqual({
      "GET /": ["rendered by legacy, expected astro"],
      "GET /explore/": ["rendered by legacy, expected astro"],
      "GET /countries/fr/": [
        "rendered by legacy, expected astro",
        `Cache-Control "public, max-age=3600", expected "${ASTRO_HTML_CACHE_CONTROL}"`,
      ],
    });
  });

  it("fails the Astro pages when the legacy frontend is expected", async () => {
    const problems = await failures(healthySite("astro"), options("legacy"));

    expect(Object.keys(problems)).toEqual(["GET /", "GET /explore/", "GET /countries/fr/"]);
  });

  it("fails every API path that went through the web Worker", async () => {
    const problems = await failures(withMarker(healthySite("astro"), apiKeys), options("astro"));

    expect(Object.keys(problems)).toEqual(apiKeys);
    expect(problems["GET /docs"]).toEqual([
      `went through the web Worker (${PROXY_MARKER_HEADER}: ${PROXY_MARKER_VALUE})`,
    ]);
  });

  it("skips the legacy scripts on a preview, where no API route exists", async () => {
    const site = { ...withMarker(healthySite("astro"), apiKeys) };
    const requested: string[] = [];
    const fetcher = fetcherFor(site);
    for (const path of ["/shared.js", "/explorer.js", "/explorer-core.js", "/explorer-copy.js"]) {
      delete site[`GET ${path}`];
    }

    const results = await runSmoke(options("astro", true), async (url, init) => {
      requested.push(new URL(url).pathname);
      return fetcher(url, init);
    });

    const skipped = results.filter((result) => result.skipped !== undefined);
    expect(skipped.map((result) => result.path)).toEqual([
      "/shared.js",
      "/explorer.js",
      "/explorer-core.js",
      "/explorer-copy.js",
    ]);
    expect(skipped[0]!.skipped).toBe(
      "served by the API's routes on the production host only, absent from a preview",
    );
    expect(skipped.every((result) => result.problems.length === 0)).toBe(true);
    expect(requested).not.toContain("/shared.js");
  });

  it.each([
    ["astro", false],
    ["legacy", false],
    ["legacy", true],
  ] as const)(
    "checks the legacy scripts with --expect=%s and allowProxy=%s",
    async (frontend, allow) => {
      const site = { ...healthySite(frontend), "GET /explorer.js": { status: 404 } };

      const results = await runSmoke(options(frontend, allow), fetcherFor(site));

      expect(results.some((result) => result.skipped !== undefined)).toBe(false);
      expect(results.find((result) => result.path === "/explorer.js")?.problems).toEqual([
        "status 404, expected 200",
      ]);
    },
  );

  it("accepts the proxy marker with --allow-proxy, as on workers.dev", async () => {
    const site = withMarker(healthySite("astro"), apiKeys);

    expect(await failures(site, options("astro", true))).toEqual({});
  });

  it("checks the redirect, the 404 and the write endpoint", async () => {
    const site = {
      ...healthySite("astro"),
      "GET /countries/FR": { status: 301, headers: { Location: "https://elsewhere.test/x" } },
      "GET /countries/zz/": {
        status: 404,
        headers: { "Cache-Control": "public, max-age=60", ETag: '"x"' },
      },
      "POST /api/v1/parties": { status: 201 },
    };

    expect(await failures(site, options("astro"))).toEqual({
      "GET /countries/FR": [
        'Location "https://elsewhere.test/x", expected /countries/fr/ on this origin',
      ],
      "GET /countries/zz/": [
        'Cache-Control "public, max-age=60", expected no-store',
        "an error response carries an ETag",
      ],
      "POST /api/v1/parties": ["status 201, expected 404 or 405"],
    });
  });

  it("accepts a relative redirect to the canonical country path", async () => {
    const site = {
      ...healthySite("astro"),
      "GET /countries/FR": { status: 301, headers: { Location: "/countries/fr/" } },
    };

    expect(await failures(site, options("astro"))).toEqual({});
  });

  it("checks the shapes of the API answers, not their counts", async () => {
    const site = {
      ...healthySite("astro"),
      "GET /api/v1/health": { headers: json, body: '{"data":{"status":"degraded"}}' },
      "GET /api/v1/sources": { headers: json, body: '{"data":{"items":[]}}' },
      "GET /api/v1/parties?limit=1": {
        headers: json,
        body: '{"data":{"items":[{"key":"a"},{"key":"b"}]}}',
      },
      "GET /openapi.json": { headers: json, body: "not json" },
      "GET /styles.css": { headers: { "Content-Type": "text/html" } },
      "GET /shared.js": { status: 404 },
    };

    expect(await failures(site, options("astro"))).toEqual({
      "GET /styles.css": ['Content-Type "text/html", expected text/css'],
      "GET /shared.js": ["status 404, expected 200"],
      "GET /api/v1/health": ['body has no data.status "ok"'],
      "GET /api/v1/sources": ["data.items is empty"],
      "GET /api/v1/parties?limit=1": ["data.items has 2 entries, expected at most 1"],
      "GET /openapi.json": ["body has no openapi version"],
    });
  });

  it("reports a network error as a failed check", async () => {
    const results = await runSmoke(options("astro"), async () => {
      throw new Error("connection refused");
    });

    expect(results.every((result) => result.status === undefined)).toBe(true);
    expect(results[0]!.problems).toEqual(["request failed: connection refused"]);
  });

  it("never follows redirects", async () => {
    const inits: RequestInit[] = [];
    const fetcher = fetcherFor(healthySite("astro"));
    await runSmoke(options("astro"), async (url, init) => {
      inits.push(init);
      return fetcher(url, init);
    });

    expect(inits.every((init) => init.redirect === "manual")).toBe(true);
  });
});

describe("formatReport", () => {
  it("lists each check, the reasons of a failure and a summary", () => {
    const report = formatReport(options("astro"), [
      { method: "GET", path: "/", status: 200, problems: [] },
      { method: "GET", path: "/docs", status: 200, problems: ["went through the web Worker"] },
      { method: "GET", path: "/x", status: undefined, problems: ["request failed: boom"] },
    ]);

    expect(report).toBe(
      [
        `Site smoke on ${BASE}, expecting astro`,
        "PASS GET / -> 200",
        "FAIL GET /docs -> 200",
        "     - went through the web Worker",
        "FAIL GET /x -> no response",
        "     - request failed: boom",
        "2 of 3 checks failed.",
      ].join("\n"),
    );
  });

  it("shows a skipped check with its reason, outside the failures", () => {
    const report = formatReport(options("astro", true), [
      { method: "GET", path: "/", status: 200, problems: [] },
      { method: "GET", path: "/shared.js", status: undefined, problems: [], skipped: "why" },
    ]);

    expect(report).toBe(
      [
        `Site smoke on ${BASE}, expecting astro (API proxy allowed)`,
        "PASS GET / -> 200",
        "SKIP GET /shared.js: why",
        "All 1 checks passed, 1 skipped.",
      ].join("\n"),
    );
  });

  it("ends with a pass line when nothing failed", () => {
    const report = formatReport(options("legacy", true), [
      { method: "GET", path: "/", status: 200, problems: [] },
    ]);

    expect(report).toBe(
      [
        `Site smoke on ${BASE}, expecting legacy (API proxy allowed)`,
        "PASS GET / -> 200",
        "All 1 checks passed.",
      ].join("\n"),
    );
  });
});
