// Decides whether the API deploy imports the dataset into D1 (#179). The
// import rewrites every table, about 177k rows, so the deploy skips it when
// the active release already carries the import fingerprint of the bundle it
// built (`computeImportFingerprint`, packages/registry-import/src/bundle.ts).
//
// Runs after the migrations and reads the active release with one read-only
// query:
//   wrangler d1 execute open-idro-directory --remote --command "<SQL>" --json
// It fails closed: a missing or different fingerprint, no active release, or
// any read failure means import.
//
// Writes `import=true|false` and `reason=<why>` to `$GITHUB_OUTPUT` when set
// and prints the reason.
//
// usage: bun scripts/ci/import-scope.ts [--manifest <path>] [--force] [--local]

import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { argValue } from "./deploy-scope.js";
import { printed, type WranglerRunner, wranglerIn } from "./deployed-commit.js";

const DATABASE = "open-idro-directory";
const DEFAULT_MANIFEST = "build/cloudflare/manifest.json";

export const ACTIVE_FINGERPRINT_SQL =
  "SELECT r.import_fingerprint FROM active_dataset a " +
  "JOIN dataset_releases r ON r.id = a.dataset_release_id";

/** What D1 says about the active release's fingerprint. */
export type ActiveFingerprint =
  /** An active release; `null` when it was imported before the fingerprint existed. */
  | { readonly state: "found"; readonly fingerprint: string | null }
  /** No active release. */
  | { readonly state: "none" }
  /** Wrangler failed or printed something unexpected. */
  | { readonly state: "error"; readonly detail: string };

export interface ImportDecision {
  readonly import: boolean;
  readonly reason: string;
}

export function decideImport({
  bundleFingerprint,
  active,
  force,
}: {
  readonly bundleFingerprint: string;
  readonly active: ActiveFingerprint;
  readonly force: boolean;
}): ImportDecision {
  if (force) return { import: true, reason: "the import is forced" };
  switch (active.state) {
    case "error":
      return {
        import: true,
        reason: `the active release cannot be read (${active.detail}), importing to be safe`,
      };
    case "none":
      return { import: true, reason: "the database has no active release" };
    case "found":
      if (active.fingerprint === null) {
        return { import: true, reason: "the active release has no import fingerprint" };
      }
      return active.fingerprint === bundleFingerprint
        ? {
            import: false,
            reason: `the active release already holds this dataset (fingerprint ${bundleFingerprint})`,
          }
        : {
            import: true,
            reason: `the active release has fingerprint ${active.fingerprint}, the bundle ${bundleFingerprint}`,
          };
  }
}

/** Reads the output of `wrangler d1 execute --command <ACTIVE_FINGERPRINT_SQL> --json`. */
export function parseActiveFingerprint(output: string): ActiveFingerprint {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return { state: "error", detail: "wrangler d1 execute printed no JSON" };
  }
  if (!Array.isArray(value) || value.length !== 1) {
    return { state: "error", detail: "wrangler d1 execute printed no single statement result" };
  }
  const [statement] = value as Array<{ success?: unknown; results?: unknown }>;
  if (statement?.success !== true || !Array.isArray(statement.results)) {
    return { state: "error", detail: "the query did not succeed" };
  }
  const [row] = statement.results as Array<Record<string, unknown> | undefined>;
  if (row === undefined) return { state: "none" };
  const fingerprint = row.import_fingerprint;
  return typeof fingerprint === "string" || fingerprint === null
    ? { state: "found", fingerprint }
    : { state: "error", detail: "the query returned no import_fingerprint column" };
}

/** The first line explaining a failed `wrangler d1 execute`. */
function failureDetail(error: unknown): string {
  const lines = printed(error).split("\n");
  // With --json, Wrangler prints its error as JSON on stdout, which `printed`
  // puts after stderr: try each line that may open that object.
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith("{")) continue;
    try {
      const text = (JSON.parse(lines.slice(index).join("\n")) as { error?: { text?: unknown } })
        .error?.text;
      if (typeof text === "string") return text;
    } catch {
      // Not the JSON error Wrangler prints with --json.
    }
  }
  return lines.map((line) => line.trim()).find((line) => line !== "") ?? "unknown error";
}

/** The fingerprint of the active release, read from the remote database unless `local`. */
export function readActiveFingerprint(
  run: WranglerRunner,
  { local = false }: { readonly local?: boolean } = {},
): ActiveFingerprint {
  let output: string;
  try {
    output = run([
      "d1",
      "execute",
      DATABASE,
      local ? "--local" : "--remote",
      "--command",
      ACTIVE_FINGERPRINT_SQL,
    ]);
  } catch (error) {
    return { state: "error", detail: `wrangler d1 execute failed: ${failureDetail(error)}` };
  }
  return parseActiveFingerprint(output);
}

function bundleFingerprint(path: string): string | undefined {
  try {
    const value = (JSON.parse(readFileSync(path, "utf8")) as { importFingerprint?: unknown })
      .importFingerprint;
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function main(argv: readonly string[]): number {
  const manifest = resolve(process.cwd(), argValue(argv, "--manifest") ?? DEFAULT_MANIFEST);
  const fingerprint = bundleFingerprint(manifest);
  if (fingerprint === undefined) {
    console.log(`::error::${manifest} carries no import fingerprint: build the bundle first.`);
    return 1;
  }
  const active = readActiveFingerprint(wranglerIn(resolve(process.cwd(), "apps/api")), {
    local: argv.includes("--local"),
  });
  const decision = decideImport({
    bundleFingerprint: fingerprint,
    active,
    force: argv.includes("--force"),
  });
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `import=${decision.import}\nreason=${decision.reason}\n`);
  console.log(`${decision.import ? "Import" : "Skip the import"}: ${decision.reason}.`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
