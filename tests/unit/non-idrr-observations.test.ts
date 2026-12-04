import { describe, expect, it } from "vitest";
import { createNonIdrrReportPayloads } from "../../src/application/non-idrr-reports.js";
import {
  collectObservations,
  type ObservationCollection,
  type ObservationLoader,
} from "../../src/application/observation-collection.js";
import {
  makeObservationKey,
  type IdentifierObservation,
} from "../../src/domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { validateObservations } from "../../src/validation/observation-validator.js";

describe("non-IDRR observations", () => {
  it("uses scheme in the stable observation key", () => {
    const ocpiKey = makeObservationKey({
      sourceId: "public-ocpi",
      scheme: "OCPI_PARTY_ID",
      countryCode: "FR",
      partyId: "ABC",
      role: "CPO",
      sourceRecordId: null,
      sourceValue: "FR-ABC",
    });
    const emi3Key = makeObservationKey({
      sourceId: "public-ocpi",
      scheme: "EMI3_OPERATOR_ID",
      countryCode: "FR",
      partyId: "ABC",
      role: "CPO",
      sourceRecordId: null,
      sourceValue: "FR-ABC",
    });

    expect(ocpiKey).not.toBe(emi3Key);
  });

  it("rejects OCPI party identifiers classified as official eMI3 assignments", () => {
    const observation = sampleObservation({
      scheme: "OCPI_PARTY_ID",
      observationType: "OFFICIAL_ASSIGNMENT",
      authorityLevel: "AUTHORITATIVE",
    });

    const issues = validateObservations([observation]);

    expect(issues.some((issue) => issue.code === "OCPI_AS_OFFICIAL_EMI3")).toBe(true);
  });

  it("keeps observed EVSE prefixes unverified", () => {
    const observation = sampleObservation({
      scheme: "EVSE_PREFIX",
      observationType: "INFRASTRUCTURE_OBSERVATION",
      authorityLevel: "SECONDARY",
    });

    const issues = validateObservations([observation]);

    expect(issues.some((issue) => issue.code === "EVSE_PREFIX_AUTHORITY")).toBe(true);
  });

  it("generates deterministic empty reports without changing official source semantics", async () => {
    const reports = await createNonIdrrReportPayloads(
      [sampleSource()],
      collected([]),
      "2026-06-15T00:00:00.000Z",
    );

    expect(reports.additionsReport.additions).toEqual([]);
    expect(reports.conflictsReport.conflicts).toEqual([]);
    expect(reports.overlapReport.overlap).toEqual([]);
    expect(reports.sourceHealthReport.sources).toMatchObject([
      {
        sourceId: "fr-afirev",
        enabled: true,
        authorityLevel: "AUTHORITATIVE",
        observationType: "OFFICIAL_ASSIGNMENT",
        observationCount: 0,
        status: "current",
        latestError: null,
      },
    ]);
  });

  it("does not classify OCPI party observations as official eMI3 overlap", async () => {
    const observation = sampleObservation({
      scheme: "OCPI_PARTY_ID",
      observationType: "NETWORK_REGISTRATION",
      authorityLevel: "SELF_ASSERTED",
    });

    const reports = await createNonIdrrReportPayloads(
      [sampleSource()],
      collected([observation]),
      "2026-06-15T00:00:00.000Z",
      [sampleOfficialRecord()],
    );

    expect(reports.overlapReport.overlap).toEqual([]);
    expect(reports.additionsReport.additions).toMatchObject([
      {
        category: "NEW_SCHEME_FOR_KNOWN_PARTY",
        observationKey: observation.key,
        scheme: "OCPI_PARTY_ID",
      },
    ]);
    expect(reports.conflictsReport.conflicts).toMatchObject([
      {
        category: "OCPI_VS_EMI3_CONFUSION",
        observationKey: observation.key,
        officialKey: "fr-afirev:FR:ABC:CPO",
      },
    ]);
  });
});

// #183: an observation source that cannot be read this run (HTTP 429 or 5xx,
// invalid JSON, an unexpected envelope, invalid observations) must not cost
// the run its other reports, nor fail `directory:non-idrr`.
describe("observation collection", () => {
  const healthy = sampleObservation({
    scheme: "OCPI_PARTY_ID",
    observationType: "INFRASTRUCTURE_OBSERVATION",
    authorityLevel: "SECONDARY",
  });

  it.each([
    ["an HTTP 429", () => Promise.reject(new Error("HTTP 429 while fetching dxp"))],
    ["an HTTP 503", () => Promise.reject(new Error("HTTP 503 while fetching dxp"))],
    ["invalid JSON", () => Promise.reject(new SyntaxError("Unexpected token < in JSON"))],
    ["a non-Error throw", () => Promise.reject("unexpected envelope")],
    [
      "invalid observations",
      () =>
        Promise.resolve([
          sampleObservation({
            sourceId: "ie-tii-dxp",
            scheme: "OCPI_PARTY_ID",
            observationType: "OFFICIAL_ASSIGNMENT",
            authorityLevel: "AUTHORITATIVE",
          }),
        ]),
    ],
  ])("reports a source stale after %s and keeps the others", async (_name, failing) => {
    const sources = [
      sampleSource(),
      observationSource("public-ocpi"),
      observationSource("ie-tii-dxp"),
    ];
    const loaders: Record<string, ObservationLoader> = {
      "public-ocpi": async () => [healthy],
      "ie-tii-dxp": failing,
    };

    const collection = await collectObservations(sources, (source) => loaders[source.id]);
    const reports = await createNonIdrrReportPayloads(
      sources,
      collection,
      "2026-06-15T00:00:00.000Z",
      [sampleOfficialRecord()],
    );

    expect(collection.succeededSourceIds).toEqual(["public-ocpi"]);
    expect(collection.observations).toEqual([healthy]);
    expect(reports.sourceHealthReport.sources).toEqual([
      expect.objectContaining({ sourceId: "fr-afirev", status: "current", latestError: null }),
      expect.objectContaining({
        sourceId: "ie-tii-dxp",
        status: "stale",
        observationCount: 0,
        latestError: expect.stringMatching(/./),
      }),
      expect.objectContaining({
        sourceId: "public-ocpi",
        status: "current",
        observationCount: 1,
        latestError: null,
      }),
    ]);
    expect(reports.additionsReport.additions.map((addition) => addition.sourceId)).toEqual([
      "public-ocpi",
    ]);
    expect(reports.conflictsReport.conflicts.map((conflict) => conflict.sourceId)).toEqual([
      "public-ocpi",
    ]);
  });

  it("names the failure in latestError", async () => {
    const collection = await collectObservations(
      [observationSource("ie-tii-dxp")],
      () => () => Promise.reject(new Error("HTTP 429 while fetching dxp")),
    );

    expect(collection.failures).toEqual({ "ie-tii-dxp": "HTTP 429 while fetching dxp" });
  });

  it("only loads enabled observation sources", async () => {
    const loaded: string[] = [];
    const disabled = observationSource("disabled-ocpi");
    disabled.publication.enabled = false;

    const collection = await collectObservations(
      [sampleSource(), disabled, observationSource("public-ocpi")],
      (source) => async () => {
        loaded.push(source.id);
        return [];
      },
    );

    expect(loaded).toEqual(["public-ocpi"]);
    expect(collection).toEqual({
      observations: [],
      succeededSourceIds: ["public-ocpi"],
      failures: {},
    });
  });
});

function collected(observations: IdentifierObservation[]): ObservationCollection {
  return { observations, succeededSourceIds: [], failures: {} };
}

function observationSource(id: string): SourceDefinition {
  const source = sampleSource();
  return {
    ...source,
    id,
    name: id,
    registry: { ...source.registry, observationType: "INFRASTRUCTURE_OBSERVATION" },
    publication: { ...source.publication, connector: id },
  };
}

function sampleObservation(
  overrides: Pick<IdentifierObservation, "scheme"> & {
    sourceId?: string;
    observationType: IdentifierObservation["source"]["observationType"];
    authorityLevel: IdentifierObservation["source"]["authorityLevel"];
  },
): IdentifierObservation {
  const sourceValue = "FR-ABC";
  const sourceId = overrides.sourceId ?? "public-ocpi";
  return {
    key: makeObservationKey({
      sourceId,
      scheme: overrides.scheme,
      countryCode: "FR",
      partyId: "ABC",
      role: "CPO",
      sourceRecordId: null,
      sourceValue,
    }),
    scheme: overrides.scheme,
    countryCode: "FR",
    partyId: "ABC",
    normalizedValue: "FRABC",
    role: "CPO",
    status: "ACTIVE",
    organization: { name: "Example", legalName: null, website: null },
    source: {
      sourceId,
      authorityLevel: overrides.authorityLevel,
      observationType: overrides.observationType,
      sourceRecordId: null,
      sourceValue,
      sourceUrl: "https://example.com/ocpi",
      evidenceUrl: null,
      firstSeenAt: "2026-06-15T00:00:00.000Z",
      lastSeenAt: "2026-06-15T00:00:00.000Z",
      retrievedAt: "2026-06-15T00:00:00.000Z",
    },
    confidence: { score: 0.5, reasons: ["test fixture"] },
    metadata: {},
  };
}

function sampleSource(): SourceDefinition {
  return {
    id: "fr-afirev",
    name: "AFIREV",
    authority: {
      id: "fr-afirev",
      name: "AFIREV",
      level: "AUTHORITATIVE",
      jurisdictions: ["FR"],
      homepageUrl: "https://afirev.fr/",
    },
    registry: {
      url: "https://afirev.fr/prefixes/consulter-l-annuaire/",
      observationType: "OFFICIAL_ASSIGNMENT",
      supportedRoles: ["CPO", "EMSP"],
    },
    reuse: {
      status: "unspecified",
      legalBasis: null,
      licence: null,
      attributionNotice: null,
      redistributionAllowed: null,
      notes: null,
    },
    publication: {
      connector: "fr-afirev",
      machineReadableUrl: "https://afirev.fr/prefixes/consulter-l-annuaire/",
      refreshSchedule: "weekly",
      enabled: true,
      verifiedAt: null,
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

function sampleOfficialRecord(): NormalizedRegistryRecord {
  return {
    key: "fr-afirev:FR:ABC:CPO",
    countryCode: "FR",
    partyId: "ABC",
    eMobilityId: "FRABC",
    role: "CPO",
    status: "ACTIVE",
    organization: { name: "Example", legalName: null, website: null },
    source: {
      registryId: "fr-afirev",
      official: true,
      sourceRecordId: "FRABC",
      sourceUrl: "https://afirev.fr/prefixes/consulter-l-annuaire/",
      sourceValue: "FRABC",
      firstSeenAt: "2026-06-15T00:00:00.000Z",
      lastSeenAt: "2026-06-15T00:00:00.000Z",
      retrievedAt: "2026-06-15T00:00:00.000Z",
    },
    metadata: {},
  };
}
