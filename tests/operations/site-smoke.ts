// Read-only smoke test of a deployed site: which frontend answers the pages,
// and that the API paths are served by the API Worker. It runs on production
// data, so it checks shapes and headers, never record counts.
//
//   bun tests/operations/site-smoke.ts --base-url <origin> --expect=astro|legacy [--allow-proxy]
//     [--astro-assets-dir <dir>]
//
// `--expect=legacy`: the pages come from apps/api (before the cutover, or
// after a rollback). `--expect=astro`: they come from apps/web, and the
// `/countries/fr/` canonical and `hreflang` links are on https://idro.juherr.dev
// whatever the base URL, a workers.dev preview included.
// `--allow-proxy`: the API paths may go through the web Worker's proxy, as on
// workers.dev; without it, a response carrying the proxy marker fails. With
// --expect=astro it also skips the legacy scripts, which only the production
// host serves (through the API).
// `--astro-assets-dir`: the `_astro` directory of the build just deployed
// (apps/web/dist/client/_astro); one of its hashed scripts or stylesheets must
// answer 200, immutable, with its own content type. Before the cutover it is
// the only path of production the website serves.
// Exits 0 when every check passes, 1 when one fails, 2 on a usage error.

import { readdirSync } from "node:fs";

export type Frontend = "astro" | "legacy";

export interface SmokeOptions {
  readonly baseUrl: string;
  readonly expect: Frontend;
  readonly allowProxy: boolean;
  /** A `/_astro/*` path of the deployed build, checked when set. */
  readonly astroAsset?: string;
}

/** What a check sees of a response, fetched without following redirects. */
export interface Snapshot {
  readonly status: number;
  readonly headers: Headers;
  readonly body: string;
}

export interface SmokeCheck {
  readonly method: "GET" | "POST";
  readonly path: string;
  /** The problems found in the response; empty when the check passes. */
  readonly evaluate: (response: Snapshot) => string[];
  /** Why the check does not apply to this run; it is then never requested. */
  readonly skipped?: string;
}

export interface SmokeResult {
  readonly method: string;
  readonly path: string;
  readonly status: number | undefined;
  readonly problems: readonly string[];
  readonly skipped?: string;
}

/**
 * The legacy scripts are served by the API's exact routes, which exist on the
 * production host only. An Astro preview (`--allow-proxy`, the web Worker on
 * workers.dev) owns every path and does not serve them.
 */
export const LEGACY_SCRIPTS_SKIPPED_ON_PREVIEW =
  "served by the API's routes on the production host only, absent from a preview";

/** `PROXY_MARKER_HEADER` and its value, from apps/web/src/proxy/api-proxy.ts. */
export const PROXY_MARKER_HEADER = "X-Open-Idro-Proxy";
export const PROXY_MARKER_VALUE = "web";

/**
 * `HTML_CACHE_CONTROL` of apps/web/src/country/cache.ts (decision D1 of #143):
 * the web Worker revalidates every HTML page it renders. Not imported, since
 * that constant lands in a parallel change; replace this copy with the import
 * once both are merged.
 */
export const ASTRO_HTML_CACHE_CONTROL = "public, max-age=0, must-revalidate";

/**
 * `siteOrigin` of apps/web/src/site.ts: the Astro pages publish their
 * canonical and `hreflang` URLs on it whatever host serves them, a
 * `workers.dev` preview included. Spelled out, so a change of the published
 * origin fails here too.
 */
export const ASTRO_SITE_ORIGIN = "https://idro.juherr.dev";

/** The scripts the API keeps for cached legacy pages until #144. */
export const LEGACY_SCRIPTS = [
  "/shared.js",
  "/explorer.js",
  "/explorer-core.js",
  "/explorer-copy.js",
] as const;

const USAGE =
  "usage: bun tests/operations/site-smoke.ts --base-url <origin> --expect=astro|legacy [--allow-proxy] [--astro-assets-dir <dir>]";

export class UsageError extends Error {}

/**
 * The asset to check among the file names of a build's `_astro` directory: the
 * first script or stylesheet by name, so that a run is reproducible.
 */
export function pickAstroAsset(names: readonly string[]): string {
  const name = names.filter((entry) => /^[^.].*\.(?:js|css)$/.test(entry)).sort()[0];
  if (name === undefined) {
    throw new Error(`no .js or .css file in [${names.join(", ")}]`);
  }
  return `/_astro/${name}`;
}

/** Parses the command line; both `--flag value` and `--flag=value` work. */
export function parseArgs(
  argv: readonly string[],
  listDir: (dir: string) => readonly string[] = (dir) => readdirSync(dir),
): SmokeOptions {
  let baseUrl: string | undefined;
  let expect: string | undefined;
  let allowProxy = false;
  let assetsDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    const [flag, inline] = arg.includes("=") ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    const value = (): string => {
      const next = inline ?? argv[(index += 1)];
      if (next === undefined || next === "")
        throw new UsageError(`${flag} needs a value\n${USAGE}`);
      return next;
    };
    if (flag === "--base-url") baseUrl = value();
    else if (flag === "--expect") expect = value();
    else if (flag === "--allow-proxy" && inline === undefined) allowProxy = true;
    else if (flag === "--astro-assets-dir") assetsDir = value();
    else throw new UsageError(`unknown argument ${arg}\n${USAGE}`);
  }
  if (baseUrl === undefined) throw new UsageError(`--base-url is required\n${USAGE}`);
  if (expect !== "astro" && expect !== "legacy") {
    throw new UsageError(`--expect must be astro or legacy\n${USAGE}`);
  }
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    throw new UsageError(`--base-url is not a URL: ${baseUrl}\n${USAGE}`);
  }
  if (assetsDir === undefined) return { baseUrl: origin, expect, allowProxy };
  let astroAsset: string;
  try {
    astroAsset = pickAstroAsset(listDir(assetsDir));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new UsageError(`--astro-assets-dir ${assetsDir}: ${message}\n${USAGE}`);
  }
  return { baseUrl: origin, expect, allowProxy, astroAsset };
}

function expectStatus(response: Snapshot, status: number): string[] {
  return response.status === status ? [] : [`status ${response.status}, expected ${status}`];
}

function expectContentType(response: Snapshot, fragment: string): string[] {
  const type = response.headers.get("Content-Type") ?? "";
  return type.includes(fragment) ? [] : [`Content-Type "${type}", expected ${fragment}`];
}

/** Which frontend rendered an HTML page: Astro links `/_astro/`, the legacy pages `/shared.js`. */
export function detectFrontend(html: string): Frontend | undefined {
  if (html.includes("/_astro/")) return "astro";
  if (html.includes("/shared.js")) return "legacy";
  return undefined;
}

function expectFrontend(response: Snapshot, expected: Frontend): string[] {
  const found = detectFrontend(response.body);
  if (found === expected) return [];
  return [`rendered by ${found ?? "an unknown frontend"}, expected ${expected}`];
}

function htmlPage(options: SmokeOptions, path: string, extra?: (r: Snapshot) => string[]) {
  return {
    method: "GET",
    path,
    evaluate: (response: Snapshot) => {
      const problems = expectStatus(response, 200);
      if (problems.length > 0) return problems;
      return [
        ...expectContentType(response, "text/html"),
        ...expectFrontend(response, options.expect),
        ...(extra?.(response) ?? []),
      ];
    },
  } satisfies SmokeCheck;
}

/** The attributes of each `<link>` tag of `html`, names lowercased. */
function linkTags(html: string): Record<string, string>[] {
  return [...html.matchAll(/<link\b([^>]*)>/gi)].map(([, attributes]) =>
    Object.fromEntries(
      [...attributes!.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(
        ([, name, double, single]) => [
          name!.toLowerCase(),
          (double ?? single)!.replace(/&amp;/g, "&"),
        ],
      ),
    ),
  );
}

/**
 * The canonical link of the English `/countries/fr/` page and its `hreflang`
 * alternates, each exactly on the published site origin.
 */
function countrySeoLinks(response: Snapshot): string[] {
  const english = `${ASTRO_SITE_ORIGIN}/countries/fr/`;
  const links = linkTags(response.body);
  const expected: [string, string | undefined, string][] = [
    ["canonical", links.find((link) => link.rel === "canonical")?.href, english],
    ...(["en", "fr", "x-default"] as const).map((lang): [string, string | undefined, string] => [
      `hreflang ${lang}`,
      links.find((link) => link.rel === "alternate" && link.hreflang === lang)?.href,
      lang === "fr" ? `${english}?lang=fr` : english,
    ]),
  ];
  return expected
    .filter(([, found, want]) => found !== want)
    .map(([what, found, want]) =>
      found === undefined
        ? `${what} missing, expected "${want}"`
        : `${what} "${found}", expected "${want}"`,
    );
}

function staticFile(path: string, contentType: string): SmokeCheck {
  return {
    method: "GET",
    path,
    evaluate: (response) => {
      const problems = expectStatus(response, 200);
      return problems.length > 0 ? problems : expectContentType(response, contentType);
    },
  };
}

/** A hashed asset of the deployed build: served, immutable, with its own type. */
function astroAssetCheck(path: string): SmokeCheck {
  return {
    method: "GET",
    path,
    evaluate: (response) => {
      const problems = expectStatus(response, 200);
      if (problems.length > 0) return problems;
      const cacheControl = response.headers.get("Cache-Control") ?? "";
      return [
        ...expectContentType(response, path.endsWith(".css") ? "text/css" : "javascript"),
        ...(cacheControl.includes("immutable")
          ? []
          : [`Cache-Control "${cacheControl}", expected immutable`]),
      ];
    },
  };
}

function proxyProblems(response: Snapshot, options: SmokeOptions): string[] {
  const marker = response.headers.get(PROXY_MARKER_HEADER);
  if (marker === null || options.allowProxy) return [];
  return [`went through the web Worker (${PROXY_MARKER_HEADER}: ${marker})`];
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/** `body.data`, or undefined when the body is not an API envelope. */
function dataOf(body: string): Record<string, unknown> | undefined {
  const json = parseJson(body);
  if (typeof json !== "object" || json === null || !("data" in json)) return undefined;
  const data = json.data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : undefined;
}

function apiPath(
  options: SmokeOptions,
  path: string,
  contentType: string,
  shape?: (body: string) => string[],
): SmokeCheck {
  return {
    method: "GET",
    path,
    evaluate: (response) => {
      const problems = expectStatus(response, 200);
      if (problems.length > 0) return [...problems, ...proxyProblems(response, options)];
      return [
        ...expectContentType(response, contentType),
        ...proxyProblems(response, options),
        ...(shape?.(response.body) ?? []),
      ];
    },
  };
}

function items(body: string, { atMost }: { atMost?: number } = {}): string[] {
  const list = dataOf(body)?.items;
  if (!Array.isArray(list)) return ["body has no data.items array"];
  if (list.length === 0) return ["data.items is empty"];
  if (atMost !== undefined && list.length > atMost) {
    return [`data.items has ${list.length} entries, expected at most ${atMost}`];
  }
  return [];
}

/** Every check, in report order, for the frontend the run expects. */
export function smokeChecks(options: SmokeOptions): SmokeCheck[] {
  // Only the Astro page is held to these: the legacy one revalidates hourly
  // and builds its URLs on the request origin.
  const astroCountryPage = (response: Snapshot): string[] => {
    if (options.expect !== "astro") return [];
    const value = response.headers.get("Cache-Control");
    return [
      ...(value === ASTRO_HTML_CACHE_CONTROL
        ? []
        : [`Cache-Control "${value ?? ""}", expected "${ASTRO_HTML_CACHE_CONTROL}"`]),
      ...countrySeoLinks(response),
    ];
  };
  return [
    htmlPage(options, "/"),
    htmlPage(options, "/explore/"),
    htmlPage(options, "/countries/fr/", astroCountryPage),
    {
      method: "GET",
      path: "/countries/FR",
      evaluate: (response) => {
        const problems = expectStatus(response, 301);
        const location = response.headers.get("Location");
        const target = location === null ? undefined : new URL(location, options.baseUrl);
        if (target?.origin !== options.baseUrl || target.pathname !== "/countries/fr/") {
          problems.push(`Location "${location ?? ""}", expected /countries/fr/ on this origin`);
        }
        return problems;
      },
    },
    {
      method: "GET",
      path: "/countries/zz/",
      evaluate: (response) => {
        const problems = expectStatus(response, 404);
        const cacheControl = response.headers.get("Cache-Control") ?? "";
        if (!cacheControl.includes("no-store")) {
          problems.push(`Cache-Control "${cacheControl}", expected no-store`);
        }
        if (response.headers.has("ETag")) problems.push("an error response carries an ETag");
        return problems;
      },
    },
    staticFile("/styles.css", "text/css"),
    staticFile("/assets/logo.png", "image/png"),
    staticFile("/robots.txt", "text/plain"),
    ...LEGACY_SCRIPTS.map((path) => ({
      ...staticFile(path, "javascript"),
      ...(options.allowProxy && options.expect === "astro"
        ? { skipped: LEGACY_SCRIPTS_SKIPPED_ON_PREVIEW }
        : {}),
    })),
    apiPath(options, "/api/v1/health", "application/json", (body) =>
      dataOf(body)?.status === "ok" ? [] : ['body has no data.status "ok"'],
    ),
    apiPath(options, "/api/v1/sources", "application/json", (body) => items(body)),
    apiPath(options, "/api/v1/parties?limit=1", "application/json", (body) =>
      items(body, { atMost: 1 }),
    ),
    apiPath(options, "/docs", "text/html"),
    apiPath(options, "/openapi.json", "application/json", (body) =>
      typeof (parseJson(body) as { openapi?: unknown } | undefined)?.openapi === "string"
        ? []
        : ["body has no openapi version"],
    ),
    {
      method: "POST",
      path: "/api/v1/parties",
      evaluate: (response) => [
        ...(response.status === 404 || response.status === 405
          ? []
          : [`status ${response.status}, expected 404 or 405`]),
        ...proxyProblems(response, options),
      ],
    },
    ...(options.astroAsset === undefined ? [] : [astroAssetCheck(options.astroAsset)]),
  ];
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Runs every check against the site; a network error is a failed check. */
export async function runSmoke(
  options: SmokeOptions,
  fetcher: Fetch = fetch,
): Promise<SmokeResult[]> {
  return Promise.all(
    smokeChecks(options).map(async (check): Promise<SmokeResult> => {
      if (check.skipped !== undefined) return { ...check, status: undefined, problems: [] };
      try {
        const response = await fetcher(`${options.baseUrl}${check.path}`, {
          method: check.method,
          redirect: "manual",
          headers: { "User-Agent": "open-idro-directory-site-smoke" },
        });
        const snapshot = {
          status: response.status,
          headers: response.headers,
          body: await response.text(),
        };
        return { ...check, status: response.status, problems: check.evaluate(snapshot) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ...check, status: undefined, problems: [`request failed: ${message}`] };
      }
    }),
  );
}

/** A line per check, the problems under the failed ones, and a summary line. */
export function formatReport(options: SmokeOptions, results: readonly SmokeResult[]): string {
  const failed = results.filter((result) => result.problems.length > 0);
  const skipped = results.filter((result) => result.skipped !== undefined).length;
  const run = results.length - skipped;
  const lines = [
    `Site smoke on ${options.baseUrl}, expecting ${options.expect}` +
      (options.allowProxy ? " (API proxy allowed)" : ""),
  ];
  for (const result of results) {
    if (result.skipped !== undefined) {
      lines.push(`SKIP ${result.method} ${result.path}: ${result.skipped}`);
      continue;
    }
    const verdict = result.problems.length === 0 ? "PASS" : "FAIL";
    lines.push(`${verdict} ${result.method} ${result.path} -> ${result.status ?? "no response"}`);
    for (const problem of result.problems) lines.push(`     - ${problem}`);
  }
  const skippedNote = skipped === 0 ? "" : `, ${skipped} skipped`;
  lines.push(
    failed.length === 0
      ? `All ${run} checks passed${skippedNote}.`
      : `${failed.length} of ${run} checks failed${skippedNote}.`,
  );
  return lines.join("\n");
}

async function main(): Promise<number> {
  let options: SmokeOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    return 2;
  }
  const results = await runSmoke(options);
  console.log(formatReport(options, results));
  return results.every((result) => result.problems.length === 0) ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
