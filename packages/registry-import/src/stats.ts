import type { ReleaseStats } from "../../registry-model/src/index.js";
import type { ConflictRow, ObservationRow, PartyRoleRow, PartyRow, SourceRow } from "./types.js";

export interface ReleaseRows {
  parties: PartyRow[];
  partyRoles: PartyRoleRow[];
  observations: ObservationRow[];
  conflicts: ConflictRow[];
  sources: SourceRow[];
}

/**
 * The statistics of `GET /api/v1/stats` over the rows the import inserts, as
 * the API's release-wide aggregations count them (#174): each map is keyed in
 * SQLite's `ORDER BY` order (binary, by code unit), never `localeCompare`.
 */
export function computeReleaseStats(rows: ReleaseRows): ReleaseStats {
  const identifierCountries = countBy(rows.observations, (row) => row.country_code);
  return {
    totalParties: rows.parties.length,
    totalPartyRoles: rows.partyRoles.length,
    totalObservations: rows.observations.length,
    totalConflicts: rows.conflicts.length,
    countsByCountry: identifierCountries,
    countsByIdentifierCountry: { ...identifierCountries },
    countsByPartyCountry: countBy(rows.parties, (row) => row.country_code),
    countsByRole: countBy(rows.partyRoles, (row) => row.role),
    countsByStatus: countBy(rows.parties, (row) => row.consolidated_status),
    countsByAuthorityLevel: countBy(rows.parties, (row) => row.highest_authority_level),
    countsBySource: sorted(rows.sources.map((row) => [row.id, row.record_count])),
    conflictCounts: countBy(rows.conflicts, (row) => row.severity),
  };
}

function countBy<T>(rows: T[], keyOf: (row: T) => string) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(keyOf(row), (counts.get(keyOf(row)) ?? 0) + 1);
  return sorted([...counts.entries()]);
}

function sorted(entries: Array<[string, number]>) {
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
