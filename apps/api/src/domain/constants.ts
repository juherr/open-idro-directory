export const API_VERSION = "v1";
export const API_PREFIX = "/api/v1";
export const SCHEMA_VERSION = "1.5.0";
export const REPOSITORY_URL = "https://github.com/juherr/open-idro-directory";
export const DISCLAIMER =
  "Open IDRO Directory is an independent aggregation project. It does not issue e-mobility identifiers and is not an authoritative source. Consumers must refer to the originating IDRO for legal, contractual, or operational verification.";
export const SOURCE_DISCLAIMER =
  "Open IDRO Directory is an independent aggregation service. It is not an official copy of, or a substitute for, the originating national register.";

export const CACHE_CONTROL = {
  health: "public, max-age=60",
  dataset: "public, max-age=300, stale-while-revalidate=3600",
  default: "public, max-age=3600, stale-while-revalidate=86400",
  error: "no-store",
};

/**
 * The finding categories of the discrepancy report (#120), mirrored from the
 * import contract (`discrepancyCategorySchema` in registry-model, which a test
 * pins): the Worker imports registry-model for its types only.
 */
export const DISCREPANCY_CATEGORIES = [
  "NOT_FOUND_IN_ISSUING_REGISTER",
  "CONFLICTING_ROLE",
  "REMOVED_FROM_ISSUING_REGISTER",
  "ADDED_TO_ISSUING_REGISTER",
  "CONFLICTING_NAME",
  "CONFLICTING_STATUS",
  "ISSUING_REGISTER_UNVERIFIABLE",
  "OUTSIDE_ISSUING_REGISTER_SCOPE",
  "DUPLICATE_IDENTIFIER",
  "MALFORMED_IDENTIFIER",
  "SOURCE_STALE",
  "SOURCE_UNAVAILABLE",
] as const;

/** Discrepancy severities, upper-case as the import stores them. */
export const DISCREPANCY_SEVERITIES = ["HIGH", "MEDIUM", "LOW", "INFO"] as const;

/** Observation types of a source, shared by query validation and the OpenAPI document. */
export const OBSERVATION_TYPES = [
  "OFFICIAL_ASSIGNMENT",
  "OFFICIAL_DIRECTORY_ENTRY",
  "LEGACY_ASSIGNMENT",
  "NETWORK_REGISTRATION",
  "INFRASTRUCTURE_OBSERVATION",
  "SELF_DECLARATION",
  "COMMUNITY_OBSERVATION",
] as const;
