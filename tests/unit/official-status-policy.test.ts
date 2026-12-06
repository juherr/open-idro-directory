import { describe, expect, it } from "vitest";
import { applyOfficialStatusPolicy } from "../../src/application/official-status-policy.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";

describe("official status policy", () => {
  it("marks active non-official records unknown when the country has official records", () => {
    const records = applyOfficialStatusPolicy([
      sampleRecord({ key: "official:IE:BLK:CPO", countryCode: "IE", official: true }),
      sampleRecord({ key: "secondary:IE:BLK:CPO", countryCode: "IE", official: false }),
    ]);

    expect(records.map((record) => record.status)).toEqual(["ACTIVE", "UNKNOWN"]);
    expect(records[1]?.metadata.statusPolicy).toBe(
      "unknown-non-official-country-with-official-idro",
    );
  });

  it("keeps non-official records active when the country has no official records", () => {
    const records = applyOfficialStatusPolicy([
      sampleRecord({ key: "secondary:GB:ABC:CPO", countryCode: "GB", official: false }),
    ]);

    expect(records[0]?.status).toBe("ACTIVE");
  });

  it("does not change already inactive non-official records", () => {
    const records = applyOfficialStatusPolicy([
      sampleRecord({ key: "official:IE:BLK:CPO", countryCode: "IE", official: true }),
      sampleRecord({
        key: "secondary:IE:BLK:CPO",
        countryCode: "IE",
        official: false,
        status: "INACTIVE",
      }),
    ]);

    expect(records[1]?.status).toBe("INACTIVE");
    expect(records[1]?.metadata.statusPolicy).toBeUndefined();
  });

  it("keeps the upstream status of a rewritten record in its observation block", () => {
    const records = applyOfficialStatusPolicy([
      sampleRecord({ key: "official:IE:BLK:CPO", countryCode: "IE", official: true }),
      sampleRecord({ key: "secondary:IE:BLK:CPO", countryCode: "IE", official: false }),
    ]);

    expect(records[0]?.source.observation).not.toHaveProperty("status");
    expect(records[1]?.source.observation).toEqual({ ...LISTING, status: "ACTIVE" });
  });

  it("is idempotent, including on a record published before the upstream status existed", () => {
    const once = applyOfficialStatusPolicy([
      sampleRecord({ key: "official:IE:BLK:CPO", countryCode: "IE", official: true }),
      sampleRecord({ key: "secondary:IE:BLK:CPO", countryCode: "IE", official: false }),
    ]);
    const legacy = once.map((record) =>
      record.metadata.statusPolicy === undefined
        ? record
        : { ...record, source: { ...record.source, observation: LISTING } },
    );

    expect(applyOfficialStatusPolicy(once)).toEqual(once);
    // The legacy mark alone does not prove an upstream ACTIVE: the record is
    // left as published rather than given an inferred upstream status.
    expect(applyOfficialStatusPolicy(legacy)).toEqual(legacy);
  });

  // `mergeGeneratedRecords` carries the previous metadata forward, so a record
  // the policy no longer covers may still hold the marks of the last rewrite.
  it.each([
    { case: "rewritten", status: "UNKNOWN" as const, upstream: { status: "ACTIVE" as const } },
    { case: "fresh from the connector", status: "ACTIVE" as const },
  ])(
    "restores the upstream status of a record the policy no longer covers ($case)",
    ({ status, upstream }) => {
      const record = sampleRecord({
        key: "secondary:GB:ABC:CPO",
        countryCode: "GB",
        official: false,
      });
      const [restored] = applyOfficialStatusPolicy([
        {
          ...record,
          status,
          source: { ...record.source, observation: { ...LISTING, ...upstream } },
          metadata: { statusPolicy: "unknown-non-official-country-with-official-idro" },
        },
      ]);

      expect(restored).toEqual(record);
    },
  );

  it("leaves a record rewritten before the upstream status existed as published", () => {
    const record = sampleRecord({
      key: "secondary:GB:ABC:CPO",
      countryCode: "GB",
      official: false,
    });
    const legacy = {
      ...record,
      status: "UNKNOWN" as const,
      metadata: { statusPolicy: "unknown-non-official-country-with-official-idro" },
    };

    expect(applyOfficialStatusPolicy([legacy])).toEqual([legacy]);
  });
});

const LISTING = { kind: "CROSS_REGISTER_LISTING" as const, observingJurisdiction: "SE" };

function sampleRecord({
  key,
  countryCode,
  official,
  status = "ACTIVE",
}: {
  key: string;
  countryCode: string;
  official: boolean;
  status?: NormalizedRegistryRecord["status"];
}): NormalizedRegistryRecord {
  const partyId = key.split(":")[2] ?? "ABC";
  return {
    key,
    countryCode,
    partyId,
    eMobilityId: `${countryCode}${partyId}`,
    role: "CPO",
    status,
    organization: { name: "Example", legalName: null, website: null },
    source: {
      registryId: key.split(":")[0] ?? "source",
      official,
      sourceRecordId: `${countryCode}${partyId}`,
      sourceUrl: "https://example.com/register",
      sourceValue: `${countryCode}${partyId}`,
      firstSeenAt: "2026-06-16T00:00:00.000Z",
      lastSeenAt: "2026-06-16T00:00:00.000Z",
      retrievedAt: "2026-06-16T00:00:00.000Z",
      observation: official ? { kind: "ASSIGNMENT", observingJurisdiction: countryCode } : LISTING,
    },
    metadata: {},
  };
}
