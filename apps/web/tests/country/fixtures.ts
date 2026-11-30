import type { CountrySource, CountrySummary } from "@open-idro-directory/api-client";

// The country summaries of apps/api/tests/support/country-fixtures.ts, as
// `GET /api/v1/countries/{code}` answers them. tests/country/legacy-parity.test.ts
// checks that `summaryOf` matches the legacy `countrySummaryPayload`.

export interface Authority {
  id: string;
  name: string;
  jurisdictions: string[];
}

export const tii: Authority = {
  id: "ie-tii",
  name: "Transport Infrastructure Ireland",
  jurisdictions: ["IE"],
};
export const evRoam: Authority = { id: "gb-evroam", name: "EV Roam", jurisdictions: ["GB", "IE"] };
export const cyEms: Authority = { id: "cy-ems", name: "Cyprus EMS", jurisdictions: ["CY"] };
export const benelux: Authority = {
  id: "benelux-idro",
  name: "Benelux IDRO",
  jurisdictions: ["BE", "NL", "LU"],
};
/** A second Dutch authority, absent from `sources`, that tests add to it. */
export const nlNap: Authority = { id: "nl-nap", name: "NL NAP", jurisdictions: ["NL"] };

/** The fields of a source the tests vary, named as the legacy `sourceRow` columns. */
export interface SourceOverrides {
  name?: string;
  authority_homepage_url?: string | null;
  registry_url?: string | null;
  machine_readable_url?: string | null;
  health_status?: string;
  freshness_status?: string;
  record_count?: number;
  last_attempted_at?: string | null;
  last_successful_at?: string | null;
}

export type Source = Omit<CountrySource, "countryObservations">;

/** A source as the legacy `sourcePayload(sourceRow(id, authority, overrides))`. */
export function source(id: string, authority: Authority, overrides: SourceOverrides = {}): Source {
  const row = {
    name: id,
    authority_homepage_url: `https://${authority.id}.example/`,
    registry_url: `https://${id}.example/register`,
    machine_readable_url: `https://${id}.example/register.json`,
    health_status: "current",
    freshness_status: "current",
    record_count: 1,
    last_attempted_at: "2026-11-16T05:00:00.000Z",
    last_successful_at: "2026-11-16T05:00:00.000Z",
    ...overrides,
  };
  return {
    id,
    name: row.name,
    authority: {
      id: authority.id,
      name: authority.name,
      level: "AUTHORITATIVE",
      jurisdictions: authority.jurisdictions,
      homepageUrl: row.authority_homepage_url,
      notes: null,
    },
    registry: {
      url: row.registry_url,
      observationType: "OFFICIAL_ASSIGNMENT",
      jurisdictions: authority.jurisdictions,
      supportedRoles: ["CPO", "EMSP"],
    },
    publication: { machineReadableUrl: row.machine_readable_url, verifiedAt: "2026-11-01" },
    authorityName: authority.name,
    authorityLevel: "AUTHORITATIVE",
    observationType: "OFFICIAL_ASSIGNMENT",
    official: true,
    homepageUrl: row.authority_homepage_url,
    registryUrl: row.registry_url,
    machineReadableUrl: row.machine_readable_url,
    verifiedAt: "2026-11-01",
    jurisdictions: authority.jurisdictions,
    reuse: {
      status: "unspecified",
      legalBasis: null,
      licence: null,
      attributionNotice: null,
      redistributionAllowed: null,
      notes: null,
    },
    health: {
      status: row.health_status,
      freshness: row.freshness_status,
      recordCount: row.record_count,
      lastAttemptedAt: row.last_attempted_at,
      lastSuccessfulAt: row.last_successful_at,
      lastChangedAt: null,
      latestErrorSummary: null,
      checksum: "checksum",
    },
    disclaimer:
      "Open IDRO Directory is an independent aggregation service. It is not an official copy of, or a substitute for, the originating national register.",
  };
}

export const sources: Source[] = [
  source("benelux-idro", benelux),
  source("cy-ems", cyEms, {
    machine_readable_url: null,
    health_status: "stale",
    freshness_status: "disabled",
    record_count: 0,
    last_attempted_at: null,
    last_successful_at: null,
  }),
  source("gb-evroam", evRoam, { last_successful_at: "2026-11-16T05:30:00.000Z" }),
  source("ie-tii", tii, { health_status: "stale", freshness_status: "stale" }),
];

/** The statistics of one country, as the legacy `CountryStats`. */
export interface Stats {
  statuses: { key: string; count: number }[];
  roles: { key: string; count: number }[];
  observations: { source_id: string; authority_level: string; count: number }[];
  conflicts: number;
}

export const noStats: Stats = { statuses: [], roles: [], observations: [], conflicts: 0 };

export const irishStats: Stats = {
  statuses: [{ key: "ACTIVE", count: 80 }],
  roles: [
    { key: "CPO", count: 56 },
    { key: "EMSP", count: 46 },
  ],
  observations: [
    { source_id: "gb-evroam", authority_level: "SECONDARY", count: 76 },
    { source_id: "ie-tii", authority_level: "AUTHORITATIVE", count: 26 },
  ],
  conflicts: 3,
};

export const GENERATED_AT = "2026-11-16T06:00:00.000Z";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const countMap = (rows: { key: string; count: number }[]) =>
  Object.fromEntries(rows.map((row) => [row.key, row.count]));

/** The summary of `countryCode` over `all` sources, as the legacy `countrySummaryPayload`. */
export function summaryOf(countryCode: string, all = sources, stats = noStats): CountrySummary {
  const observed = new Map<string, Record<string, number>>();
  for (const row of stats.observations) {
    const levels = observed.get(row.source_id) ?? {};
    levels[row.authority_level] = (levels[row.authority_level] ?? 0) + row.count;
    observed.set(row.source_id, levels);
  }
  const declaring = all.filter((entry) => entry.registry.jurisdictions.includes(countryCode));
  const relevant = all
    .filter((entry) => declaring.includes(entry) || observed.has(entry.id))
    .map((entry) => {
      const byAuthorityLevel = observed.get(entry.id) ?? {};
      return {
        ...entry,
        countryObservations: { total: sum(Object.values(byAuthorityLevel)), byAuthorityLevel },
      };
    });
  const relevantIds = new Set(relevant.map((entry) => entry.id));
  const authorities = new Map<string, CountrySummary["authorities"][number]>();
  for (const { id, authority } of all) {
    if (!authority.jurisdictions.includes(countryCode)) continue;
    const key = authority.id ?? authority.name ?? id;
    const entry = authorities.get(key) ?? { ...authority, sourceIds: [] };
    if (relevantIds.has(id)) entry.sourceIds.push(id);
    authorities.set(key, entry);
  }
  const parties = sum(stats.statuses.map((row) => row.count));
  const declaredRoles = declaring.flatMap((entry) => entry.registry.supportedRoles ?? []);
  const path = `/api/v1/countries/${countryCode}`;
  return {
    countryCode,
    authorities: [...authorities].sort(([a], [b]) => a.localeCompare(b)).map(([, a]) => a),
    sources: relevant,
    coverage: {
      status: parties > 0 ? "PUBLISHED" : "NO_PUBLISHED_IDENTIFIERS",
      declaredRoles: declaring.some((entry) => entry.registry.supportedRoles !== null)
        ? [...new Set(declaredRoles)].sort()
        : null,
      publishedRoles: countMap(stats.roles),
    },
    statistics: {
      parties,
      partyRoles: sum(stats.roles.map((row) => row.count)),
      observations: sum(relevant.map((entry) => entry.countryObservations.total)),
      conflicts: stats.conflicts,
      countsByStatus: countMap(stats.statuses),
    },
    freshness: {
      latestSuccessfulRetrievalAt:
        relevant
          .map((entry) => entry.health.lastSuccessfulAt)
          .filter((value): value is string => value !== null)
          .sort()
          .at(-1) ?? null,
      staleSourceIds: relevant
        .filter((entry) => entry.health.freshness === "stale")
        .map((entry) => entry.id),
    },
    datasetTimestamp: GENERATED_AT,
    links: {
      self: path,
      parties: `/api/v1/parties?country=${countryCode}`,
      conflicts: `/api/v1/conflicts?country=${countryCode}`,
    },
  };
}
