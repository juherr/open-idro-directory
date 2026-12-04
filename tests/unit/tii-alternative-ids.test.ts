import { describe, expect, it } from "vitest";
import { registerAlternativePartyIdObservations } from "../../src/connectors/ie-tii/index.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import { validateObservations } from "../../src/validation/observation-validator.js";

const RETRIEVED_AT = "2026-12-04T10:00:00.000Z";
const REGISTER_URL =
  "https://www.zevi.ie/sites/default/files/2026-11/20261130-IDRO-Public-Register.pdf";

describe("Irish IDRO register alternative party IDs", () => {
  it("emits one OCPI party ID directory entry per alternative ID of a CPO", () => {
    const observations = registerAlternativePartyIdObservations([
      tiiRecord("WNI", "CPO", "GBWNI", "Weev Charging Limited"),
      tiiRecord("EZO", "CPO", "IEEGO", "EZO Charging Limited"),
    ]);

    expect(validateObservations(observations)).toEqual([]);
    expect(observations.map((observation) => observation.key)).toEqual([
      "ie-tii:OCPI_PARTY_ID:GB:WNI:CPO:IEWNI",
      "ie-tii:OCPI_PARTY_ID:IE:EGO:CPO:IEEZO",
    ]);
    expect(observations[1]).toMatchObject({
      scheme: "OCPI_PARTY_ID",
      countryCode: "IE",
      partyId: "EGO",
      normalizedValue: "IEEGO",
      role: "CPO",
      organization: { legalName: "EZO Charging Limited" },
      source: {
        sourceId: "ie-tii",
        observationType: "OFFICIAL_DIRECTORY_ENTRY",
        sourceRecordId: "IEEZO",
        sourceValue: "IEEGO",
        sourceUrl: REGISTER_URL,
      },
      metadata: { idroIssuedEmobilityId: "IEEZO" },
    });
  });

  it("emits nothing for a record without alternative IDs", () => {
    expect(registerAlternativePartyIdObservations([tiiRecord("EPO", "CPO", "", "Hall")])).toEqual(
      [],
    );
  });

  it("reads only the CPO records of the Irish register", () => {
    const evroam = tiiRecord("EGO", "CPO", "IEEGO", "EasyGo");
    const observations = registerAlternativePartyIdObservations([
      tiiRecord("EZO", "EMSP", "IEEGO", "EZO Charging Limited"),
      {
        ...evroam,
        key: "gb-evroam:GB:EGO:CPO",
        source: { ...evroam.source, registryId: "gb-evroam" },
      },
    ]);

    expect(observations).toEqual([]);
  });

  it("does not change the records", () => {
    const record = tiiRecord("EZO", "CPO", "IEEGO", "EZO Charging Limited");
    const before = structuredClone(record);

    registerAlternativePartyIdObservations([record]);

    expect(record).toEqual(before);
  });
});

function tiiRecord(
  partyId: string,
  role: "CPO" | "EMSP",
  alternatives: string,
  legalName: string,
): NormalizedRegistryRecord {
  return {
    key: `ie-tii:IE:${partyId}:${role}`,
    countryCode: "IE",
    partyId,
    eMobilityId: `IE${partyId}`,
    role,
    status: "ACTIVE",
    organization: { name: legalName, legalName, website: null },
    source: {
      registryId: "ie-tii",
      official: true,
      sourceRecordId: `IE${partyId}`,
      sourceUrl: REGISTER_URL,
      sourceValue: `IE${partyId}`,
      firstSeenAt: RETRIEVED_AT,
      lastSeenAt: RETRIEVED_AT,
      retrievedAt: RETRIEVED_AT,
    },
    metadata: { tiiOcpiPartyIds: alternatives },
  };
}
