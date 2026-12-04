import { mkdir, readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type {
  InvalidRegistryHistory,
  NormalizedRegistryRecord,
} from "../domain/registry-record.js";
import {
  crossRegisterListings,
  withPublishedObservations,
} from "../domain/registry-observation.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import type { SourceBuildResult } from "../domain/source-result.js";
import { fromRoot } from "../infrastructure/filesystem/paths.js";
import { isDiscoveryFailedCode, TII_REGISTER_DATE_KEY } from "../domain/source-discovery.js";
import { currentDetections } from "./invalid-record-history.js";

const execFileAsync = promisify(execFile);

export interface RegistryDiff {
  previous: number;
  current: number;
  added: NormalizedRegistryRecord[];
  updated: NormalizedRegistryRecord[];
  removed: NormalizedRegistryRecord[];
  unchanged: number;
}

export async function diffAgainstGit(
  sources: SourceDefinition[],
  sourceId?: string,
): Promise<RegistryDiff> {
  // Both sides carry the observation block, derived where it was published
  // without one, so its absence never reads as an update.
  const current = filter(withPublishedObservations(await readCurrent(), sources), sourceId);
  const previous = filter(withPublishedObservations(await readFromGit(), sources), sourceId);
  return diffRecords(previous, current);
}

export function diffRecords(
  previous: NormalizedRegistryRecord[],
  current: NormalizedRegistryRecord[],
): RegistryDiff {
  const previousByKey = new Map(previous.map((record) => [record.key, record]));
  const currentByKey = new Map(current.map((record) => [record.key, record]));
  const added = current.filter((record) => !previousByKey.has(record.key));
  const removed = previous.filter((record) => !currentByKey.has(record.key));
  const updated = current.filter((record) => {
    const old = previousByKey.get(record.key);
    return old && JSON.stringify(stableRecord(old)) !== JSON.stringify(stableRecord(record));
  });
  return {
    previous: previous.length,
    current: current.length,
    added,
    updated,
    removed,
    unchanged: current.length - added.length - updated.length,
  };
}

// GitHub caps issue/PR bodies at 65,536 characters. Stay safely under it so the
// automation can use the PR-body report directly with `gh pr create/edit --body-file`.
const PR_BODY_MAX_CHARS = 60_000;
const REPORT_HEADING = "# Registry Change Summary";

/**
 * What the run found worth a look, across every source: the values it could not
 * read, as the history records them, and the cross-register listings the
 * published records hold.
 */
export interface RunFindings {
  rows: { registryId: string; sourceValue: string }[];
  crossRegisterListings: { registryId: string; sourceValue: string; countryCode: string }[];
}

/**
 * What a source published this run that is not one of its own assignments:
 * values it could not read, and other countries' identifiers it lists.
 */
export interface SourceFindings {
  unreadable: { sourceValue: string }[];
  crossRegisterListings: { sourceValue: string; countryCode: string }[];
}

const NO_FINDINGS: SourceFindings = { unreadable: [], crossRegisterListings: [] };

export function runFindings(
  records: NormalizedRegistryRecord[],
  history: InvalidRegistryHistory,
  sources: SourceDefinition[],
): RunFindings {
  return {
    rows: currentDetections(history).rows,
    crossRegisterListings: crossRegisterListings(records, sources),
  };
}

/** The published edition of a register: its date and the file(s) it came from. */
export interface RegistryEdition {
  date: string | null;
  urls: string[];
}

export interface EditionChange {
  previous: RegistryEdition;
  current: RegistryEdition;
}

/**
 * The record metadata keys that date a register edition. Only the Irish
 * register publishes one, and a new edition otherwise only shows as every
 * record "updated".
 */
const EDITION_DATE_KEYS = [TII_REGISTER_DATE_KEY];

/**
 * The change of edition between the published and the new records, or null
 * when it is the same edition or the source's records carry no edition date.
 */
export function editionChange(
  previous: readonly NormalizedRegistryRecord[],
  current: readonly NormalizedRegistryRecord[],
): EditionChange | null {
  const before = registryEdition(previous);
  const after = registryEdition(current);
  if (before.date === null && after.date === null) return null;
  if (before.date === after.date && before.urls.join() === after.urls.join()) return null;
  return { previous: before, current: after };
}

// Inactive records keep the URL and date of the edition that last listed them.
function registryEdition(records: readonly NormalizedRegistryRecord[]): RegistryEdition {
  const active = records.filter((record) => record.status === "ACTIVE");
  let date: string | null = null;
  for (const record of active) {
    for (const key of EDITION_DATE_KEYS) {
      const value = record.metadata[key];
      // ISO dates compare in calendar order as strings.
      if (typeof value === "string" && (date === null || value > date)) date = value;
    }
  }
  return { date, urls: [...new Set(active.map((record) => record.source.sourceUrl))].toSorted() };
}

export interface ChangeReportEntry {
  sourceId: string;
  diff: RegistryDiff;
  findings?: SourceFindings;
  edition?: EditionChange | null;
}

export interface SourceFailure {
  sourceId: string;
  error: string;
}

/** A source that fetched its descriptor URL because it could not find its current file. */
export interface DiscoveryFallback {
  sourceId: string;
  message: string;
}

/** The discovery fallbacks the connectors reported, as discovery-failed warnings. */
export function discoveryFallbacks(results: readonly SourceBuildResult[]): DiscoveryFallback[] {
  return results.flatMap((result) =>
    result.warnings
      .filter((warning) => isDiscoveryFailedCode(warning.code))
      .map((warning) => ({ sourceId: result.sourceId, message: warning.message })),
  );
}

export interface RenderedChangeReport {
  /** Full report: per-source counts plus the record-level tables. */
  full: string;
  /** PR-body report: counts only, no record-level tables, capped to GitHub's body limit. */
  prBody: string;
}

export async function writeChangeReport(
  sources: SourceDefinition[],
  sourceIds: string[],
  failures: SourceFailure[] = [],
  findings: RunFindings = { rows: [], crossRegisterListings: [] },
  fallbacks: DiscoveryFallback[] = [],
) {
  const unreadableBySource = Map.groupBy(findings.rows, (row) => row.registryId);
  const listingsBySource = Map.groupBy(findings.crossRegisterListings, (row) => row.registryId);
  await mkdir(fromRoot("build"), { recursive: true });
  // The registry weighs several megabytes and reading it from git spawns a
  // subprocess: load both sides once and diff each source from memory.
  // Both sides carry the observation block, derived where it was published
  // without one, so its absence never reads as an update.
  const current = groupBySource(withPublishedObservations(await readCurrent(), sources));
  const previous = groupBySource(withPublishedObservations(await readFromGit(), sources));
  const entries: ChangeReportEntry[] = sourceIds.map((sourceId) => ({
    sourceId,
    diff: diffRecords(previous.get(sourceId) ?? [], current.get(sourceId) ?? []),
    edition: editionChange(previous.get(sourceId) ?? [], current.get(sourceId) ?? []),
    findings: {
      unreadable: unreadableBySource.get(sourceId) ?? [],
      crossRegisterListings: listingsBySource.get(sourceId) ?? [],
    },
  }));
  const { full, prBody } = renderChangeReports(entries, failures, fallbacks);
  await writeFile(fromRoot("build", "change-summary.md"), full);
  await writeFile(fromRoot("build", "change-summary-pr.md"), prBody);
}

export function renderChangeReports(
  entries: ChangeReportEntry[],
  failures: SourceFailure[] = [],
  fallbacks: DiscoveryFallback[] = [],
): RenderedChangeReport {
  const fullSections = [];
  const summarySections = [];
  // Failures lead both reports: a source that kept its previous records shows no
  // change at all, so nothing below would reveal that it is not being updated.
  if (failures.length > 0) {
    const section = `${renderFailureSection(failures)}\n`;
    fullSections.push(section);
    summarySections.push(section);
  }
  // A fallback fetched a file nobody checked was current: an older edition is
  // refused, but a same-date or unreadable one is not, so it needs a look.
  if (fallbacks.length > 0) {
    const section = `${renderFallbackSection(fallbacks)}\n`;
    fullSections.push(section);
    summarySections.push(section);
  }
  for (const { sourceId, diff, findings = NO_FINDINGS, edition = null } of entries) {
    const summary = renderSummarySection(sourceId, diff, findings, edition);
    fullSections.push(`${summary}\n\n${renderDetailsSection(diff, findings)}\n`);
    summarySections.push(`${summary}\n`);
  }
  return {
    full: `${REPORT_HEADING}\n\n${fullSections.join("\n")}`,
    prBody: truncateForPrBody(`${REPORT_HEADING}\n\n${summarySections.join("\n")}`),
  };
}

function renderFailureSection(failures: SourceFailure[]) {
  return `## Failed sources

These sources kept the records they were last published with. Investigate before
treating their data as current.

| Source | Error |
| --- | --- |
${failures.map((failure) => `| ${failure.sourceId} | ${failure.error} |`).join("\n")}`;
}

function renderFallbackSection(fallbacks: DiscoveryFallback[]) {
  return `## Discovery fallbacks

These sources could not find their current file and fetched the URL of their
descriptor instead. Check that it is still the latest edition.

| Source | Warning |
| --- | --- |
${fallbacks.map((fallback) => `| ${fallback.sourceId} | ${fallback.message} |`).join("\n")}`;
}

function renderEdition(edition: RegistryEdition) {
  return `${edition.date ?? "undated"} (${edition.urls.join(", ") || "no records"})`;
}

function renderSummarySection(
  sourceId: string,
  diff: RegistryDiff,
  findings: SourceFindings,
  edition: EditionChange | null,
) {
  const editionLine = edition
    ? `- Edition: ${renderEdition(edition.previous)} -> ${renderEdition(edition.current)}\n`
    : "";
  return `## ${sourceId}

${editionLine}- Previous records: ${diff.previous}
- Current records: ${diff.current}
- Added: ${diff.added.length}
- Updated: ${diff.updated.length}
- Removed: ${diff.removed.length}
- Unchanged: ${diff.unchanged}
- Unreadable values: ${findings.unreadable.length}
- Cross-register listings: ${findings.crossRegisterListings.length}`;
}

function renderDetailsSection(diff: RegistryDiff, findings: SourceFindings) {
  return `<details>
<summary>Record-level changes</summary>

| Change | Key | Note |
| --- | --- | --- |
${
  [
    ...diff.added.map((record) => `| Added | ${record.key} | n/a |`),
    ...diff.updated.map((record) => `| Updated | ${record.key} | n/a |`),
    ...diff.removed.map((record) => `| Removed | ${record.key} | no longer present in source |`),
    // The values the source published but the run could not use are listed
    // here too: they never became records, so no diff line would mention them.
    ...findings.unreadable.map((row) => `| Unreadable | ${row.sourceValue} | n/a |`),
    // Listings are records, but a diff line only shows the ones that changed.
    ...findings.crossRegisterListings.map(
      (row) => `| Cross-register listing | ${row.sourceValue} | ${row.countryCode} |`,
    ),
  ].join("\n") || "| None | n/a | n/a |"
}

</details>`;
}

function truncateForPrBody(body: string) {
  if (body.length <= PR_BODY_MAX_CHARS) {
    return body;
  }
  const note = "\n\n...truncated, see `build/change-summary.md` for the full report.";
  return `${body.slice(0, PR_BODY_MAX_CHARS - note.length)}${note}`;
}

async function readCurrent(): Promise<NormalizedRegistryRecord[]> {
  try {
    return JSON.parse(
      await readFile(fromRoot("data", "registry.json"), "utf8"),
    ) as NormalizedRegistryRecord[];
  } catch {
    return [];
  }
}

async function readFromGit(): Promise<NormalizedRegistryRecord[]> {
  try {
    const { stdout } = await execFileAsync("git", ["show", "HEAD:data/registry.json"], {
      cwd: fromRoot(),
      // registry.json is several MB. With the default 1 MB maxBuffer the git output
      // overflows, the call rejects, and the previous snapshot reads as empty - making
      // every record look "Added". Allow plenty of room for the committed registry.
      maxBuffer: 512 * 1024 * 1024,
    });
    return JSON.parse(stdout) as NormalizedRegistryRecord[];
  } catch (error) {
    // Only tolerate the legitimate "no committed registry yet" case (first run, or the
    // file not present at HEAD). Anything else (maxBuffer overflow, malformed JSON) must
    // surface rather than silently degrade the diff into an all-"Added" report.
    if (isMissingFromGit(error)) {
      return [];
    }
    throw error;
  }
}

function isMissingFromGit(error: unknown): boolean {
  const stderr = (error as { stderr?: string } | null)?.stderr ?? "";
  return /does not exist|exists on disk, but not in|unknown revision|ambiguous argument/i.test(
    stderr,
  );
}

function groupBySource(records: NormalizedRegistryRecord[]) {
  return Map.groupBy(records, (record) => record.source.registryId);
}

function filter(records: NormalizedRegistryRecord[], sourceId?: string) {
  return sourceId ? records.filter((record) => record.source.registryId === sourceId) : records;
}

// The `issuing` block is derived on every build, and committed records may
// predate it: neither its arrival nor its recomputation is a record update.
// Nor is `source.observation.status`: the status policy only records the
// ACTIVE it rewrote, which `metadata.statusPolicy` already says. The published
// `status` stays compared, so a rewrite that starts or stops is an update.
function stableRecord(record: NormalizedRegistryRecord) {
  const { observation } = record.source;
  return {
    ...record,
    issuing: undefined,
    source: {
      ...record.source,
      observation: observation && {
        kind: observation.kind,
        observingJurisdiction: observation.observingJurisdiction,
      },
      firstSeenAt: "",
      lastSeenAt: "",
      retrievedAt: "",
    },
  };
}
