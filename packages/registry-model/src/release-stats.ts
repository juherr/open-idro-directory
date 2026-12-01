/**
 * The statistics `GET /api/v1/stats` serves for one release, without its
 * `datasetTimestamp`. The import computes them once and stores them on the
 * release row (#174); field order is the response's.
 */
export interface ReleaseStats {
  totalParties: number;
  totalPartyRoles: number;
  totalObservations: number;
  totalConflicts: number;
  /** Observations by identifier country; repeats `countsByIdentifierCountry`. */
  countsByCountry: Record<string, number>;
  countsByIdentifierCountry: Record<string, number>;
  countsByPartyCountry: Record<string, number>;
  /** Party roles by role. */
  countsByRole: Record<string, number>;
  /** Parties by consolidated status. */
  countsByStatus: Record<string, number>;
  /** Parties by highest authority level. */
  countsByAuthorityLevel: Record<string, number>;
  /** The record count each source's health reports, not its observations. */
  countsBySource: Record<string, number>;
  /** Conflicts by severity. */
  conflictCounts: Record<string, number>;
}
