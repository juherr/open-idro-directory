import type {
  AuthorityLevel,
  DiscrepancyCategory,
  DiscrepancyConfidence,
  IssuingConfirmation,
  NonIdrrObservationImportSnapshot,
  ObservationKind,
  ObservationType,
  RegistryRole,
  RegistryStatus,
  SourceHealthState,
} from "../../registry-model/src/index.js";

export const API_SCHEMA_VERSION = "1.8.0";
export const IMPORTER_VERSION = "0.1.0";

export interface DatasetReleaseRow {
  id: string;
  git_commit_sha: string;
  git_ref: string;
  generated_at: string;
  imported_at: string;
  dataset_checksum: string;
  schema_version: string;
  record_count: number;
  source_count: number;
  importer_version: string;
  /** See `computeImportFingerprint` in `bundle.ts`. */
  import_fingerprint: string;
}

export interface AuthorityRow {
  id: string;
  name: string;
  level: AuthorityLevel;
  jurisdictions_json: string;
  homepage_url: string;
  notes: string | null;
  dataset_release_id: string;
}

export interface SourceRow {
  id: string;
  name: string;
  authority_id: string;
  authority_name: string | null;
  authority_level: AuthorityLevel;
  observation_type: ObservationType;
  official: number;
  homepage_url: string | null;
  registry_url: string | null;
  machine_readable_url: string | null;
  verified_at: string | null;
  jurisdictions_json: string;
  supported_roles_json: string;
  reuse_status: string;
  reuse_legal_basis_name: string | null;
  reuse_legal_basis_url: string | null;
  reuse_licence_name: string | null;
  reuse_licence_url: string | null;
  reuse_attribution_notice: string | null;
  reuse_redistribution_allowed: number | null;
  reuse_notes: string | null;
  health_status: string;
  record_count: number;
  last_attempted_at: string | null;
  last_successful_at: string | null;
  last_changed_at: string | null;
  freshness_status: string;
  latest_error_summary: string | null;
  source_checksum: string | null;
  dataset_release_id: string;
}

export interface PartyRow {
  key: string;
  country_code: string;
  party_id: string;
  emobility_id: string;
  preferred_name: string | null;
  legal_name: string | null;
  website: string | null;
  consolidated_status: RegistryStatus;
  highest_authority_level: AuthorityLevel;
  role_count: number;
  observation_count: number;
  has_conflict: number;
  first_seen_at: string;
  last_seen_at: string;
  normalized_name: string;
  normalized_legal_name: string;
  dataset_release_id: string;
}

export interface PartyRoleRow {
  party_key: string;
  role: RegistryRole;
  consolidated_status: RegistryStatus;
  highest_authority_level: AuthorityLevel;
  observation_count: number;
  has_conflict: number;
  /** NULL when no record of the role carries the issuing block. */
  issuing_confirmation: IssuingConfirmation | null;
  /** Stable JSON of `issuing.confirmedBy`; NULL with `issuing_confirmation`. */
  issuing_confirmed_by_json: string | null;
  /**
   * `issuing.confirmedAt`: the latest retrieval of a confirming record. NULL
   * unless CONFIRMED, and for a confirmation published before the field.
   */
  issuing_confirmed_at: string | null;
  /** `issuing.confirmingHealth`; NULL with `issuing_confirmed_at`. */
  issuing_confirming_health: SourceHealthState | null;
  dataset_release_id: string;
}

export interface ObservationRow {
  key: string;
  party_key: string;
  source_id: string;
  scheme: string;
  country_code: string;
  party_id: string;
  emobility_id: string;
  role: RegistryRole;
  status: RegistryStatus;
  organization_name: string | null;
  legal_name: string | null;
  website: string | null;
  source_record_id: string | null;
  source_value: string;
  source_url: string;
  authority_level: AuthorityLevel;
  observation_type: string;
  first_seen_at: string;
  last_seen_at: string;
  retrieved_at: string;
  metadata_json: string;
  raw_record_checksum: string | null;
  /** NULL only for a record of a register `sources.json` does not describe. */
  observation_kind: ObservationKind | null;
  observing_jurisdiction: string | null;
  /**
   * `source.observation.status`: the status the register published, NULL
   * unless the official status policy rewrote `status`.
   */
  upstream_status: RegistryStatus | null;
  dataset_release_id: string;
}

export interface ConflictRow {
  key: string;
  party_key: string;
  role: RegistryRole | null;
  conflict_type: string;
  severity: "LOW" | "MEDIUM" | "HIGH";
  summary: string;
  details_json: string;
  source_ids_json: string;
  detected_at: string;
  dataset_release_id: string;
}

/**
 * `data/reports/non-idrr-observations.json`, as `directory:non-idrr` writes it
 * (`src/application/non-idrr-observation-snapshot.ts`): only the fields the
 * import reads, inferred from `nonIdrrObservationImportSnapshotSchema`.
 */
export type NonIdrrObservationSnapshot = NonIdrrObservationImportSnapshot;

/**
 * An identifier observation of a non-IDRR observation source (#184). It never
 * feeds the registry rows: no party, role, statistic or checksum counts it.
 */
export interface NonIdrrObservationRow {
  key: string;
  dataset_release_id: string;
  /** `CC:PID` like `parties.key`; NULL when the observation has no country code. */
  party_key: string | null;
  scheme: string;
  country_code: string | null;
  party_id: string;
  normalized_value: string;
  role: RegistryRole;
  status: RegistryStatus;
  organization_name: string | null;
  organization_legal_name: string | null;
  organization_website: string | null;
  source_id: string;
  source_name: string;
  authority_level: AuthorityLevel;
  observation_type: ObservationType;
  source_record_id: string | null;
  source_value: string;
  source_url: string;
  evidence_url: string | null;
  first_seen_at: string;
  last_seen_at: string;
  /** `source.retrievedAt`: the date of the run that last read the source. */
  last_observed_at: string;
  carried_over: 0 | 1;
  confidence: number;
  licence: string | null;
  licence_url: string | null;
  attribution_notice: string | null;
}

/**
 * A finding of `data/reports/discrepancies.json` (#120). `key` is the
 * finding's zero-padded ordinal in report order; the identifier columns and
 * `party_key` are NULL for a finding without an identifier.
 */
export interface DiscrepancyRow {
  key: string;
  dataset_release_id: string;
  /** `CC:PID` like `parties.key`; NULL when the finding has no identifier. */
  party_key: string | null;
  country_code: string | null;
  party_id: string | null;
  role: RegistryRole | null;
  e_mobility_id: string | null;
  category: DiscrepancyCategory;
  severity: "HIGH" | "MEDIUM" | "LOW" | "INFO";
  confidence: DiscrepancyConfidence;
  issuing_registry_id: string | null;
  observed_registry_id: string;
  issuing_confirmation: IssuingConfirmation | null;
  reason: string | null;
  summary: string;
  /** The finding's evidence array as the report writes it, every field kept. */
  evidence_json: string;
}

/** One country's statistics (`CountryStats`), stored by the import (#175). */
export interface CountryStatsRow {
  dataset_release_id: string;
  country_code: string;
  stats_json: string;
}

export interface ImportManifest {
  schemaVersion: string;
  gitCommitSha: string;
  gitRef: string;
  generatedAt: string;
  datasetReleaseId: string;
  datasetChecksum: string;
  importFingerprint: string;
  importerVersion: string;
  files: Record<string, { sha256: string; rows: number }>;
  recordCount: number;
  sourceCount: number;
}
