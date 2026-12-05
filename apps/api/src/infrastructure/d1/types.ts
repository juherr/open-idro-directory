import type { SourceHealthState } from "@open-idro-directory/registry-model";

export interface DatasetRelease {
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
  /** The stored `/stats` statistics; NULL for a release imported before migration 0008. */
  stats_json?: string | null;
  /**
   * 1 once the import wrote every `country_stats` row of the release (a country
   * without a row then has zero statistics); 0 or absent for a release
   * imported before migration 0011.
   */
  has_country_stats?: number;
}

export interface SourceRow {
  id: string;
  name: string;
  authority_id: string | null;
  authority_name: string | null;
  authority_level: string;
  joined_authority_name?: string | null;
  joined_authority_level?: string | null;
  authority_jurisdictions_json: string | null;
  authority_homepage_url: string | null;
  authority_notes: string | null;
  observation_type: string;
  official: number;
  homepage_url: string | null;
  registry_url: string | null;
  machine_readable_url: string | null;
  verified_at: string | null;
  jurisdictions_json: string;
  /** NULL until the first import after migration 0005. */
  supported_roles_json: string | null;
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
  consolidated_status: string;
  highest_authority_level: string;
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
  role: string;
  consolidated_status: string;
  highest_authority_level: string;
  observation_count: number;
  has_conflict: number;
  /** NULL until the first import after migration 0006, or without an issuing block. */
  issuing_confirmation: string | null;
  issuing_confirmed_by_json: string | null;
  /**
   * NULL until the first import after migration 0014, unless CONFIRMED, and
   * for a confirmation published before the dataset carried it.
   */
  issuing_confirmed_at: string | null;
  /** CURRENT, STALE or UNAVAILABLE; NULL with `issuing_confirmed_at`. */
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
  role: string;
  status: string;
  organization_name: string | null;
  legal_name: string | null;
  website: string | null;
  source_record_id: string | null;
  source_value: string;
  source_url: string;
  authority_level: string;
  observation_type: string;
  first_seen_at: string;
  last_seen_at: string;
  retrieved_at: string;
  metadata_json: string;
  raw_record_checksum: string | null;
  /** NULL until the first import after migration 0006. */
  observation_kind: string | null;
  observing_jurisdiction: string | null;
  /**
   * The status the register published, when the status policy rewrote
   * `status`; NULL otherwise and until the first import after migration 0013.
   */
  upstream_status: string | null;
  dataset_release_id: string;
}

export interface ConflictRow {
  key: string;
  party_key: string;
  role: string | null;
  conflict_type: string;
  severity: string;
  summary: string;
  details_json: string;
  source_ids_json: string;
  detected_at: string;
  dataset_release_id: string;
}

/** One finding of the discrepancy report (migration 0012, #120). */
export interface DiscrepancyRow {
  /** The finding's zero-padded ordinal in report order. */
  key: string;
  dataset_release_id: string;
  /** `CC:PID` like `parties.key`; NULL when the finding has no identifier. */
  party_key: string | null;
  country_code: string | null;
  party_id: string | null;
  role: string | null;
  e_mobility_id: string | null;
  category: string;
  severity: string;
  confidence: string;
  issuing_registry_id: string | null;
  observed_registry_id: string;
  issuing_confirmation: string | null;
  reason: string | null;
  summary: string;
  /** The finding's evidence array as the report writes it. */
  evidence_json: string;
}

/**
 * An identifier observation of a non-IDRR observation source (migration 0009).
 * Kept apart from `observations`: it never feeds parties, roles or conflicts.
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
  role: string;
  status: string;
  organization_name: string | null;
  organization_legal_name: string | null;
  organization_website: string | null;
  source_id: string;
  source_name: string;
  authority_level: string;
  observation_type: string;
  source_record_id: string | null;
  source_value: string;
  source_url: string;
  evidence_url: string | null;
  first_seen_at: string;
  last_seen_at: string;
  last_observed_at: string;
  carried_over: number;
  confidence: number;
  licence: string | null;
  licence_url: string | null;
  attribution_notice: string | null;
}
