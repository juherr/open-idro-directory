// Carries the `/_astro/*` files of the release production serves into the
// build about to be deployed (#168, ADR 0001 Cache).
//
//   bun scripts/ci/carry-web-assets.ts --origin <production origin>
//     --client-dir apps/web/dist/client [--dry-run]
//
// While a web deploy propagates, a page's HTML and its hashed scripts can be
// served by different Worker versions (Cloudflare's version skew). HTML of the
// previous release then asks the new version for scripts it no longer has. This
// step fetches the pages production serves, follows their scripts and
// stylesheets to every `/_astro/*` file they load, and downloads the ones the
// new build lacks into `<client-dir>/_astro/`, never overwriting a file.
//
// It never fails the deploy: production unreachable or a page that does not
// answer 200 (a first deploy, an outage) carries nothing, an asset that does
// not answer 200 is skipped; both print a `::warning::`. Only scripts and
// stylesheets are carried, served with the media type of their extension, so
// an error page answered 200 never ships as a script. Redirects are not
// followed: a page or an asset that redirects counts as not answering 200.
// Each request gives up after 10 s and the whole step after 2 minutes
// (`CARRY_LIMITS`), keeping what it has downloaded by then. `--dry-run` lists what it would carry and writes nothing.

import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  PROBE_PAGES,
  extractAssetUrls,
  mediaType,
} from "../../tests/operations/deploy-transition-core.js";

/** At most this many assets are followed, so a reference loop cannot run away. */
export const MAX_CARRIED_ASSETS = 500;

export interface CarryLimits {
  /** How long one request may take, its body included. */
  readonly requestMs: number;
  /** How long the whole step may spend on the network. */
  readonly budgetMs: number;
}

/** A best-effort step: a slow production delays the deploy by two minutes at most. */
export const CARRY_LIMITS: CarryLimits = { requestMs: 10_000, budgetMs: 120_000 };

const ASSET_PREFIX = "/_astro/";
const PARSED_TYPES = /\.(?:m?js|css)$/;

const SCRIPT_TYPES = ["text/javascript", "application/javascript"];

/** The media types a carried file may be served with, by extension. */
const CARRIED_TYPES: Readonly<Record<string, readonly string[]>> = {
  js: SCRIPT_TYPES,
  mjs: SCRIPT_TYPES,
  css: ["text/css"],
};

function carriedTypes(path: string): readonly string[] | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  return CARRIED_TYPES[extension];
}

function sameOriginAsset(reference: string, base: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(reference, base);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  return url.pathname.startsWith(ASSET_PREFIX) ? url.pathname : null;
}

/**
 * The same-origin `/_astro/*` pathnames a script or stylesheet served at `path`
 * loads: string literals that are relative (`"./shared.X.js"`, how Vite chunks
 * import each other) or absolute under `/_astro/`, and CSS `url(...)`, sorted.
 */
export function nestedAssetUrls(content: string, path: string, origin: string): string[] {
  const base = new URL(path, origin).href;
  const references = [
    ...content.matchAll(/["'`](\.{1,2}\/[^"'`\s]+|\/_astro\/[^"'`\s]+)["'`]/g),
    ...content.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g),
  ].map(([, reference = ""]) => reference);
  const found = new Set<string>();
  for (const reference of references) {
    const asset = sameOriginAsset(reference, base, origin);
    if (asset !== null) found.add(asset);
  }
  return [...found].sort();
}

/**
 * The file name under `_astro/` of an asset path, or null when the path is not
 * a plain file directly under `/_astro/`. The paths come from the network:
 * nothing else is ever written.
 */
export function assetFileName(path: string): string | null {
  if (!path.startsWith(ASSET_PREFIX)) return null;
  const name = path.slice(ASSET_PREFIX.length);
  return /^[\w-][\w.-]*$/.test(name) ? name : null;
}

export interface CarryPlan {
  /** Served assets the new build lacks: to download. */
  readonly write: string[];
  /** Served assets the new build already has: left as built. */
  readonly present: string[];
  /** Served assets whose path is not a plain `/_astro/<file>`. */
  readonly refused: string[];
}

/** What to write into the new build's `_astro/`, given the names it already holds. */
export function planCarry(served: Iterable<string>, existing: ReadonlySet<string>): CarryPlan {
  const plan: CarryPlan = { write: [], present: [], refused: [] };
  for (const path of [...new Set(served)].sort()) {
    const name = assetFileName(path);
    if (name === null) plan.refused.push(path);
    else if (existing.has(name)) plan.present.push(path);
    else plan.write.push(path);
  }
  return plan;
}

export interface ServedAssets {
  /** Every asset that loaded, sorted. */
  readonly assets: string[];
  /** Referenced assets that did not load, sorted. */
  readonly missing: string[];
  /** Whether the walk stopped at the limit. */
  readonly truncated: boolean;
}

/**
 * Walks from the pages' `/_astro/*` references through the scripts and
 * stylesheets they import. `load` answers an asset's text (empty for a file
 * that is neither JS nor CSS), or null when it did not load. The walk stops
 * at `limit` assets or once `signal` has aborted.
 */
export async function collectServedAssets(
  pages: readonly string[],
  origin: string,
  load: (path: string) => Promise<string | null>,
  limit = MAX_CARRIED_ASSETS,
  signal?: AbortSignal,
): Promise<ServedAssets> {
  const queue = [...new Set(pages.flatMap((html) => extractAssetUrls(html, origin)))].sort();
  const seen = new Set(queue);
  const assets: string[] = [];
  const missing: string[] = [];
  let truncated = false;
  while (queue.length > 0) {
    if (assets.length >= limit || signal?.aborted) {
      truncated = true;
      break;
    }
    const path = queue.shift() ?? "";
    const content = await load(path);
    if (content === null) {
      missing.push(path);
      continue;
    }
    assets.push(path);
    for (const nested of nestedAssetUrls(content, path, origin)) {
      if (seen.has(nested)) continue;
      seen.add(nested);
      queue.push(nested);
    }
  }
  return { assets: assets.sort(), missing: missing.sort(), truncated };
}

export type CarryCommand =
  | { kind: "run"; origin: string; clientDir: string; dryRun: boolean }
  | { kind: "error"; message: string };

const USAGE =
  "usage: bun scripts/ci/carry-web-assets.ts --origin <production origin> --client-dir <dist/client> [--dry-run]";

export function parseCarryArgs(argv: readonly string[]): CarryCommand {
  let values: { origin?: string; "client-dir"?: string; "dry-run"?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        origin: { type: "string" },
        "client-dir": { type: "string" },
        "dry-run": { type: "boolean" },
      },
      strict: true,
    }));
  } catch (error) {
    return { kind: "error", message: describeError(error) };
  }
  const rawOrigin = values.origin;
  if (!rawOrigin) return { kind: "error", message: "--origin is required" };
  let origin: string;
  try {
    origin = new URL(rawOrigin).origin;
  } catch {
    return { kind: "error", message: `--origin ${rawOrigin} is not a URL` };
  }
  if (origin === "null") return { kind: "error", message: `--origin ${rawOrigin} is not a URL` };
  const clientDir = values["client-dir"];
  if (!clientDir) return { kind: "error", message: "--client-dir is required" };
  return { kind: "run", origin, clientDir, dryRun: values["dry-run"] ?? false };
}

function warn(message: string) {
  console.log(`::warning::${message}`);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Get = (path: string) => Promise<Response>;

/**
 * GETs on `origin` that answer a redirect as is rather than following it,
 * each bounded by `requestMs` and all of them by `deadline`.
 */
function getter(origin: string, requestMs: number, deadline: AbortSignal): Get {
  return (path) =>
    fetch(new URL(path, origin), {
      redirect: "manual",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(requestMs)]),
    });
}

async function fetchPages(origin: string, get: Get): Promise<string[] | null> {
  const pages: string[] = [];
  // Each shape of page, both languages of a country page.
  for (const path of PROBE_PAGES) {
    try {
      const response = await get(path);
      const body = await response.text();
      if (response.status !== 200) {
        warn(`${origin}${path} answered ${response.status}: no asset carried into this deploy.`);
        return null;
      }
      pages.push(body);
    } catch (error) {
      warn(`${origin}${path} failed (${describeError(error)}): no asset carried into this deploy.`);
      return null;
    }
  }
  return pages;
}

async function run(
  origin: string,
  clientDir: string,
  dryRun: boolean,
  limits: CarryLimits,
): Promise<number> {
  const assetsDir = resolve(clientDir, "_astro");
  const existing = new Set(await readdir(assetsDir));
  const deadline = AbortSignal.timeout(limits.budgetMs);
  const get = getter(origin, limits.requestMs, deadline);
  const pages = await fetchPages(origin, get);
  if (pages === null) return 0;

  const downloaded = new Map<string, Uint8Array>();
  const load = async (path: string): Promise<string | null> => {
    const name = assetFileName(path);
    // A file of the same hashed name has the same content: read it locally.
    if (name !== null && existing.has(name)) {
      return PARSED_TYPES.test(name) ? readFile(resolve(assetsDir, name), "utf8") : "";
    }
    const types = carriedTypes(path);
    if (types === undefined) {
      warn(`${path} is not a script or a stylesheet: not carried.`);
      return null;
    }
    try {
      const response = await get(path);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (response.status !== 200) {
        warn(`${origin}${path} answered ${response.status}: not carried.`);
        return null;
      }
      const contentType = response.headers.get("content-type");
      if (!types.includes(mediaType(contentType))) {
        warn(
          `${origin}${path} served as ${JSON.stringify(contentType)}, ` +
            `expected ${types.join(" or ")}: not carried.`,
        );
        return null;
      }
      downloaded.set(path, bytes);
      return new TextDecoder().decode(bytes);
    } catch (error) {
      warn(`${origin}${path} failed (${describeError(error)}): not carried.`);
      return null;
    }
  };

  const served = await collectServedAssets(pages, origin, load, MAX_CARRIED_ASSETS, deadline);
  if (served.truncated) {
    warn(
      deadline.aborted
        ? `Stopped after the ${limits.budgetMs / 1000} s budget: the rest is not carried.`
        : `Stopped after ${MAX_CARRIED_ASSETS} assets: the rest is not carried.`,
    );
  }
  const plan = planCarry(served.assets, existing);
  for (const path of plan.refused) warn(`${path} is not a plain /_astro/ file: not carried.`);
  console.log(
    `${origin} references ${served.assets.length} /_astro/ file(s): ` +
      `${plan.present.length} already in this build, ${plan.write.length} to carry.`,
  );

  let carried = 0;
  for (const path of plan.write) {
    const name = assetFileName(path) ?? "";
    const bytes = downloaded.get(path);
    if (bytes === undefined) continue;
    if (dryRun) {
      console.log(`  would carry ${path}`);
      carried += 1;
      continue;
    }
    try {
      // `wx`: an existing file is never overwritten.
      await writeFile(resolve(assetsDir, name), bytes, { flag: "wx" });
      console.log(`  carried ${path}`);
      carried += 1;
    } catch (error) {
      warn(`${path} not written (${describeError(error)}).`);
    }
  }
  console.log(
    dryRun
      ? `Dry run: would carry ${carried} asset(s) into ${assetsDir}.`
      : `Carried ${carried} asset(s) into ${assetsDir}.`,
  );
  return 0;
}

export async function main(
  argv: readonly string[],
  limits: CarryLimits = CARRY_LIMITS,
): Promise<number> {
  const command = parseCarryArgs(argv);
  if (command.kind === "error") {
    console.error(`${command.message}\n${USAGE}`);
    return 2;
  }
  return run(command.origin, command.clientDir, command.dryRun, limits);
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
