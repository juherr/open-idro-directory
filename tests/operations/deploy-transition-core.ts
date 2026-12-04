// The pure part of the deploy transition probe (`deploy-transition.ts`, #143):
// HTML parsing and the verdicts on a page recorded before a deploy and read
// again after it. The network and browser glue lives in the CLI.

/**
 * The web cache policy this probe enforces. The source of truth is
 * `HTML_CACHE_CONTROL` in `apps/web/src/country/cache.ts` (every HTML
 * response) and `apps/web/public/_headers` (`/_astro/*`); keep both in step.
 */
export const HTML_CACHE_CONTROL = "public, max-age=0, must-revalidate";
export const ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** The pages a returning browser may hold across a deploy. */
export const PROBE_PAGES = ["/", "/explore/", "/countries/fr/", "/countries/fr/?lang=en"] as const;

/** Browser pages: `q=FR` matches parties on production data. */
export const BROWSER_PAGES = ["/explore/?q=FR", "/countries/fr/"] as const;

export interface PageRecord {
  path: string;
  status: number;
  cacheControl: string | null;
  etag: string | null;
  lastModified: string | null;
  /** Same-origin `/_astro/*` pathnames the page references, sorted. */
  assets: string[];
}

export interface Recording {
  baseUrl: string;
  recordedAt: string;
  pages: PageRecord[];
}

export type Level = "pass" | "fail" | "info";

export interface Finding {
  level: Level;
  subject: string;
  message: string;
}

const ASSET_PREFIX = "/_astro/";

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

function assetPath(reference: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(reference, origin);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origin).origin) return null;
  return url.pathname.startsWith(ASSET_PREFIX) ? url.pathname : null;
}

const LINK_RELS = new Set(["stylesheet", "modulepreload", "preload"]);

/**
 * The same-origin `/_astro/*` pathnames a page loads: `<script src>`,
 * `<link rel=stylesheet|modulepreload|preload href>`, and the `/_astro/*`
 * string literals of inline scripts (an inline module importing a chunk).
 */
export function extractAssetUrls(html: string, origin: string): string[] {
  const found = new Set<string>();
  const add = (reference: string | null) => {
    if (reference === null) return;
    const path = assetPath(reference, origin);
    if (path !== null) found.add(path);
  };

  for (const [, openTag = "", content = ""] of html.matchAll(
    /(<script\b[^>]*>)([\s\S]*?)<\/script>/gi,
  )) {
    const src = attribute(openTag, "src");
    if (src !== null) {
      add(src);
      continue;
    }
    for (const [, literal = ""] of content.matchAll(/["'`](\/_astro\/[^"'`\s]+)["'`]/g)) {
      add(literal);
    }
  }

  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rels = (attribute(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    if (rels.some((rel) => LINK_RELS.has(rel))) add(attribute(tag, "href"));
  }

  return [...found].sort();
}

export interface FetchedPage {
  status: number;
  headers: Headers;
  body: string;
  origin: string;
}

export function recordPage(path: string, page: FetchedPage): PageRecord {
  return {
    path,
    status: page.status,
    cacheControl: page.headers.get("cache-control"),
    etag: page.headers.get("etag"),
    lastModified: page.headers.get("last-modified"),
    assets: extractAssetUrls(page.body, page.origin),
  };
}

function directives(value: string): string[] {
  return value
    .split(",")
    .map((directive) =>
      directive
        .trim()
        .toLowerCase()
        .replace(/\s*=\s*/, "="),
    )
    .filter(Boolean)
    .sort();
}

/** Compares two Cache-Control values as directive sets. */
export function sameCacheControl(actual: string | null, expected: string): boolean {
  if (actual === null) return false;
  return directives(actual).join(",") === directives(expected).join(",");
}

export function judgeCachePolicy(
  path: string,
  status: number,
  cacheControl: string | null,
): Finding {
  const subject = `${path} cache policy`;
  if (status !== 200) return { level: "fail", subject, message: `answered ${status}, not 200` };
  if (!sameCacheControl(cacheControl, HTML_CACHE_CONTROL)) {
    return {
      level: "fail",
      subject,
      message: `Cache-Control is ${JSON.stringify(cacheControl)}, expected "${HTML_CACHE_CONTROL}"`,
    };
  }
  return { level: "pass", subject, message: `Cache-Control "${cacheControl}"` };
}

/** The validators to replay, or null when no ETag was recorded (#164). */
export function conditionalHeaders(page: PageRecord): Record<string, string> | null {
  if (page.etag === null) return null;
  const headers: Record<string, string> = { "if-none-match": page.etag };
  if (page.lastModified !== null) headers["if-modified-since"] = page.lastModified;
  return headers;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** What the conditional request answered: its status and its Cache-Control. */
export interface ConditionalAnswer {
  status: number;
  cacheControl: string | null;
}

/**
 * A 304 tells the browser to keep the recorded HTML, which references the
 * recorded assets: it is only safe when the current page references the same set.
 * Either status must carry the HTML policy, or the browser stops revalidating.
 */
export function judgeConditional(
  recorded: PageRecord,
  conditional: ConditionalAnswer | null,
  currentAssets: readonly string[],
): Finding {
  const subject = `${recorded.path} revalidation`;
  if (recorded.etag === null || conditional === null) {
    return {
      level: "info",
      subject,
      message: "no ETag was recorded: no conditional check possible (#164)",
    };
  }
  const { status, cacheControl } = conditional;
  if (status !== 304 && status !== 200) {
    return { level: "fail", subject, message: `conditional request answered ${status}` };
  }
  const problems: string[] = [];
  if (!sameCacheControl(cacheControl, HTML_CACHE_CONTROL)) {
    problems.push(
      `${status} with Cache-Control ${JSON.stringify(cacheControl)}, expected "${HTML_CACHE_CONTROL}"`,
    );
  }
  const unchanged = sameSet(recorded.assets, currentAssets);
  if (status === 304 && !unchanged) {
    const added = currentAssets.filter((asset) => !recorded.assets.includes(asset));
    const removed = recorded.assets.filter((asset) => !currentAssets.includes(asset));
    problems.push(
      `304 although the asset set changed (added: ${added.join(", ") || "none"}; removed: ${removed.join(", ") || "none"})`,
    );
  }
  if (problems.length > 0) return { level: "fail", subject, message: problems.join("; ") };
  if (status === 304) {
    return {
      level: "pass",
      subject,
      message: "304 with the HTML policy and an unchanged asset set",
    };
  }
  return {
    level: "pass",
    subject,
    message: `200 with the recorded ETag and the HTML policy (asset set ${unchanged ? "unchanged" : "changed"})`,
  };
}

const ASSET_TYPES = ["text/javascript", "application/javascript", "text/css"];

/** The media type of a Content-Type header, lowercase and without parameters. */
export function mediaType(contentType: string | null): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

export function judgeAsset(path: string, status: number, headers: Headers): Finding {
  const subject = path;
  const problems: string[] = [];
  if (status !== 200) problems.push(`answered ${status}`);
  const cacheControl = headers.get("cache-control");
  if (!sameCacheControl(cacheControl, ASSET_CACHE_CONTROL)) {
    problems.push(
      `Cache-Control is ${JSON.stringify(cacheControl)}, expected "${ASSET_CACHE_CONTROL}"`,
    );
  }
  const contentType = headers.get("content-type");
  const type = mediaType(contentType);
  if (!ASSET_TYPES.includes(type)) {
    problems.push(`Content-Type is ${JSON.stringify(contentType)}, expected JS or CSS`);
  }
  if (problems.length > 0) return { level: "fail", subject, message: problems.join("; ") };
  return { level: "pass", subject, message: `200 immutable ${type}` };
}

/**
 * Whether an asset of the previous deploy still answers. Each web deploy
 * carries the assets of the release it replaces (#168,
 * `scripts/ci/carry-web-assets.ts`), so HTML fetched before the deploy keeps
 * its scripts: one that no longer answers 200 fails.
 */
export function judgeOldAsset(path: string, status: number): Finding {
  const subject = `${path} (previous deploy)`;
  if (status !== 200) {
    return { level: "fail", subject, message: `answers ${status}: it was not carried` };
  }
  return { level: "pass", subject, message: "still answers 200" };
}

/** A same-origin response the browser received with an error status, or null. */
export function judgeBrowserResponse(url: string, status: number, origin: string): Finding | null {
  if (status < 400) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== new URL(origin).origin) return null;
  return {
    level: "fail",
    subject: `browser ${parsed.pathname}${parsed.search}`,
    message: `answered ${status}`,
  };
}

export function exitCode(findings: readonly Finding[]): number {
  return findings.some((finding) => finding.level === "fail") ? 1 : 0;
}

export function formatReport(findings: readonly Finding[]): string {
  const lines = findings.map(
    (finding) => `${finding.level.toUpperCase().padEnd(5)} ${finding.subject}: ${finding.message}`,
  );
  const count = (level: Level) => findings.filter((finding) => finding.level === level).length;
  lines.push(`${count("fail")} failed, ${count("pass")} passed, ${count("info")} info`);
  return lines.join("\n");
}

export type Command =
  | { kind: "help" }
  | { kind: "record" | "verify"; baseUrl: string; file: string }
  | { kind: "error"; message: string };

export const USAGE = `Usage: bun tests/operations/deploy-transition.ts --base-url <origin> (--record <file> | --verify <file>)

Checks that a deployment of the web site survives a redeploy for returning browsers.

  --record <file>  before the deploy: save status, Cache-Control, ETag,
                   Last-Modified and the /_astro/* assets of ${PROBE_PAGES.join(", ")}
  --verify <file>  after the deploy: check the HTML policy "${HTML_CACHE_CONTROL}",
                   replay the recorded validators (200 or 304 with that policy,
                   304 only if the asset set is unchanged), check every current /_astro/* asset (200,
                   "${ASSET_CACHE_CONTROL}", JS or CSS), check that every recorded
                   asset still answers 200, and load ${BROWSER_PAGES.join(" and ")}
                   in headless Chromium
  --help           print this message

Exits 1 on any failure.`;

export function parseArgs(argv: readonly string[]): Command {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";
    if (argument === "--help" || argument === "-h") return { kind: "help" };
    const match = /^--(base-url|record|verify)(?:=(.*))?$/.exec(argument);
    if (!match) return { kind: "error", message: `unknown argument ${argument}` };
    const name = match[1] ?? "";
    let value = match[2];
    if (value === undefined) {
      value = argv[index + 1];
      index += 1;
    }
    if (value === undefined || value === "" || value.startsWith("--")) {
      return { kind: "error", message: `--${name} needs a value` };
    }
    values.set(name, value);
  }

  const rawBase = values.get("base-url");
  if (rawBase === undefined) return { kind: "error", message: "--base-url is required" };
  let baseUrl: string;
  try {
    baseUrl = new URL(rawBase).origin;
  } catch {
    return { kind: "error", message: `--base-url ${rawBase} is not a URL` };
  }
  if (baseUrl === "null") return { kind: "error", message: `--base-url ${rawBase} has no origin` };

  const record = values.get("record");
  const verify = values.get("verify");
  if ((record === undefined) === (verify === undefined)) {
    return { kind: "error", message: "pass exactly one of --record and --verify" };
  }
  return record !== undefined
    ? { kind: "record", baseUrl, file: record }
    : { kind: "verify", baseUrl, file: verify ?? "" };
}
