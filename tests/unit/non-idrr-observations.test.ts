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

// #183: the TII DXP (jurisdiction IE) shows Weev's locations under GB-WNI.
// gb-evroam:GB:WNI is another holder's INACTIVE tombstone; an observation is
// only compared with the official records of its own source's jurisdiction.
describe("non-IDRR reports scoped to the observing source's jurisdiction", () => {
  const dxp = { ...observationSource("ie-tii-dxp"), authority: jurisdictionAuthority("IE") };
  const ieTii = { ...sampleSource(), id: "ie-tii", authority: jurisdictionAuthority("IE") };
  const gbEvroam = { ...sampleSource(), id: "gb-evroam", authority: jurisdictionAuthority("GB") };
  const sources = [dxp, ieTii, gbEvroam];
  const tombstone = officialRecord("gb-evroam", "GB", "WNI", "Weev.ie Ltd", "INACTIVE");

  it("raises no conflict against another jurisdiction's register", async () => {
    const observation = locatedObservation("ie-tii-dxp", "GB", "WNI", "Weev");

    const reports = await createNonIdrrReportPayloads(
      sources,
      collected([observation]),
      "2026-06-15T00:00:00.000Z",
      [tombstone, officialRecord("ie-tii", "IE", "WNI", "Weev", "ACTIVE")],
    );

    expect(reports.conflictsReport.conflicts).toEqual([]);
    expect(reports.overlapReport.overlap).toEqual([]);
    expect(reports.additionsReport.additions).toMatchObject([
      { category: "INFRASTRUCTURE_USAGE", countryCode: "GB", partyId: "WNI" },
    ]);
  });

  it("still compares with the register of its own jurisdiction", async () => {
    const observation = locatedObservation("ie-tii-dxp", "IE", "EPO", "ePower");

    const reports = await createNonIdrrReportPayloads(
      sources,
      collected([observation]),
      "2026-06-15T00:00:00.000Z",
      [officialRecord("ie-tii", "IE", "EPO", "ePower", "ACTIVE")],
    );

    expect(reports.conflictsReport.conflicts).toMatchObject([
      { category: "OCPI_VS_EMI3_CONFUSION", officialKey: "ie-tii:IE:EPO:CPO" },
    ]);
  });

  it("ignores a record its register holds outside the observing jurisdiction", async () => {
    const observation = locatedObservation("ie-tii-dxp", "IE", "EPO", "ePower");

    const reports = await createNonIdrrReportPayloads(
      sources,
      collected([observation]),
      "2026-06-15T00:00:00.000Z",
      [officialRecord("gb-evroam", "IE", "EPO", "Someone else", "ACTIVE")],
    );

    expect(reports.conflictsReport.conflicts).toEqual([]);
    expect(reports.additionsReport.additions).toMatchObject([{ category: "INFRASTRUCTURE_USAGE" }]);
  });

  // A record whose register has no descriptor falls back to the observing
  // source's jurisdiction, so a missing descriptor cannot let another
  // jurisdiction's holder (the gb-evroam:GB:WNI tombstone) back in.
  it("compares with an undescribed register's record in the observing jurisdiction", async () => {
    const observation = locatedObservation("ie-tii-dxp", "IE", "EPO", "ePower");

    const reports = await createNonIdrrReportPayloads(
      sources,
      collected([observation]),
      "2026-06-15T00:00:00.000Z",
      [officialRecord("undescribed", "IE", "EPO", "ePower", "ACTIVE")],
    );

    expect(reports.conflictsReport.conflicts).toMatchObject([
      { category: "OCPI_VS_EMI3_CONFUSION", officialKey: "undescribed:IE:EPO:CPO" },
    ]);
  });

  it("ignores an undescribed register's record outside the observing jurisdiction", async () => {
    const observation = locatedObservation("ie-tii-dxp", "GB", "WNI", "Weev");

    const reports = await createNonIdrrReportPayloads(
      sources,
      collected([observation]),
      "2026-06-15T00:00:00.000Z",
      [officialRecord("undescribed", "GB", "WNI", "Weev.ie Ltd", "INACTIVE")],
    );

    expect(reports.conflictsReport.conflicts).toEqual([]);
    expect(reports.additionsReport.additions).toMatchObject([{ category: "INFRASTRUCTURE_USAGE" }]);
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
        Promise.resolve({
          observations: [
            sampleObservation({
              sourceId: "ie-tii-dxp",
              scheme: "OCPI_PARTY_ID",
              observationType: "OFFICIAL_ASSIGNMENT",
              authorityLevel: "AUTHORITATIVE",
            }),
          ],
          issues: [],
        }),
    ],
  ])("reports a source stale after %s and keeps the others", async (_name, failing) => {
    const observationSources = [observationSource("public-ocpi"), observationSource("ie-tii-dxp")];
    const loaders: Record<string, ObservationLoader> = {
      "public-ocpi": async () => ({ observations: [healthy], issues: [] }),
      "ie-tii-dxp": failing,
    };

    const collection = await collectObservations(
      observationSources,
      (source) => loaders[source.id],
    );
    const reports = await createNonIdrrReportPayloads(
      [sampleSource(), ...observationSources],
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
    expect(reports.additionsReport.staleSources).toEqual([
      { sourceId: "ie-tii-dxp", error: expect.stringMatching(/./), lastObservedAt: null },
    ]);
    expect(reports.additionsReport.additions.map((addition) => addition.carriedOver)).not.toContain(
      true,
    );
  });

  it("names the failure in latestError", async () => {
    const collection = await collectObservations(
      [observationSource("ie-tii-dxp")],
      () => () => Promise.reject(new Error("HTTP 429 while fetching dxp")),
    );

    expect(collection.failures).toEqual({ "ie-tii-dxp": "HTTP 429 while fetching dxp" });
  });

  // A source with no loader was not read: it is a failure, so the snapshot
  // carries its previous observations instead of dropping them.
  it("records an enabled source with no loader as a failure", async () => {
    const collection = await collectObservations(
      [observationSource("ie-tii-dxp"), observationSource("public-ocpi")],
      (source) =>
        source.id === "public-ocpi" ? async () => ({ observations: [], issues: [] }) : undefined,
    );

    expect(collection).toEqual({
      observations: [],
      succeededSourceIds: ["public-ocpi"],
      failures: { "ie-tii-dxp": "No observation connector for ie-tii-dxp" },
      rowIssues: { "public-ocpi": [] },
    });
  });

  // A register is never read as an observation source: a caller that hands
  // collectObservations the whole catalog fails instead of loading it.
  it("rejects a registry source", async () => {
    const loaded: string[] = [];

    await expect(
      collectObservations([observationSource("public-ocpi"), sampleSource()], (source) => {
        loaded.push(source.id);
        return async () => ({ observations: [], issues: [] });
      }),
    ).rejects.toThrow(/collectObservations takes observation sources only.*fr-afirev/);
    expect(loaded).toEqual([]);
  });

  it("only loads the enabled sources", async () => {
    const loaded: string[] = [];
    const disabled = observationSource("disabled-ocpi");
    disabled.publication.enabled = false;

    const collection = await collectObservations(
      [disabled, observationSource("public-ocpi")],
      (source) => async () => {
        loaded.push(source.id);
        return { observations: [], issues: [] };
      },
    );

    expect(loaded).toEqual(["public-ocpi"]);
    expect(collection).toEqual({
      observations: [],
      succeededSourceIds: ["public-ocpi"],
      failures: {},
      rowIssues: { "public-ocpi": [] },
    });
  });
});

function collected(observations: IdentifierObservation[]): ObservationCollection {
  return { observations, succeededSourceIds: [], failures: {}, rowIssues: {} };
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

function jurisdictionAuthority(jurisdiction: string): SourceDefinition["authority"] {
  return { ...sampleSource().authority, id: jurisdiction, jurisdictions: [jurisdiction] };
}

function locatedObservation(
  sourceId: string,
  countryCode: string,
  partyId: string,
  name: string,
): IdentifierObservation {
  const base = sampleObservation({
    sourceId,
    scheme: "OCPI_PARTY_ID",
    observationType: "INFRASTRUCTURE_OBSERVATION",
    authorityLevel: "SECONDARY",
  });
  const sourceValue = `${countryCode}-${partyId}`;
  return {
    ...base,
    key: makeObservationKey({
      sourceId,
      scheme: "OCPI_PARTY_ID",
      countryCode,
      partyId,
      role: "CPO",
      sourceRecordId: null,
      sourceValue,
    }),
    countryCode,
    partyId,
    normalizedValue: `${countryCode}${partyId}`,
    organization: { name, legalName: null, website: null },
    source: { ...base.source, sourceValue },
  };
}

function officialRecord(
  registryId: string,
  countryCode: string,
  partyId: string,
  name: string,
  status: NormalizedRegistryRecord["status"],
): NormalizedRegistryRecord {
  const base = sampleOfficialRecord();
  return {
    ...base,
    key: `${registryId}:${countryCode}:${partyId}:CPO`,
    countryCode,
    partyId,
    eMobilityId: `${countryCode}${partyId}`,
    status,
    organization: { name, legalName: null, website: null },
    source: { ...base.source, registryId },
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
