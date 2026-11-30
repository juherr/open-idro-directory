// Frontend performance comparison of the public site (#143): the same pages,
// measured in headless Chromium on each target, printed as a Markdown table.
//
//   bun tests/operations/frontend-perf.ts --legacy <origin> --astro <origin> [--runs N]
//   bun tests/operations/frontend-perf.ts --base-url <origin> [--base-url <origin>...]
//
// Every run opens a new browser context, so the cache is cold. Requests to
// Google Fonts are aborted and counted apart: they leave the machine, and
// their timing would otherwise dominate the comparison. One warm-up run per
// target and page is discarded, and the targets are measured in turn within
// each run, so a slow period of the machine weighs on all of them.
//
// Requests are counted by outcome: finished OK, HTTP error (status 400 or
// more), network failure, and blocked by the script. A failed request makes
// a page look faster, so a run with an HTTP error or a network failure is a
// failed run: the table shows the count in bold and the script names the
// rows on stderr and exits 1, after printing the table.
//
// No thresholds: the script reports, a reader judges. Bytes are the encoded
// body sizes Chromium received (`wrangler dev` answers gzip; production may
// answer Brotli), and times include no real network latency on a local
// origin.
import { chromium, type Browser, type Request } from "@playwright/test";
import { fileURLToPath } from "node:url";

export interface PerfTarget {
  name: string;
  origin: string;
}

export interface PerfOptions {
  targets: PerfTarget[];
  runs: number;
  /** The query of the `/explore/?q=` page; a fixture party name. */
  query: string;
}

/** One page load of one target. */
export interface PageSample {
  /** Navigation start to the first byte of the HTML. */
  ttfbMs: number;
  /** Navigation start to the last byte of the HTML. */
  htmlTotalMs: number;
  jsBytes: number;
  cssBytes: number;
  /** Requests that finished with a status below 400. */
  okRequests: number;
  /** Requests that finished with a status of 400 or more. */
  httpErrors: number;
  /** Requests that failed without a response, other than the blocked ones. */
  networkFailures: number;
  /** Requests to the font hosts, aborted by the script. */
  blockedRequests: number;
  /** Navigation start to the first result row in the page; null without an explorer. */
  explorerReadyMs: number | null;
}

/** How one request of a page load ended. */
export type RequestOutcome =
  | { kind: "finished"; status: number }
  | { kind: "failed"; blocked: boolean };

export type RequestCounts = Pick<
  PageSample,
  "okRequests" | "httpErrors" | "networkFailures" | "blockedRequests"
>;

export interface Spread {
  median: number | null;
  p90: number | null;
}

export type PerfSummary = {
  runs: number;
  /** Runs with an HTTP error or a network failure: their timings are not comparable. */
  failedRuns: number;
} & { [K in keyof PageSample]: Spread };

export interface PerfRow {
  target: string;
  path: string;
  summary: PerfSummary;
}

const DEFAULT_RUNS = 5;
const DEFAULT_QUERY = "Revoked";
const BLOCKED_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);

/**
 * The nearest-rank percentile: the smallest sample with at least `p` percent
 * of the samples at or below it. No interpolation, so the answer is always
 * a measured value.
 */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}

const METRICS = [
  "ttfbMs",
  "htmlTotalMs",
  "jsBytes",
  "cssBytes",
  "okRequests",
  "httpErrors",
  "networkFailures",
  "blockedRequests",
  "explorerReadyMs",
] as const satisfies ReadonlyArray<keyof PageSample>;

/**
 * Counts the outcomes of a page load's requests: finished below 400, HTTP
 * errors (400 and above), network failures, and the requests the script
 * aborted on purpose, which are the only expected failures.
 */
export function countRequests(outcomes: readonly RequestOutcome[]): RequestCounts {
  const counts: RequestCounts = {
    okRequests: 0,
    httpErrors: 0,
    networkFailures: 0,
    blockedRequests: 0,
  };
  for (const outcome of outcomes) {
    if (outcome.kind === "finished") {
      if (outcome.status >= 400) counts.httpErrors += 1;
      else counts.okRequests += 1;
    } else if (outcome.blocked) counts.blockedRequests += 1;
    else counts.networkFailures += 1;
  }
  return counts;
}

const isFailedRun = (sample: PageSample) => sample.httpErrors + sample.networkFailures > 0;

/** The rows with at least one failed run, which the script flags. */
export function failedRows(rows: readonly PerfRow[]): PerfRow[] {
  return rows.filter((row) => row.summary.failedRuns > 0);
}

export function summarizeSamples(samples: readonly PageSample[]): PerfSummary {
  const spread = (metric: keyof PageSample): Spread => {
    const values = samples
      .map((sample) => sample[metric])
      .filter((value): value is number => value !== null);
    return { median: percentile(values, 50), p90: percentile(values, 90) };
  };
  return {
    runs: samples.length,
    failedRuns: samples.filter(isFailedRun).length,
    ...(Object.fromEntries(METRICS.map((metric) => [metric, spread(metric)])) as {
      [K in keyof PageSample]: Spread;
    }),
  };
}

function formatSpread(spread: Spread, format: (value: number) => string): string {
  if (spread.median === null || spread.p90 === null) return "n/a";
  return `${format(spread.median)} / ${format(spread.p90)}`;
}

const milliseconds = (value: number) => String(Math.round(value));
const kibibytes = (value: number) => (value / 1024).toFixed(1);
const count = (value: number) => String(value);

/**
 * The rows as a Markdown table, each metric cell `median / p90`. A non-zero
 * count of failed runs is bold, so a row that looks fast because requests
 * failed stands out.
 */
export function renderPerfTable(rows: readonly PerfRow[]): string {
  const header = [
    "Target",
    "Page",
    "Runs",
    "Failed runs",
    "HTML TTFB ms",
    "HTML total ms",
    "JS KiB",
    "CSS KiB",
    "Requests OK",
    "HTTP errors",
    "Network failures",
    "Blocked (fonts)",
    "Explorer ready ms",
  ];
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    line(header),
    line(header.map((_, index) => (index < 2 ? "---" : "---:"))),
    ...rows.map(({ target, path, summary }) =>
      line([
        target,
        `\`${path}\``,
        String(summary.runs),
        summary.failedRuns > 0 ? `**${summary.failedRuns}**` : "0",
        formatSpread(summary.ttfbMs, milliseconds),
        formatSpread(summary.htmlTotalMs, milliseconds),
        formatSpread(summary.jsBytes, kibibytes),
        formatSpread(summary.cssBytes, kibibytes),
        formatSpread(summary.okRequests, count),
        formatSpread(summary.httpErrors, count),
        formatSpread(summary.networkFailures, count),
        formatSpread(summary.blockedRequests, count),
        formatSpread(summary.explorerReadyMs, milliseconds),
      ]),
    ),
  ].join("\n");
}

function origin(value: string): string {
  return new URL(value).origin;
}

export function parsePerfArgs(args: readonly string[]): PerfOptions {
  const targets: PerfTarget[] = [];
  let runs = DEFAULT_RUNS;
  let query = DEFAULT_QUERY;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? arg.split(/=(.*)/s) : [arg];
    const value = () => {
      const next = inline ?? args[++index];
      if (next === undefined) throw new Error(`${flag} needs a value`);
      return next;
    };
    switch (flag) {
      case "--legacy":
      case "--astro":
        targets.push({ name: flag.slice(2), origin: origin(value()) });
        break;
      case "--base-url": {
        const url = origin(value());
        targets.push({ name: url, origin: url });
        break;
      }
      case "--runs":
        runs = Number(value());
        if (!Number.isInteger(runs) || runs < 1)
          throw new Error("--runs must be a positive integer");
        break;
      case "--query":
        query = value();
        break;
      default:
        throw new Error(`unknown option ${arg}`);
    }
  }
  if (targets.length === 0) {
    throw new Error("name a target: --legacy <origin> --astro <origin>, or --base-url <origin>");
  }
  return { targets, runs, query };
}

interface PerfPage {
  path: string;
  /** The text the first result row must contain; null when the page has no explorer. */
  rowText: string | null;
}

function perfPages(query: string): PerfPage[] {
  return [
    { path: "/", rowText: null },
    { path: "/explore/", rowText: "" },
    { path: `/explore/?q=${encodeURIComponent(query)}`, rowText: query },
    { path: "/countries/fr/", rowText: "" },
  ];
}

/**
 * Records, in the page, the time of the first result row: a button whose
 * text starts with an identifier such as `FR-V01`, the role and name the
 * browser suite reads.
 */
function watchFirstRow(rowText: string) {
  // No word boundary: the Astro rows join the identifier and the name
  // without whitespace in their text content (`FR-V01Voltline 01`).
  const row = /^[A-Z]{2}-[A-Z0-9]{3}/;
  const found = () =>
    [...document.querySelectorAll("button")].some((button) => {
      const text = (button.textContent ?? "").trim();
      return row.test(text) && text.includes(rowText);
    });
  const record = () => {
    if ((window as { __perfRowAt?: number }).__perfRowAt !== undefined || !found()) return false;
    (window as { __perfRowAt?: number }).__perfRowAt = performance.now();
    return true;
  };
  new MutationObserver((_, observer) => {
    if (record()) observer.disconnect();
  }).observe(document, { childList: true, subtree: true, characterData: true });
}

async function measure(browser: Browser, target: PerfTarget, page: PerfPage): Promise<PageSample> {
  const context = await browser.newContext({ baseURL: target.origin, locale: "en-US" });
  try {
    const isBlocked = (url: URL) => BLOCKED_HOSTS.has(url.hostname);
    await context.route(isBlocked, (route) => route.abort());
    if (page.rowText !== null) await context.addInitScript(watchFirstRow, page.rowText);
    const tab = await context.newPage();
    const finished: Array<Promise<{ type: string; bytes: number; status: number }>> = [];
    const failed: RequestOutcome[] = [];
    tab.on("requestfinished", (request: Request) => {
      finished.push(
        Promise.all([request.sizes(), request.response()]).then(([sizes, response]) => ({
          type: request.resourceType(),
          bytes: sizes.responseBodySize,
          status: response?.status() ?? 0,
        })),
      );
    });
    // Every request to a blocked host is aborted by the route above, so a
    // failure there is the script's doing; any other one is unexpected.
    tab.on("requestfailed", (request: Request) => {
      failed.push({ kind: "failed", blocked: isBlocked(new URL(request.url())) });
    });

    await tab.goto(page.path, { waitUntil: "load" });
    if (page.rowText !== null) {
      await tab.waitForFunction(() => (window as { __perfRowAt?: number }).__perfRowAt, null, {
        timeout: 15_000,
      });
    }
    await tab.waitForLoadState("networkidle");
    const timings = await tab.evaluate(() => {
      const [navigation] = performance.getEntriesByType(
        "navigation",
      ) as PerformanceNavigationTiming[];
      return {
        ttfbMs: navigation?.responseStart ?? Number.NaN,
        htmlTotalMs: navigation?.responseEnd ?? Number.NaN,
        explorerReadyMs: (window as { __perfRowAt?: number }).__perfRowAt ?? null,
      };
    });
    const resources = await Promise.all(finished);
    const bytesOf = (type: string) =>
      resources.filter((resource) => resource.type === type).reduce((sum, r) => sum + r.bytes, 0);
    return {
      ...timings,
      jsBytes: bytesOf("script"),
      cssBytes: bytesOf("stylesheet"),
      ...countRequests([
        ...resources.map(({ status }): RequestOutcome => ({ kind: "finished", status })),
        ...failed,
      ]),
    };
  } finally {
    await context.close();
  }
}

export async function runFrontendPerf(options: PerfOptions): Promise<PerfRow[]> {
  const browser = await chromium.launch();
  try {
    const pages = perfPages(options.query);
    const samples = new Map<string, PageSample[]>();
    const key = (target: PerfTarget, page: PerfPage) => `${target.name} ${page.path}`;
    for (let run = 0; run <= options.runs; run += 1) {
      for (const page of pages) {
        for (const target of options.targets) {
          const sample = await measure(browser, target, page);
          // Run 0 warms the servers up: its samples are dropped.
          if (run === 0) continue;
          samples.set(key(target, page), [...(samples.get(key(target, page)) ?? []), sample]);
        }
      }
    }
    return pages.flatMap((page) =>
      options.targets.map((target) => ({
        target: target.name,
        path: page.path,
        summary: summarizeSamples(samples.get(key(target, page)) ?? []),
      })),
    );
  } finally {
    await browser.close();
  }
}

async function main() {
  const options = parsePerfArgs(process.argv.slice(2));
  const rows = await runFrontendPerf(options);
  console.log(renderPerfTable(rows));
  console.log(
    `\nEach cell: median / p90 (nearest rank) of ${options.runs} cold-cache runs, after one ` +
      "discarded warm-up. HTML TTFB of /countries/fr/ is the country page SSR latency.",
  );
  const failures = failedRows(rows);
  if (failures.length > 0) {
    console.error(
      `\nFAILED: ${failures.length} row(s) had runs with an HTTP error or a network failure; ` +
        "their figures are not comparable:\n" +
        failures
          .map(({ target, path, summary }) => `- ${target} ${path}: ${summary.failedRuns} run(s)`)
          .join("\n"),
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
