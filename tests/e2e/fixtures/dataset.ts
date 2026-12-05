// The deterministic dataset the browser suite runs against, written as the
// `data/` files the D1 import bundle reads. Never the generated `data/`:
// the suite must not move when the scheduled update republishes it.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { issuingSourceHealth } from "../../../src/application/issuing-source-health.js";
import {
  classifyIdentifierProvenance,
  identifierRoleKey,
  type SourceHealthState,
} from "../../../src/domain/identifier-provenance.js";
import {
  makeRegistryKey,
  type NormalizedRegistryRecord,
  type RegistryRole,
  type RegistryStatus,
} from "../../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../../src/domain/source-definition.js";

const SEEN_AT = "2026-11-01T00:00:00.000Z";

/**
 * France has enough parties for a second explorer page (25 per page), Germany
 * shares a name with France (scoped search) and Cyprus has a register but no
 * record (empty country page).
 */
export const E2E_FIXTURE = {
  /** Parties named `Voltline NN` in France, more than one page of results. */
  voltlineCount: 28,
  /** A name searched on /countries/fr/ that a German party also carries. */
  sharedName: "Shared Mobility",
  /**
   * Two text queries of the stale-response scenario, one result each. Not
   * five letters long: `ALPHA` would be read as the identifier AL-PHA.
   */
  firstQuery: "Alpha Laden",
  secondQuery: "Beta Recharge",
  /**
   * The parties of `{ issuingCases: true }` (docs/data-model.md, "Reference
   * Scenarios" 2 and 3): `DK*MON`, assigned by the Danish register, which
   * confirms it, and listed by the Swedish one; `NL*TNM`, listed by the
   * Polish register while the Benelux register, its issuer, failed.
   */
  issuingCases: {
    // Not five letters long: `Monta` would be read as the identifier MO-NTA.
    danishName: "Monta Charging",
    dutchName: "TNM Charging",
  },
};

/** Which datasets `writeE2eDataset` and `e2eRegistryRecords` add to the base one. */
export interface E2eDatasetOptions {
  /**
   * Adds the issuing-confirmation parties of `E2E_FIXTURE.issuingCases`, the
   * registers that assign or list them, and their `issuing` blocks. Off by
   * default: the bundle and API tests pin the base dataset.
   */
  issuingCases?: boolean;
}

/** The dataset the browser suite loads: the base one and the issuing cases. */
export const E2E_DATASET_OPTIONS: E2eDatasetOptions = { issuingCases: true };

type FixtureCountry = "FR" | "DE" | "DK" | "NL";

interface PartyFixture {
  source: "fr-afirev" | "de-bdew" | "dk-fstyr" | "se-energimyndigheten" | "pl-eipa";
  countryCode: FixtureCountry;
  partyId: string;
  name: string;
  legalName?: string;
  roles?: RegistryRole[];
  status?: RegistryStatus;
  /**
   * The country of the register that lists another country's identifier:
   * the record is a cross-register listing, not an official assignment.
   */
  listedIn?: "SE" | "PL";
}

const voltlineParties: PartyFixture[] = Array.from(
  { length: E2E_FIXTURE.voltlineCount },
  (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return {
      source: "fr-afirev",
      countryCode: "FR",
      partyId: `V${number}`,
      name: `Voltline ${number}`,
    };
  },
);

const parties: PartyFixture[] = [
  ...voltlineParties,
  {
    source: "fr-afirev",
    countryCode: "FR",
    partyId: "SHR",
    name: "Shared Mobility France",
    roles: ["CPO", "EMSP"],
  },
  {
    source: "fr-afirev",
    countryCode: "FR",
    partyId: "RVK",
    name: "Revoked Charge France",
    status: "REVOKED",
  },
  { source: "fr-afirev", countryCode: "FR", partyId: "BET", name: "Beta Recharge" },
  { source: "de-bdew", countryCode: "DE", partyId: "SHR", name: "Shared Mobility Germany" },
  { source: "de-bdew", countryCode: "DE", partyId: "ALP", name: "Alpha Laden" },
];

const { danishName, dutchName } = E2E_FIXTURE.issuingCases;

const issuingCaseParties: PartyFixture[] = [
  {
    source: "dk-fstyr",
    countryCode: "DK",
    partyId: "MON",
    name: danishName,
    legalName: `${danishName} ApS`,
  },
  {
    source: "se-energimyndigheten",
    countryCode: "DK",
    partyId: "MON",
    name: danishName,
    legalName: `${danishName} ApS`,
    listedIn: "SE",
  },
  {
    source: "pl-eipa",
    countryCode: "NL",
    partyId: "TNM",
    name: dutchName,
    legalName: `${dutchName} B.V.`,
    listedIn: "PL",
  },
];

function toRecords(party: PartyFixture, withObservation: boolean): NormalizedRegistryRecord[] {
  return (party.roles ?? ["CPO"]).map((role) => ({
    key: makeRegistryKey(party.source, party.countryCode, party.partyId, role),
    countryCode: party.countryCode,
    partyId: party.partyId,
    eMobilityId: `${party.countryCode}${party.partyId}`,
    role,
    status: party.status ?? "ACTIVE",
    organization: {
      name: party.name,
      legalName: party.legalName ?? `${party.name} SAS`,
      website: null,
    },
    source: {
      registryId: party.source,
      official: party.listedIn === undefined,
      sourceRecordId: `${party.countryCode}${party.partyId}`,
      sourceUrl: `https://registry.example.org/${party.source}`,
      sourceValue: `${party.countryCode}*${party.partyId}`,
      firstSeenAt: SEEN_AT,
      lastSeenAt: SEEN_AT,
      retrievedAt: SEEN_AT,
      ...(withObservation
        ? {
            observation: party.listedIn
              ? { kind: "CROSS_REGISTER_LISTING" as const, observingJurisdiction: party.listedIn }
              : { kind: "ASSIGNMENT" as const, observingJurisdiction: party.countryCode },
          }
        : {}),
    },
    metadata: {},
  }));
}

/**
 * The records of the dataset. With `issuingCases`, the issuing-case records
 * carry the `issuing` block `classifyIdentifierProvenance` gives them, as a
 * registry build would; the base records keep none, so their panels and the
 * pins of the base dataset do not move.
 */
export function e2eRegistryRecords(options: E2eDatasetOptions = {}): NormalizedRegistryRecord[] {
  const base = parties.flatMap((party) => toRecords(party, false));
  if (!options.issuingCases) return base;

  const cases = issuingCaseParties.flatMap((party) => toRecords(party, true));
  const sources = e2eSources(options, () => 0);
  const health = Object.fromEntries(sources.map((entry) => [entry.id, healthState(entry)]));
  const classification = classifyIdentifierProvenance(
    [...base, ...cases],
    sources.map(toSourceDefinition),
    health,
  );
  return [
    ...base,
    ...cases.map((record) => ({
      ...record,
      issuing: classification.get(identifierRoleKey(record)),
    })),
  ];
}

type SourceHealth = "current" | "disabled" | "failed";

function source(
  id: string,
  name: string,
  countries: string[],
  recordCount: number,
  state: SourceHealth = "current",
) {
  const enabled = state !== "disabled";
  return {
    id,
    name,
    authority: {
      id,
      name,
      level: "AUTHORITATIVE" as const,
      jurisdictions: countries,
      homepageUrl: `https://registry.example.org/${id}`,
    },
    registry: {
      url: `https://registry.example.org/${id}`,
      observationType: "OFFICIAL_ASSIGNMENT" as const,
      supportedRoles: ["CPO", "EMSP"] as RegistryRole[],
      jurisdictions: countries,
    },
    publication: {
      connector: id,
      machineReadableUrl: enabled ? `https://registry.example.org/${id}/data` : null,
      refreshSchedule: "weekly",
      enabled,
      verifiedAt: null,
    },
    official: true,
    reuse: {
      status: "unspecified" as const,
      legalBasis: null,
      licence: null,
      attributionNotice: null,
      redistributionAllowed: null,
      notes: null,
    },
    // A failed register was attempted and never read, as a published
    // source whose fetch times out.
    health:
      state === "failed"
        ? {
            stale: true,
            recordCount,
            lastAttemptedRetrieval: SEEN_AT,
            lastSuccessfulRetrieval: null,
            checksum: null,
            freshness: "stale",
            latestErrorSummary: `Timeout while fetching https://registry.example.org/${id}/data`,
          }
        : {
            stale: false,
            recordCount,
            lastAttemptedRetrieval: enabled ? SEEN_AT : null,
            lastSuccessfulRetrieval: enabled ? SEEN_AT : null,
            checksum: null,
            freshness: enabled ? "current" : "disabled",
            latestErrorSummary: null,
          },
  };
}

type PublishedSource = ReturnType<typeof source>;

function e2eSources(
  options: E2eDatasetOptions,
  count: (registryId: string) => number,
): PublishedSource[] {
  const base = [
    source("fr-afirev", "AFIREV", ["FR"], count("fr-afirev")),
    source("de-bdew", "BDEW", ["DE"], count("de-bdew")),
    source("cy-ems", "Cyprus EMS", ["CY"], 0, "disabled"),
  ];
  if (!options.issuingCases) return base;
  return [
    ...base,
    source("dk-fstyr", "Danish Energy Agency", ["DK"], count("dk-fstyr")),
    source("se-energimyndigheten", "Swedish Energy Agency", ["SE"], count("se-energimyndigheten")),
    source("pl-eipa", "EIPA", ["PL"], count("pl-eipa")),
    source("benelux-idro", "Benelux IDRO", ["BE", "NL", "LU"], 0, "failed"),
  ];
}

/**
 * The health the classifier reads, mapped by the build's own rule from the
 * result the published health stands for: its last attempt is the run.
 */
function healthState(entry: PublishedSource): SourceHealthState {
  return issuingSourceHealth({
    stale: entry.health.stale,
    retrievedAt: entry.health.lastAttemptedRetrieval,
    lastSuccessfulRetrieval: entry.health.lastSuccessfulRetrieval,
  });
}

function toSourceDefinition(entry: PublishedSource): SourceDefinition {
  const { official: _official, health: _health, ...definition } = entry;
  return {
    ...definition,
    publication: {
      ...definition.publication,
      safety: {
        maxDeletionRatio: 0.2,
        maxDeletionCount: 5,
        maxChangeRatio: 0.5,
        maxParseErrorRatio: 0.05,
        acceptedDeletionKeys: [],
      },
    },
  };
}

/** Writes `registry.json`, `sources.json` and `stats.json` to `dataDir`. */
export async function writeE2eDataset(dataDir: string, options: E2eDatasetOptions = {}) {
  const records = e2eRegistryRecords(options);
  const count = (registryId: string) =>
    records.filter((record) => record.source.registryId === registryId).length;
  const sources = e2eSources(options, count);
  const stats = { generatedAt: SEEN_AT, totalRecords: records.length };
  await mkdir(dataDir, { recursive: true });
  await Promise.all([
    writeFile(resolve(dataDir, "registry.json"), `${JSON.stringify(records, null, 2)}\n`),
    writeFile(resolve(dataDir, "sources.json"), `${JSON.stringify(sources, null, 2)}\n`),
    writeFile(resolve(dataDir, "stats.json"), `${JSON.stringify(stats, null, 2)}\n`),
  ]);
  return records;
}
