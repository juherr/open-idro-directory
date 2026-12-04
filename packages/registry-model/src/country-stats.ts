/** One `GROUP BY` bucket: the grouped value and its row count. */
export type CountRow = { key: string; count: number };

/**
 * The statistics of one country, as `GET /api/v1/countries/{countryCode}`
 * aggregates them; the import also stores them per country (#175). Each array
 * is in SQLite's `ORDER BY` order (binary, by code unit).
 */
export interface CountryStats {
  /** Parties of the country by consolidated status. */
  statuses: CountRow[];
  /** Roles of the country's parties, by role. */
  roles: CountRow[];
  /** Observations carrying the country, by source and authority level. */
  observations: Array<{ source_id: string; authority_level: string; count: number }>;
  /** Conflicts whose party key starts with the country, in any ASCII case. */
  conflicts: number;
}
