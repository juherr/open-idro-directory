import { encodeCursor } from "../domain/cursor.js";
import { API_PREFIX, SOURCE_DISCLAIMER } from "../domain/constants.js";
import type {
  ConflictRow,
  DatasetRelease,
  DiscrepancyRow,
  NonIdrrObservationRow,
  ObservationRow,
  PartyRoleRow,
  PartyRow,
  SourceRow,
} from "../infrastructure/d1/types.js";
import type { CountRow, CountryStats, ReleaseStats } from "@open-idro-directory/registry-model";

export function datasetPayload(release: DatasetRelease) {
  return {
    releaseId: release.id,
    gitCommitSha: release.git_commit_sha,
    gitRef: release.git_ref,
    schemaVersion: release.schema_version,
    checksum: release.dataset_checksum,
    recordCount: release.record_count,
    sourceCount: release.source_count,
    generatedAt: release.generated_at,
    importedAt: release.imported_at,
    importerVersion: release.importer_version,
    downloads: {
      registryJson: "data/registry.json",
      registryNdjson: "data/registry.ndjson",
      registryCsv: "data/registry.csv",
      sourcesJson: "data/sources.json",
      statsJson: "data/stats.json",
    },
  };
}

/**
 * A consolidated party. `status`, `highestAuthorityLevel` and `hasConflict`
 * are derived convenience values: they summarise the observations and never
 * replace them, nor the per-role issuing confirmation.
 */
export function partyPayload(row: PartyRow, roles: PartyRoleRow[] = []) {
  return {
    key: row.key,
    countryCode: row.country_code,
    // The identifier's prefix country issues it; observations never change it.
    issuingCountry: row.country_code,
    partyId: row.party_id,
    eMobilityId: row.emobility_id,
    preferredName: row.preferred_name,
    legalName: row.legal_name,
    website: row.website,
    status: row.consolidated_status,
    highestAuthorityLevel: row.highest_authority_level,
    roleCount: row.role_count,
    observationCount: row.observation_count,
    hasConflict: Boolean(row.has_conflict),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    roles: roles.map((role) => ({
      role: role.role,
      status: role.consolidated_status,
      highestAuthorityLevel: role.highest_authority_level,
      observationCount: role.observation_count,
      hasConflict: Boolean(role.has_conflict),
      // Unknown, not unconfirmed, until the first import after migration 0006
      // of a dataset carrying the issuing block.
      issuing: {
        confirmation: role.issuing_confirmation,
        confirmedBy: role.issuing_confirmed_by_json
          ? parseJson<string[]>(role.issuing_confirmed_by_json)
          : null,
        // Only a confirmation has a date and a confirming register; NULL until
        // the first import after migration 0014 of a dataset carrying them.
        ...confirmationFreshness(role),
      },
    })),
  };
}

function confirmationFreshness(role: PartyRoleRow) {
  const confirmed = role.issuing_confirmation === "CONFIRMED";
  return {
    confirmedAt: confirmed ? role.issuing_confirmed_at : null,
    confirmingHealth: confirmed ? role.issuing_confirming_health : null,
  };
}

export function sourcePayload(row: SourceRow) {
  // Until the first import after migration 0004, sources.authority_id is NULL and
  // the authority join misses, so each field falls back to the source's own column.
  const authorityName = row.joined_authority_name ?? row.authority_name;
  const authorityLevel = row.joined_authority_level ?? row.authority_level;
  const homepageUrl = row.authority_homepage_url ?? row.homepage_url;
  const registryJurisdictions = parseJson<string[]>(row.jurisdictions_json);

  return {
    id: row.id,
    name: row.name,
    // The appointed organisation. Several sources may name the same authority.
    authority: {
      id: row.authority_id,
      name: authorityName,
      level: authorityLevel,
      jurisdictions: row.authority_jurisdictions_json
        ? parseJson<string[]>(row.authority_jurisdictions_json)
        : registryJurisdictions,
      homepageUrl,
      notes: row.authority_notes,
    },
    // The register that authority operates.
    registry: {
      url: row.registry_url,
      observationType: row.observation_type,
      jurisdictions: registryJurisdictions,
      // Unknown, not empty, until the first import after migration 0005.
      supportedRoles: row.supported_roles_json
        ? parseJson<string[]>(row.supported_roles_json)
        : null,
    },
    // The technical resource this project consumes.
    publication: {
      machineReadableUrl: row.machine_readable_url,
      verifiedAt: row.verified_at,
    },
    // Flat fields kept for consumers of API schema 1.1.x. Derived, not authoritative.
    authorityName,
    authorityLevel,
    observationType: row.observation_type,
    official: Boolean(row.official),
    homepageUrl,
    registryUrl: row.registry_url,
    machineReadableUrl: row.machine_readable_url,
    verifiedAt: row.verified_at,
    jurisdictions: registryJurisdictions,
    reuse: {
      status: row.reuse_status,
      legalBasis: reference(row.reuse_legal_basis_name, row.reuse_legal_basis_url),
      licence: reference(row.reuse_licence_name, row.reuse_licence_url),
      attributionNotice: row.reuse_attribution_notice,
      redistributionAllowed:
        row.reuse_redistribution_allowed === null
          ? null
          : Boolean(row.reuse_redistribution_allowed),
      notes: row.reuse_notes,
    },
    health: {
      status: row.health_status,
      freshness: row.freshness_status,
      recordCount: row.record_count,
      lastAttemptedAt: row.last_attempted_at,
      lastSuccessfulAt: row.last_successful_at,
      lastChangedAt: row.last_changed_at,
      latestErrorSummary: row.latest_error_summary,
      checksum: row.source_checksum,
    },
    disclaimer: SOURCE_DISCLAIMER,
  };
}

/** The release-wide aggregations of `RegistryRepository.stats`. */
export interface AggregatedStats {
  countries: CountRow[];
  identifierCountries: CountRow[];
  roles: CountRow[];
  statuses: CountRow[];
  authorityLevels: CountRow[];
  sources: CountRow[];
  conflicts: CountRow[];
  totals: { parties: number; partyRoles: number; observations: number; conflicts: number } | null;
}

/** The statistics of a release imported before they were stored with it. */
export function aggregatedReleaseStats(stats: AggregatedStats): ReleaseStats {
  return {
    totalParties: stats.totals?.parties ?? 0,
    totalPartyRoles: stats.totals?.partyRoles ?? 0,
    totalObservations: stats.totals?.observations ?? 0,
    totalConflicts: stats.totals?.conflicts ?? 0,
    countsByCountry: countMap(stats.identifierCountries),
    countsByIdentifierCountry: countMap(stats.identifierCountries),
    countsByPartyCountry: countMap(stats.countries),
    countsByRole: countMap(stats.roles),
    countsByStatus: countMap(stats.statuses),
    countsByAuthorityLevel: countMap(stats.authorityLevels),
    countsBySource: countMap(stats.sources),
    conflictCounts: countMap(stats.conflicts),
  };
}

/**
 * The `/stats` payload. Fields are listed one by one so the response keeps its
 * order whichever way the stored copy was serialized.
 */
export function statsPayload(stats: ReleaseStats, release: DatasetRelease) {
  return {
    totalParties: stats.totalParties,
    totalPartyRoles: stats.totalPartyRoles,
    totalObservations: stats.totalObservations,
    totalConflicts: stats.totalConflicts,
    countsByCountry: stats.countsByCountry,
    countsByIdentifierCountry: stats.countsByIdentifierCountry,
    countsByPartyCountry: stats.countsByPartyCountry,
    countsByRole: stats.countsByRole,
    countsByStatus: stats.countsByStatus,
    countsByAuthorityLevel: stats.countsByAuthorityLevel,
    countsBySource: stats.countsBySource,
    conflictCounts: stats.conflictCounts,
    datasetTimestamp: release.generated_at,
  };
}

export type CountrySummary = NonNullable<ReturnType<typeof countrySummaryPayload>>;

/**
 * One country's authorities, sources, coverage, freshness, and counts.
 *
 * Every authority whose remit includes the country is listed and none is ranked
 * above another: where two registers cover a country, the per-source
 * `countryObservations.byAuthorityLevel` shows which one is authoritative for it.
 * Returns null when no source covers the country and no identifier carries it.
 */
export function countrySummaryPayload(
  countryCode: string,
  sources: SourceRow[],
  stats: CountryStats,
  release: DatasetRelease,
) {
  const payloads = sources.map(sourcePayload);
  const observedBySource = new Map<string, Record<string, number>>();
  for (const row of stats.observations) {
    const levels = observedBySource.get(row.source_id) ?? {};
    levels[row.authority_level] = (levels[row.authority_level] ?? 0) + row.count;
    observedBySource.set(row.source_id, levels);
  }

  const declaring = payloads.filter((source) =>
    source.registry.jurisdictions.includes(countryCode),
  );
  const relevant = payloads
    .filter((source) => declaring.includes(source) || observedBySource.has(source.id))
    .map((source) => {
      const byAuthorityLevel = observedBySource.get(source.id) ?? {};
      return {
        ...source,
        countryObservations: { total: sum(Object.values(byAuthorityLevel)), byAuthorityLevel },
      };
    });

  const relevantIds = new Set(relevant.map((source) => source.id));
  const authorities = new Map<
    string,
    ReturnType<typeof sourcePayload>["authority"] & { sourceIds: string[] }
  >();
  for (const { id, authority } of payloads) {
    if (!authority.jurisdictions.includes(countryCode)) continue;
    const key = authority.id ?? authority.name ?? id;
    const entry = authorities.get(key) ?? { ...authority, sourceIds: [] };
    if (relevantIds.has(id)) entry.sourceIds.push(id);
    authorities.set(key, entry);
  }

  const parties = sum(stats.statuses.map((row) => row.count));
  if (authorities.size === 0 && relevant.length === 0 && parties === 0) return null;

  const declaredRoles = declaring.flatMap((source) => source.registry.supportedRoles ?? []);
  const anyRolesKnown = declaring.some((source) => source.registry.supportedRoles !== null);
  const countryPath = `${API_PREFIX}/countries/${countryCode}`;

  return {
    countryCode,
    authorities: [...authorities]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, authority]) => authority),
    sources: relevant,
    coverage: {
      status: parties > 0 ? "PUBLISHED" : "NO_PUBLISHED_IDENTIFIERS",
      declaredRoles: anyRolesKnown ? [...new Set(declaredRoles)].sort() : null,
      publishedRoles: countMap(stats.roles),
    },
    statistics: {
      parties,
      partyRoles: sum(stats.roles.map((row) => row.count)),
      observations: sum(relevant.map((source) => source.countryObservations.total)),
      conflicts: stats.conflicts,
      countsByStatus: countMap(stats.statuses),
    },
    freshness: {
      latestSuccessfulRetrievalAt:
        relevant
          .map((source) => source.health.lastSuccessfulAt)
          .filter((value): value is string => value !== null)
          .sort()
          .at(-1) ?? null,
      staleSourceIds: relevant
        // Not `health.status`: releases imported before the disabled-status fix
        // still mark a disabled source stale there.
        .filter((source) => source.health.freshness === "stale")
        .map((source) => source.id),
    },
    datasetTimestamp: release.generated_at,
    links: {
      self: countryPath,
      parties: `${API_PREFIX}/parties?country=${countryCode}`,
      conflicts: `${API_PREFIX}/conflicts?country=${countryCode}`,
    },
  };
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

export function observationPayload(row: ObservationRow) {
  return {
    key: row.key,
    partyKey: row.party_key,
    sourceId: row.source_id,
    scheme: row.scheme,
    countryCode: row.country_code,
    partyId: row.party_id,
    eMobilityId: row.emobility_id,
    role: row.role,
    status: row.status,
    organizationName: row.organization_name,
    legalName: row.legal_name,
    website: row.website,
    sourceRecordId: row.source_record_id,
    sourceValue: row.source_value,
    sourceUrl: row.source_url,
    authorityLevel: row.authority_level,
    observationType: row.observation_type,
    // Unknown, not empty, until the first import after migration 0006.
    observationKind: row.observation_kind,
    observingJurisdiction: row.observing_jurisdiction,
    upstreamStatus: row.upstream_status,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    retrievedAt: row.retrieved_at,
    metadata: parseJson<Record<string, unknown>>(row.metadata_json),
    rawRecordChecksum: row.raw_record_checksum,
  };
}

export function conflictPayload(row: ConflictRow) {
  return {
    key: row.key,
    partyKey: row.party_key,
    role: row.role,
    type: row.conflict_type,
    severity: row.severity,
    summary: row.summary,
    details: parseJson<unknown>(row.details_json),
    sourceIds: parseJson<string[]>(row.source_ids_json),
    detectedAt: row.detected_at,
  };
}

/**
 * One discrepancy finding (#120), with the report's category, confidence and
 * evidence (source timestamps and health states included) as written. A
 * stale or unavailable source keeps its own category: never a removal.
 */
export function discrepancyPayload(row: DiscrepancyRow) {
  return {
    key: row.key,
    countryCode: row.country_code,
    issuingRegistryId: row.issuing_registry_id,
    observedRegistryId: row.observed_registry_id,
    category: row.category,
    severity: row.severity,
    confidence: row.confidence,
    identifier: discrepancyIdentifier(row),
    issuingConfirmation: row.issuing_confirmation,
    reason: row.reason,
    summary: row.summary,
    evidence: parseJson<unknown[]>(row.evidence_json),
  };
}

/**
 * The identifier a finding names, or `null` unless the row holds all of it:
 * the import writes party_key, party_id, role and e_mobility_id together, so
 * a partial identifier is never answered. party_key is `CC:PID`, built from
 * the identifier itself (country_code is the finding's country).
 */
function discrepancyIdentifier({ party_key, party_id, role, e_mobility_id }: DiscrepancyRow) {
  if (party_key === null || party_id === null || role === null || e_mobility_id === null) {
    return null;
  }
  return {
    countryCode: party_key.slice(0, party_key.indexOf(":")),
    partyId: party_id,
    role,
    eMobilityId: e_mobility_id,
  };
}

/**
 * A non-IDRR observation: complementary evidence that is never merged into a
 * registry record. `carriedOver` marks a row kept from an earlier run because
 * the source was unreadable on the last one.
 */
export function nonIdrrObservationPayload(row: NonIdrrObservationRow) {
  return {
    key: row.key,
    scheme: row.scheme,
    countryCode: row.country_code,
    partyId: row.party_id,
    normalizedValue: row.normalized_value,
    role: row.role,
    status: row.status,
    organization: {
      name: row.organization_name,
      legalName: row.organization_legal_name,
      website: row.organization_website,
    },
    source: {
      sourceId: row.source_id,
      name: row.source_name,
      authorityLevel: row.authority_level,
      observationType: row.observation_type,
      sourceRecordId: row.source_record_id,
      sourceValue: row.source_value,
      sourceUrl: row.source_url,
      evidenceUrl: row.evidence_url,
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
    },
    lastObservedAt: row.last_observed_at,
    carriedOver: Boolean(row.carried_over),
    confidence: row.confidence,
    licence: {
      name: row.licence,
      url: row.licence_url,
      attributionNotice: row.attribution_notice,
    },
  };
}

export function listPayload<T, C>(items: T[], nextCursor: string | null, mapper: (item: T) => C) {
  return {
    items: items.map(mapper),
    pagination: {
      nextCursor: nextCursor ? encodeCursor(JSON.parse(nextCursor) as never) : null,
    },
  };
}

export function countMap(rows: Array<{ key: string; count: number }>) {
  return Object.fromEntries(rows.map((row) => [row.key, row.count]));
}

function parseJson<T>(value: string) {
  return JSON.parse(value) as T;
}

function reference(name: string | null, url: string | null) {
  return name && url ? { name, url } : null;
}
