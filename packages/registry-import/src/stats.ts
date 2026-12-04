import type { CountRow, CountryStats, ReleaseStats } from "../../registry-model/src/index.js";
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
  return Object.fromEntries(entries.sort(([a], [b]) => binaryCompare(a, b)));
}

/** The rows `computeCountryStats` reads. */
export type CountryRows = Pick<
  ReleaseRows,
  "parties" | "partyRoles" | "observations" | "conflicts"
>;

/**
 * The statistics of each country, as the API's per-country aggregations
 * (`RegistryRepository.countryStats`) count them on the rows the import
 * inserts (#175), keyed in binary order:
 * - statuses: the parties whose `country_code` is the country;
 * - roles: the role rows of those parties (a role row with no party has no
 *   country, as the SQL join drops it);
 * - observations: by the observation's own `country_code`;
 * - conflicts: those whose party key starts with `<country>:`, ignoring ASCII
 *   case as SQLite's `LIKE` does.
 * One entry per country a party, an observation or a conflict key names, so
 * every country absent from the map has zero statistics.
 */
export function computeCountryStats(rows: CountryRows): Map<string, CountryStats> {
  const countryOfParty = new Map(rows.parties.map((row) => [row.key, row.country_code]));
  const statuses = groupCounts(rows.parties, (row) => [row.country_code, row.consolidated_status]);
  const roles = groupCounts(rows.partyRoles, (row) => {
    const country = countryOfParty.get(row.party_key);
    return country === undefined ? null : [country, row.role];
  });
  const observations = new Map<string, Map<string, CountryStats["observations"][number]>>();
  for (const row of rows.observations) {
    const buckets = mapOf(observations, row.country_code);
    // NUL sorts before any character, so `source_id` orders before the level.
    const key = `${row.source_id}\0${row.authority_level}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.count += 1;
    else
      buckets.set(key, {
        source_id: row.source_id,
        authority_level: row.authority_level,
        count: 1,
      });
  }
  const conflictKeys = rows.conflicts.map((row) => asciiUpperCase(row.party_key));

  const countries = new Set([
    ...statuses.keys(),
    ...observations.keys(),
    ...conflictKeys.map((key) => key.split(":")[0] ?? ""),
  ]);
  return new Map(
    [...countries].sort(binaryCompare).map((country) => {
      const prefix = `${asciiUpperCase(country)}:`;
      const stats: CountryStats = {
        statuses: countRows(statuses.get(country)),
        roles: countRows(roles.get(country)),
        observations: [...(observations.get(country) ?? new Map()).entries()]
          .sort(([a], [b]) => binaryCompare(a, b))
          .map(([, bucket]) => bucket),
        conflicts: conflictKeys.filter((key) => key.startsWith(prefix)).length,
      };
      return [country, stats];
    }),
  );
}

/** Counts `rows` by country, then by key; `keysOf` returns null to skip a row. */
function groupCounts<T>(rows: T[], keysOf: (row: T) => [string, string] | null) {
  const counts = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const keys = keysOf(row);
    if (!keys) continue;
    const byKey = mapOf(counts, keys[0]);
    byKey.set(keys[1], (byKey.get(keys[1]) ?? 0) + 1);
  }
  return counts;
}

function mapOf<V>(maps: Map<string, Map<string, V>>, key: string) {
  let map = maps.get(key);
  if (!map) maps.set(key, (map = new Map()));
  return map;
}

function countRows(counts: Map<string, number> | undefined): CountRow[] {
  return [...(counts ?? new Map<string, number>()).entries()]
    .sort(([a], [b]) => binaryCompare(a, b))
    .map(([key, count]) => ({ key, count }));
}

function binaryCompare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function asciiUpperCase(value: string) {
  return value.replace(/[a-z]/g, (letter) => letter.toUpperCase());
}
