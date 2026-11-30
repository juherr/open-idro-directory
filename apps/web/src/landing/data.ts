import type { ApiIndex, Stats } from "@open-idro-directory/api-client";

/** The part of `GET /api/v1/stats` the landing reads. */
export type LandingStats = Pick<
  Stats,
  | "totalParties"
  | "totalPartyRoles"
  | "totalObservations"
  | "totalConflicts"
  | "countsByCountry"
  | "countsByIdentifierCountry"
  | "countsByRole"
  | "datasetTimestamp"
>;

/** The part of `GET /api/v1` the landing reads. */
export interface LandingRoot {
  dataset: Pick<ApiIndex["dataset"], "recordCount" | "sourceCount" | "generatedAt">;
}

export interface LandingData {
  stats: LandingStats;
  root: LandingRoot;
}

/**
 * What the landing shows before the API answers, or when it fails: the
 * bundled snapshot of the legacy `landing.js`.
 */
export const LANDING_FALLBACK: LandingData = {
  stats: {
    totalParties: 5817,
    totalPartyRoles: 7929,
    totalObservations: 7932,
    totalConflicts: 0,
    countsByCountry: {
      AT: 1107,
      BE: 224,
      CH: 98,
      DE: 1784,
      DK: 61,
      ES: 257,
      FI: 23,
      FR: 671,
      GR: 131,
      HU: 1,
      IE: 16,
      LT: 8,
      LU: 138,
      LV: 9,
      NL: 235,
      PL: 742,
      PT: 72,
      SE: 52,
      SI: 30,
    },
    countsByIdentifierCountry: {
      AT: 1107,
      BE: 357,
      CH: 160,
      DE: 3076,
      DK: 81,
      ES: 314,
      FI: 40,
      FR: 726,
      GR: 131,
      HU: 1,
      IE: 26,
      LT: 8,
      LU: 225,
      LV: 15,
      NL: 365,
      PL: 836,
      PT: 98,
      SE: 52,
      SI: 56,
    },
    countsByRole: { CPO: 5373, EMSP: 2559 },
    datasetTimestamp: "2026-06-16T06:34:16.059Z",
  },
  root: {
    dataset: {
      recordCount: 7932,
      sourceCount: 20,
      generatedAt: "2026-06-16T06:34:16.059Z",
    },
  },
};

export const ADD_COUNTRY_ISSUE_URL =
  "https://github.com/juherr/open-idro-directory/issues/new?template=add-country.yml";

/** Countries with a known IDRO whose list is not published. */
export const KNOWN_UNPUBLISHED_COUNTRIES = ["CY"];

/** Countries whose official IDRO source is not connected yet. */
export const COMING_SOON_COUNTRIES = ["BG", "CZ", "EE", "IT", "LU", "MT", "RO", "SK"];
