import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  authorityLevelSchema,
  normalizedRegistryRecordSchema,
  knownObservationOf,
  nonIdrrObservationImportSnapshotSchema,
  parseDiscrepancyReport,
  type AuthorityLevel,
  type NormalizedRegistryRecord,
  type ObservationType,
  type RegistryRole,
  type RegistryStatus,
} from "../../registry-model/src/index.js";
import {
  API_SCHEMA_VERSION,
  IMPORTER_VERSION,
  type ConflictRow,
  type CountryStatsRow,
  type DatasetReleaseRow,
  type DiscrepancyRow,
  type ImportManifest,
  type AuthorityRow,
  type NonIdrrObservationRow,
  type NonIdrrObservationSnapshot,
  type ObservationRow,
  type PartyRoleRow,
  type PartyRow,
  type SourceRow,
} from "./types.js";
import { computeCountryStats, computeReleaseStats, type CountryRows } from "./stats.js";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const defaultDataDir = resolve(rootDir, "data");
const defaultOutputDir = resolve(rootDir, "build/cloudflare");
const deterministicImportTimestamp = "1970-01-01T00:00:00.000Z";

interface SourceSummary {
  id: string;
  name: string;
  authority: {
    id: string;
    name: string;
    level: AuthorityLevel;
    jurisdictions: string[];
    homepageUrl: string;
    notes?: string;
  };
  registry: {
    url: string;
    observationType: ObservationType;
    supportedRoles: string[];
    jurisdictions: string[];
  };
  publication: {
    connector: string;
    machineReadableUrl: string | null;
    refreshSchedule: string;
    enabled: boolean;
    verifiedAt: string | null;
  };
  official: boolean;
  reuse: {
    status: string;
    legalBasis: { name: string; url: string } | null;
    licence: { name: string; url: string } | null;
    attributionNotice: string | null;
    redistributionAllowed: boolean | null;
    notes: string | null;
  };
  health: {
    stale: boolean;
    recordCount: number;
    lastAttemptedRetrieval: string | null;
    lastSuccessfulRetrieval: string | null;
    checksum: string | null;
    freshness: string;
    latestErrorSummary: string | null;
  };
}

interface StatsSummary {
  generatedAt: string;
  totalRecords: number;
}

interface ConflictReport {
  generatedAt?: string;
  conflicts?: Array<{
    category: string;
    observationKey: string;
    officialKey?: string;
    sourceId: string;
    message: string;
  }>;
}

export interface ImportBundle {
  release: DatasetReleaseRow;
  authorities: AuthorityRow[];
  sources: SourceRow[];
  parties: PartyRow[];
  partyRoles: PartyRoleRow[];
  observations: ObservationRow[];
  conflicts: ConflictRow[];
  /** Kept apart from the registry rows above: see `toNonIdrrObservations`. */
  nonIdrrObservations: NonIdrrObservationRow[];
  /** The findings of the discrepancy report: see `toDiscrepancies`. */
  discrepancies: DiscrepancyRow[];
  /** Derived from the registry rows above: see `toCountryStatsRows`. */
  countryStats: CountryStatsRow[];
  manifest: ImportManifest;
}

/** The rows `toImportSql` writes: the bundle without its manifest. */
export type ImportRows = Omit<ImportBundle, "manifest">;

/** The commit a bundle is built at; read from `git` when not given. */
export interface BundleCommit {
  sha: string;
  ref: string;
}

/**
 * Builds the bundle from the generated datasets in `dataDir` (the
 * repository's `data/` by default; the browser suite passes its fixture).
 */
export async function buildImportBundle({
  dataDir = defaultDataDir,
  commit,
}: { dataDir?: string; commit?: BundleCommit } = {}) {
  const records = await readRegistryRecords(dataDir);
  const sources = (await readJson(resolve(dataDir, "sources.json"))) as SourceSummary[];
  const stats = (await readJson(resolve(dataDir, "stats.json"))) as StatsSummary;
  const conflictsReport = (await readOptionalJson(
    resolve(dataDir, "reports/non-idrr-conflicts.json"),
    { conflicts: [] },
  )) as ConflictReport;
  const rawObservationSnapshot = await readOptionalJson(
    resolve(dataDir, "reports/non-idrr-observations.json"),
    undefined,
  );
  // An absent snapshot imports no rows; a present one must be one the producer wrote.
  const observationSnapshot: Pick<NonIdrrObservationSnapshot, "sources" | "observations"> =
    rawObservationSnapshot === undefined
      ? { sources: [], observations: [] }
      : parseNonIdrrObservationSnapshot(rawObservationSnapshot);
  const rawDiscrepancyReport = await readOptionalJson(
    resolve(dataDir, "reports/discrepancies.json"),
    undefined,
  );
  const gitCommitSha = commit?.sha ?? git(["rev-parse", "HEAD"]);
  const gitRef = commit?.ref ?? git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const generatedAt = stats.generatedAt;
  const datasetChecksum = sha256(JSON.stringify(records));
  const datasetReleaseId = `${generatedAt.replace(/[-:.TZ]/g, "").slice(0, 14)}-${gitCommitSha.slice(0, 12)}`;
  const { observations, parties, partyRoles } = toRegistryRows(records, sources, datasetReleaseId);
  const authorityRows = toAuthorities(sources, datasetReleaseId);
  const sourceRows = toSources(sources, datasetReleaseId);
  const conflicts = toConflicts(conflictsReport, records, sources, datasetReleaseId);
  const nonIdrrObservations = toNonIdrrObservations(observationSnapshot, datasetReleaseId);
  // An absent report imports no rows; a present one must match the contract.
  const discrepancies =
    rawDiscrepancyReport === undefined
      ? []
      : toDiscrepancies(rawDiscrepancyReport, datasetReleaseId);
  const rows: ImportRows = {
    release: {
      id: datasetReleaseId,
      git_commit_sha: gitCommitSha,
      git_ref: gitRef,
      generated_at: generatedAt,
      imported_at: deterministicImportTimestamp,
      dataset_checksum: datasetChecksum,
      schema_version: API_SCHEMA_VERSION,
      record_count: records.length,
      source_count: sources.length,
      importer_version: IMPORTER_VERSION,
      import_fingerprint: "",
    },
    authorities: authorityRows,
    sources: sourceRows,
    parties,
    partyRoles,
    observations,
    conflicts,
    nonIdrrObservations,
    discrepancies,
    countryStats: toCountryStatsRows(
      { parties, partyRoles, observations, conflicts },
      datasetReleaseId,
    ),
  };
  const importFingerprint = computeImportFingerprint(rows);
  const release: DatasetReleaseRow = { ...rows.release, import_fingerprint: importFingerprint };
  const files = {
    "release.json": JSON.stringify(release, null, 2) + "\n",
    "authorities.ndjson": toNdjson(authorityRows),
    "sources.ndjson": toNdjson(sourceRows),
    "parties.ndjson": toNdjson(parties),
    "party-roles.ndjson": toNdjson(partyRoles),
    "observations.ndjson": toNdjson(observations),
    "conflicts.ndjson": toNdjson(conflicts),
    "non-idrr-observations.ndjson": toNdjson(nonIdrrObservations),
    "discrepancies.ndjson": toNdjson(discrepancies),
    "country-stats.ndjson": toNdjson(rows.countryStats),
  };
  const manifest: ImportManifest = {
    schemaVersion: API_SCHEMA_VERSION,
    gitCommitSha,
    gitRef,
    generatedAt,
    datasetReleaseId,
    datasetChecksum,
    importFingerprint,
    importerVersion: IMPORTER_VERSION,
    files: Object.fromEntries(
      Object.entries(files).map(([fileName, body]) => [
        fileName,
        { sha256: sha256(body), rows: fileName.endsWith(".json") ? 1 : countNdjsonRows(body) },
      ]),
    ),
    recordCount: records.length,
    sourceCount: sources.length,
  };
  return { ...rows, release, manifest };
}

/**
 * The release identity a fingerprint leaves out: it changes with each commit
 * even when the imported data does not.
 */
const NEUTRAL_RELEASE_IDENTITY = {
  id: "release",
  git_commit_sha: "commit",
  import_fingerprint: "fingerprint",
} as const;

/**
 * A sha256 of everything the import writes, except the release identity: the
 * release id (on the release row, on every row through `dataset_release_id`
 * and in `active_dataset`), its commit and the fingerprint itself. It hashes
 * the import SQL rendered with neutral values for those, so the importer and
 * schema versions, the statistics and any table `toImportSql` writes count.
 * The deploy skips the import when the active release carries the same
 * fingerprint (#179).
 */
export function computeImportFingerprint(rows: ImportRows) {
  const neutral = Object.fromEntries(
    Object.entries(rows).map(([name, value]) => [
      name,
      Array.isArray(value)
        ? value.map((row: object) =>
            "dataset_release_id" in row
              ? { ...row, dataset_release_id: NEUTRAL_RELEASE_IDENTITY.id }
              : row,
          )
        : value,
    ]),
  ) as unknown as ImportRows;
  return sha256(
    toImportSql({ ...neutral, release: { ...rows.release, ...NEUTRAL_RELEASE_IDENTITY } }),
  );
}

/** Writes the bundle to `outputDir`, `build/cloudflare` by default. */
export async function writeImportBundle(
  bundle?: ImportBundle,
  { outputDir = defaultOutputDir }: { outputDir?: string } = {},
) {
  bundle ??= await buildImportBundle();
  await mkdir(outputDir, { recursive: true });
  const files = new Map<string, string>([
    ["release.json", JSON.stringify(bundle.release, null, 2) + "\n"],
    ["authorities.ndjson", toNdjson(bundle.authorities)],
    ["sources.ndjson", toNdjson(bundle.sources)],
    ["parties.ndjson", toNdjson(bundle.parties)],
    ["party-roles.ndjson", toNdjson(bundle.partyRoles)],
    ["observations.ndjson", toNdjson(bundle.observations)],
    ["conflicts.ndjson", toNdjson(bundle.conflicts)],
    ["non-idrr-observations.ndjson", toNdjson(bundle.nonIdrrObservations)],
    ["discrepancies.ndjson", toNdjson(bundle.discrepancies)],
    ["country-stats.ndjson", toNdjson(bundle.countryStats)],
    ["manifest.json", JSON.stringify(bundle.manifest, null, 2) + "\n"],
  ]);
  const checksums = [...files.entries()]
    .map(([fileName, body]) => `${sha256(body)}  ${fileName}`)
    .sort()
    .join("\n");
  files.set("checksums.sha256", `${checksums}\n`);
  files.set("import.sql", toImportSql(bundle));
  await Promise.all(
    [...files.entries()].map(([fileName, body]) => writeFile(resolve(outputDir, fileName), body)),
  );
  return bundle.manifest;
}

export async function verifyImportBundle() {
  const manifest = (await readJson("build/cloudflare/manifest.json")) as ImportManifest;
  for (const [fileName, descriptor] of Object.entries(manifest.files)) {
    const body = await readFile(resolve(defaultOutputDir, fileName), "utf8");
    if (sha256(body) !== descriptor.sha256) throw new Error(`Checksum mismatch for ${fileName}`);
    if (countRows(fileName, body) !== descriptor.rows)
      throw new Error(`Row count mismatch for ${fileName}`);
  }
  return manifest;
}

async function readRegistryRecords(dataDir: string) {
  const rawRecords = (await readJson(resolve(dataDir, "registry.json"))) as unknown[];
  return rawRecords.map((record) => normalizedRegistryRecordSchema.parse(record));
}

/**
 * The observation, party and party-role rows of `records`. Records published
 * before the observation and issuing blocks existed are accepted: the kind is
 * derived from the source, the confirmation stays NULL.
 */
export function toRegistryRows(
  records: NormalizedRegistryRecord[],
  sources: SourceSummary[],
  datasetReleaseId: string,
) {
  const observations = toObservations(records, sources, datasetReleaseId);
  return {
    observations,
    parties: toParties(records, observations, datasetReleaseId),
    partyRoles: toPartyRoles(records, observations, datasetReleaseId),
  };
}

export function toObservations(
  records: NormalizedRegistryRecord[],
  sources: SourceSummary[],
  datasetReleaseId: string,
) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  return records
    .map<ObservationRow>((record) => {
      const source = byId.get(record.source.registryId);
      // An assignment carries the level and observation type its source
      // declares; a listing of another country's identifier is secondary
      // whatever the source claims for itself. A record of a register
      // `sources.json` does not describe has no kind to derive, so it falls
      // back on its own `official` flag.
      const observation = knownObservationOf(record, source);
      const assignment = observation ? observation.kind === "ASSIGNMENT" : record.source.official;
      const authorityLevel: AuthorityLevel = assignment
        ? (source?.authority.level ?? "AUTHORITATIVE")
        : "SECONDARY";
      const observationType: ObservationType = assignment
        ? (source?.registry.observationType ?? "OFFICIAL_ASSIGNMENT")
        : "OFFICIAL_DIRECTORY_ENTRY";
      return {
        key: record.key,
        party_key: partyKey(record.countryCode, record.partyId),
        source_id: record.source.registryId,
        scheme: schemeForRole(record.role),
        country_code: record.countryCode,
        party_id: record.partyId,
        emobility_id: record.eMobilityId,
        role: record.role,
        status: record.status,
        organization_name: record.organization.name,
        legal_name: record.organization.legalName,
        website: record.organization.website,
        source_record_id: record.source.sourceRecordId,
        source_value: record.source.sourceValue,
        source_url: record.source.sourceUrl,
        authority_level: authorityLevel,
        observation_type: observationType,
        first_seen_at: record.source.firstSeenAt,
        last_seen_at: record.source.lastSeenAt,
        retrieved_at: record.source.retrievedAt,
        metadata_json: stableJson(record.metadata),
        raw_record_checksum:
          typeof record.metadata.rawSnapshotChecksum === "string"
            ? record.metadata.rawSnapshotChecksum
            : null,
        observation_kind: observation?.kind ?? null,
        observing_jurisdiction: observation?.observingJurisdiction ?? null,
        // Read from the record, not from the derived observation: only the
        // status policy sets it, on the records it rewrote.
        upstream_status: record.source.observation?.status ?? null,
        dataset_release_id: datasetReleaseId,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

function toParties(
  records: NormalizedRegistryRecord[],
  observations: ObservationRow[],
  datasetReleaseId: string,
) {
  const kindByKey = new Map(observations.map((row) => [row.key, row.observation_kind]));
  const recordsByParty = groupBy(records, (record) => partyKey(record.countryCode, record.partyId));
  const observationsByParty = groupBy(observations, (observation) => observation.party_key);
  return [...recordsByParty.entries()]
    .map<PartyRow>(([key, partyRecords]) => {
      const selected = selectPreferredRecord(partyRecords, kindByKey);
      const partyObservations = observationsByParty.get(key) ?? [];
      return {
        key,
        country_code: selected.countryCode,
        party_id: selected.partyId,
        emobility_id: selected.eMobilityId,
        preferred_name: selected.organization.name,
        legal_name: selected.organization.legalName,
        website: selected.organization.website,
        consolidated_status: derivePartyStatus(partyRecords),
        highest_authority_level: highestAuthorityLevel(partyObservations),
        role_count: new Set(partyRecords.map((record) => record.role)).size,
        observation_count: partyObservations.length,
        has_conflict: 0,
        first_seen_at: minIso(partyRecords.map((record) => record.source.firstSeenAt)),
        last_seen_at: maxIso(partyRecords.map((record) => record.source.lastSeenAt)),
        normalized_name: normalizeSearchText(selected.organization.name),
        normalized_legal_name: normalizeSearchText(selected.organization.legalName),
        dataset_release_id: datasetReleaseId,
      };
    })
    .sort(
      (a, b) =>
        a.country_code.localeCompare(b.country_code) || a.party_id.localeCompare(b.party_id),
    );
}

function toPartyRoles(
  records: NormalizedRegistryRecord[],
  observations: ObservationRow[],
  datasetReleaseId: string,
) {
  const recordsByRole = groupBy(
    records,
    (record) => `${partyKey(record.countryCode, record.partyId)}:${record.role}`,
  );
  const observationsByRole = groupBy(
    observations,
    (observation) => `${observation.party_key}:${observation.role}`,
  );
  return [...recordsByRole.entries()]
    .map<PartyRoleRow>(([key, roleRecords]) => {
      const [role] = key.split(":").slice(-1) as [RegistryRole];
      // Every record of an identifier and role carries the same issuing block,
      // so any of them answers; none does in a dataset published before it.
      const issuing = roleRecords.find((record) => record.issuing)?.issuing;
      return {
        party_key: key.slice(0, -role.length - 1),
        role,
        consolidated_status: derivePartyStatus(roleRecords),
        highest_authority_level: highestAuthorityLevel(observationsByRole.get(key) ?? []),
        observation_count: observationsByRole.get(key)?.length ?? 0,
        // The issuing confirmation says nothing about conflicts between
        // registers: #31 owns them, so the flag keeps its former value.
        has_conflict: 0,
        issuing_confirmation: issuing?.confirmation ?? null,
        issuing_confirmed_by_json: issuing ? stableJson(issuing.confirmedBy) : null,
        // Present only on a CONFIRMED block, and only since #129.
        issuing_confirmed_at: issuing?.confirmedAt ?? null,
        issuing_confirming_health: issuing?.confirmingHealth ?? null,
        dataset_release_id: datasetReleaseId,
      };
    })
    .sort((a, b) => a.party_key.localeCompare(b.party_key) || a.role.localeCompare(b.role));
}

function toAuthorities(sources: SourceSummary[], datasetReleaseId: string) {
  const byId = new Map<string, AuthorityRow>();
  for (const source of sources) {
    const { authority } = source;
    byId.set(authority.id, {
      id: authority.id,
      name: authority.name,
      level: authority.level,
      jurisdictions_json: stableJson(authority.jurisdictions),
      homepage_url: authority.homepageUrl,
      notes: authority.notes ?? null,
      dataset_release_id: datasetReleaseId,
    });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function toSources(sources: SourceSummary[], datasetReleaseId: string) {
  return sources
    .map<SourceRow>((source) => ({
      id: source.id,
      name: source.name,
      authority_id: source.authority.id,
      authority_name: source.authority.name,
      authority_level: source.authority.level,
      observation_type: source.registry.observationType,
      official: source.official ? 1 : 0,
      homepage_url: source.authority.homepageUrl,
      registry_url: source.registry.url,
      machine_readable_url: source.publication.machineReadableUrl,
      verified_at: source.publication.verifiedAt,
      jurisdictions_json: stableJson(source.registry.jurisdictions),
      supported_roles_json: stableJson(source.registry.supportedRoles),
      reuse_status: source.reuse.status,
      reuse_legal_basis_name: source.reuse.legalBasis?.name ?? null,
      reuse_legal_basis_url: source.reuse.legalBasis?.url ?? null,
      reuse_licence_name: source.reuse.licence?.name ?? null,
      reuse_licence_url: source.reuse.licence?.url ?? null,
      reuse_attribution_notice: source.reuse.attributionNotice,
      reuse_redistribution_allowed:
        source.reuse.redistributionAllowed === null
          ? null
          : source.reuse.redistributionAllowed
            ? 1
            : 0,
      reuse_notes: source.reuse.notes,
      // A disabled source is never retrieved, so it is always flagged stale too;
      // disabled is the more accurate status.
      health_status: !source.publication.enabled
        ? "disabled"
        : source.health.stale
          ? "stale"
          : "current",
      record_count: source.health.recordCount,
      last_attempted_at: source.health.lastAttemptedRetrieval,
      last_successful_at: source.health.lastSuccessfulRetrieval,
      last_changed_at: null,
      freshness_status: source.health.freshness,
      latest_error_summary: source.health.latestErrorSummary,
      source_checksum: source.health.checksum,
      dataset_release_id: datasetReleaseId,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function toConflicts(
  report: ConflictReport,
  records: NormalizedRegistryRecord[],
  sources: SourceSummary[],
  datasetReleaseId: string,
) {
  const byKey = new Map(records.map((record) => [record.key, record]));
  // Observation sources (the TII DXP) stay out of sources.json, and so out of
  // D1's sources: their conflicts stay in data/reports/, and their observations
  // go to non_idrr_observations (toNonIdrrObservations). One observation
  // can also raise several conflicts, which would collide on conflicts.key.
  const registrySourceIds = new Set(sources.map((source) => source.id));
  return (report.conflicts ?? [])
    .flatMap<ConflictRow>((conflict) => {
      if (!registrySourceIds.has(conflict.sourceId)) return [];
      const official = conflict.officialKey ? byKey.get(conflict.officialKey) : null;
      if (!official) return [];
      return [
        {
          key: conflict.observationKey,
          party_key: partyKey(official.countryCode, official.partyId),
          role: official.role,
          conflict_type: conflict.category,
          severity: conflict.category.includes("MISMATCH") ? "HIGH" : "MEDIUM",
          summary: conflict.message,
          details_json: stableJson(conflict),
          source_ids_json: stableJson([official.source.registryId, conflict.sourceId].sort()),
          detected_at: report.generatedAt ?? deterministicImportTimestamp,
          dataset_release_id: datasetReleaseId,
        },
      ];
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * The rows of the observation sources' snapshot (#184): complementary
 * evidence, never merged into the registry rows. An observation source has no
 * row in `sources`, so each row carries the licence and attribution of its
 * snapshot source entry; an observation whose source has no entry throws.
 */
export function toNonIdrrObservations(
  snapshot: Pick<NonIdrrObservationSnapshot, "sources" | "observations">,
  datasetReleaseId: string,
) {
  const sourceById = new Map(snapshot.sources.map((source) => [source.sourceId, source]));
  return snapshot.observations
    .map<NonIdrrObservationRow>((observation) => {
      const source = sourceById.get(observation.source.sourceId);
      if (!source) {
        throw new Error(
          `Non-IDRR observation ${observation.key} names source ` +
            `${observation.source.sourceId}, which the snapshot does not describe`,
        );
      }
      return {
        key: observation.key,
        dataset_release_id: datasetReleaseId,
        party_key:
          observation.countryCode === null
            ? null
            : partyKey(observation.countryCode, observation.partyId),
        scheme: observation.scheme,
        country_code: observation.countryCode,
        party_id: observation.partyId,
        normalized_value: observation.normalizedValue,
        role: observation.role,
        status: observation.status,
        organization_name: observation.organization.name,
        organization_legal_name: observation.organization.legalName,
        organization_website: observation.organization.website,
        source_id: observation.source.sourceId,
        source_name: source.name,
        authority_level: observation.source.authorityLevel,
        observation_type: observation.source.observationType,
        source_record_id: observation.source.sourceRecordId,
        source_value: observation.source.sourceValue,
        source_url: observation.source.sourceUrl,
        evidence_url: observation.source.evidenceUrl,
        first_seen_at: observation.source.firstSeenAt,
        last_seen_at: observation.source.lastSeenAt,
        last_observed_at: observation.source.retrievedAt,
        carried_over: observation.carriedOver ? 1 : 0,
        confidence: observation.confidence.score,
        licence: source.licence,
        licence_url: source.licenceUrl,
        attribution_notice: source.attributionNotice,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * The width of a discrepancy key: the zero-padded ordinal orders as text, in
 * `ORDER BY key` and in the API cursor, only while it fits this many digits.
 */
export const DISCREPANCY_KEY_WIDTH = 6;

/** The report's shape as far as `toDiscrepancies` reads the raw evidence. */
interface RawDiscrepancyReport {
  countries: Array<{ pairs: Array<{ findings: Array<{ evidence: unknown[] }> }> }>;
}

/** A report's findings in report order: countries, then pairs, then findings. */
function findingsInOrder<Finding>(report: {
  countries: Array<{ pairs: Array<{ findings: Finding[] }> }>;
}): Finding[] {
  return report.countries.flatMap((country) => country.pairs.flatMap((pair) => pair.findings));
}

/**
 * The rows of `data/reports/discrepancies.json` (#120), validated against the
 * import contract first. Keys are the findings' zero-padded ordinals in report
 * order (countries, then pairs, then findings): the report has no natural
 * key. Severity is upper-cased; every other value is the report's. The
 * evidence is stored from the raw file, not from the parsed contract: zod
 * moves a loose object's unknown keys after the known ones, so the parsed
 * copy would reorder each entry's keys.
 */
export function toDiscrepancies(rawReport: unknown, datasetReleaseId: string): DiscrepancyRow[] {
  const findings = findingsInOrder(parseDiscrepancyReport(rawReport));
  const rawFindings = findingsInOrder(rawReport as RawDiscrepancyReport);
  if (findings.length >= 10 ** DISCREPANCY_KEY_WIDTH) {
    throw new Error(
      `Discrepancy report holds ${findings.length} findings; ` +
        `${DISCREPANCY_KEY_WIDTH}-digit keys order at most ${10 ** DISCREPANCY_KEY_WIDTH - 1}.`,
    );
  }
  return findings.map((finding, index) => {
    const { identifier } = finding;
    return {
      key: String(index + 1).padStart(DISCREPANCY_KEY_WIDTH, "0"),
      dataset_release_id: datasetReleaseId,
      party_key: identifier ? partyKey(identifier.countryCode, identifier.partyId) : null,
      country_code: finding.countryCode,
      party_id: identifier?.partyId ?? null,
      role: identifier?.role ?? null,
      e_mobility_id: identifier?.eMobilityId ?? null,
      category: finding.category,
      severity: finding.severity.toUpperCase() as DiscrepancyRow["severity"],
      confidence: finding.confidence,
      issuing_registry_id: finding.issuingRegistryId,
      observed_registry_id: finding.observedRegistryId,
      issuing_confirmation: finding.issuingConfirmation,
      reason: finding.reason ?? null,
      summary: finding.summary,
      evidence_json: JSON.stringify(rawFindings[index]!.evidence),
    };
  });
}

/**
 * The `country_stats` rows of the registry rows: one per country a party, an
 * observation or a conflict key names, each the JSON of what the API's
 * per-country aggregations answer (`computeCountryStats`).
 */
export function toCountryStatsRows(rows: CountryRows, datasetReleaseId: string) {
  return [...computeCountryStats(rows)].map(([countryCode, stats]): CountryStatsRow => ({
    dataset_release_id: datasetReleaseId,
    country_code: countryCode,
    stats_json: JSON.stringify(stats),
  }));
}

export function toImportSql(bundle: ImportRows) {
  const statements = [
    "DELETE FROM active_dataset;",
    "DELETE FROM conflicts;",
    "DELETE FROM non_idrr_observations;",
    "DELETE FROM discrepancies;",
    "DELETE FROM observations;",
    "DELETE FROM party_roles;",
    "DELETE FROM parties;",
    "DELETE FROM sources;",
    "DELETE FROM authorities;",
    "DELETE FROM country_stats;",
    "DELETE FROM dataset_releases;",
    // The statistics of /api/v1/stats ride on the release row: no extra row
    // written, and the API reads them with the active release (#174). The
    // marker tells the API this release's country_stats rows are complete,
    // so a country with no row has zero statistics (#175).
    ...insertMany("dataset_releases", [
      {
        ...bundle.release,
        stats_json: JSON.stringify(computeReleaseStats(bundle)),
        has_country_stats: 1,
      },
    ]),
    ...insertMany("authorities", bundle.authorities),
    ...insertMany("sources", bundle.sources),
    ...insertMany("parties", bundle.parties),
    ...insertMany("party_roles", bundle.partyRoles),
    ...insertMany("observations", bundle.observations),
    ...insertMany("conflicts", bundle.conflicts),
    ...insertMany("non_idrr_observations", bundle.nonIdrrObservations),
    ...insertMany("discrepancies", bundle.discrepancies),
    ...insertMany("country_stats", bundle.countryStats),
    "INSERT INTO active_dataset (singleton, dataset_release_id) VALUES (1, " +
      sqlValue(bundle.release.id) +
      ") ON CONFLICT(singleton) DO UPDATE SET dataset_release_id = excluded.dataset_release_id;",
  ];
  return `${statements.join("\n")}\n`;
}

function insertMany<T extends object>(table: string, rows: T[]) {
  if (rows.length === 0) return [];
  const columns = Object.keys(rows[0] ?? {}) as Array<keyof T>;
  const chunks: string[] = [];
  for (let index = 0; index < rows.length; index += 50) {
    const chunk = rows.slice(index, index + 50);
    chunks.push(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES\n${chunk
        .map(
          (row) => `(${columns.map((column) => sqlValue(toSqlPrimitive(row[column]))).join(", ")})`,
        )
        .join(",\n")};`,
    );
  }
  return chunks;
}

function sqlValue(value: string | number | boolean | null | undefined) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${value.replaceAll("'", "''")}'`;
}

function toSqlPrimitive(value: unknown): string | number | boolean | null {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  throw new Error(`Unsupported SQL value: ${JSON.stringify(value)}`);
}

// An assignment by the issuing register names the party before any listing by
// another register, however recent the listing is.
function selectPreferredRecord(
  records: NormalizedRegistryRecord[],
  kindByKey: Map<string, ObservationRow["observation_kind"]>,
) {
  const assignmentRank = (record: NormalizedRegistryRecord) =>
    kindByKey.get(record.key) === "ASSIGNMENT" ? 1 : 0;
  return [...records].sort(
    (a, b) =>
      assignmentRank(b) - assignmentRank(a) ||
      statusRank(b.status) - statusRank(a.status) ||
      b.source.retrievedAt.localeCompare(a.source.retrievedAt) ||
      a.source.registryId.localeCompare(b.source.registryId) ||
      a.role.localeCompare(b.role),
  )[0] as NormalizedRegistryRecord;
}

// The strongest level among the observations, in `authorityLevelSchema`
// order (AUTHORITATIVE first). Every party and role has at least one.
// `sources.json` is read without validation, so a level the schema does not
// know is skipped rather than ranked above every known one; with no known
// level left, the party is UNVERIFIED.
function highestAuthorityLevel(observations: ObservationRow[]): AuthorityLevel {
  const ranks = observations
    .map((row) => authorityLevelSchema.options.indexOf(row.authority_level))
    .filter((rank) => rank >= 0);
  return authorityLevelSchema.options[Math.min(...ranks)] ?? "UNVERIFIED";
}

function derivePartyStatus(records: NormalizedRegistryRecord[]): RegistryStatus {
  const statuses = new Set(records.map((record) => record.status));
  if (statuses.has("ACTIVE")) return "ACTIVE";
  if (statuses.size === 1 && statuses.has("REVOKED")) return "REVOKED";
  if (statuses.size === 1 && statuses.has("INACTIVE")) return "INACTIVE";
  if (statuses.size === 1 && statuses.has("RESERVED")) return "RESERVED";
  return "UNKNOWN";
}

function statusRank(status: RegistryStatus) {
  return { ACTIVE: 5, RESERVED: 4, INACTIVE: 3, UNKNOWN: 2, REVOKED: 1 }[status];
}

function schemeForRole(role: RegistryRole) {
  return role === "EMSP"
    ? "EMI3_PROVIDER_ID"
    : role === "CPO" || role === "CSO"
      ? "EMI3_OPERATOR_ID"
      : "UNKNOWN";
}

function partyKey(countryCode: string, partyId: string) {
  return `${countryCode}:${partyId}`;
}

function normalizeSearchText(value: string | null) {
  return (value ?? "")
    .normalize("NFKD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .trim();
}

function minIso(values: string[]) {
  return [...values].sort()[0] ?? deterministicImportTimestamp;
}

function maxIso(values: string[]) {
  return [...values].sort().at(-1) ?? deterministicImportTimestamp;
}

function groupBy<T>(values: T[], keyOf: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    groups.set(key, [...(groups.get(key) ?? []), value]);
  }
  return groups;
}

function toNdjson(rows: unknown[]) {
  return rows.map((row) => stableJson(row)).join("\n") + (rows.length > 0 ? "\n" : "");
}

function countRows(fileName: string, body: string) {
  return fileName.endsWith(".ndjson") ? countNdjsonRows(body) : 1;
}

function countNdjsonRows(body: string) {
  return body.trim() === "" ? 0 : body.trim().split("\n").length;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function readJson(path: string) {
  return JSON.parse(await readFile(resolve(rootDir, path), "utf8")) as unknown;
}

async function readOptionalJson(path: string, fallback: unknown) {
  try {
    return await readJson(path);
  } catch (error) {
    // Only an absent file means "nothing to import"; a corrupt or unreadable
    // one must fail the import rather than empty its table.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

/**
 * Validates the non-IDRR snapshot before it is mapped: its SQL replaces the
 * whole `non_idrr_observations` table, so a malformed file must fail the
 * import rather than import wrong rows (a missing `carriedOver` read as
 * fresh, say).
 */
function parseNonIdrrObservationSnapshot(raw: unknown): NonIdrrObservationSnapshot {
  const parsed = nonIdrrObservationImportSnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Malformed non-IDRR observation snapshot: ${details}`);
  }
  return parsed.data;
}

function git(args: string[]) {
  return execFileSync("git", args, { cwd: rootDir, encoding: "utf8" }).trim();
}
