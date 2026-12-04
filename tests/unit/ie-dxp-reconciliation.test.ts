import { readFile } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  normalizeOrganizationName,
  reconcileIeDxp,
  type IeDxpReconciliationInput,
} from "../../src/application/ie-dxp-reconciliation.js";
import { createTiiDxpConnector } from "../../src/connectors/ie-tii-dxp/index.js";
import { registerAlternativePartyIdObservations } from "../../src/connectors/ie-tii/index.js";
import type { IdentifierObservation } from "../../src/domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";

const RETRIEVED_AT = "2026-12-04T10:00:00.000Z";
const GENERATED_AT = "2026-12-04T11:00:00.000Z";

let source: SourceDefinition;
let dxpObservations: IdentifierObservation[];

beforeAll(async () => {
  source = await loadSourceDefinition("ie-tii-dxp");
  const body = await readFile(path.join("tests", "fixtures", "ie-tii-dxp", "static.json"), "utf8");
  const connector = createTiiDxpConnector();
  const parsed = await connector.parse({ source, body, retrievedAt: RETRIEVED_AT });
  const normalized = await connector.normalize({
    source,
    records: parsed.records,
    retrievedAt: RETRIEVED_AT,
  });
  dxpObservations = normalized.observations;
});

// The fixture holds EPO, EZO (locations under IE-EGO), WNI (under GB-WNI)
// and QPA. The register below lists EPO, EZO, WNI and CKE.
function register(overrides: { ezoLegalName?: string; wniAlternatives?: string | null } = {}) {
  return [
    record("ie-tii", "IE", "EPO", "ePower", "Hall Power Limited", null),
    record("ie-tii", "IE", "EZO", "EZO", overrides.ezoLegalName ?? "EZO Charging Ltd.", "IEEGO"),
    record(
      "ie-tii",
      "IE",
      "WNI",
      "Weev",
      "Weev Charging Limited",
      overrides.wniAlternatives === undefined ? "GBWNI" : overrides.wniAlternatives,
    ),
    record("ie-tii", "IE", "CKE", "Circle K", "Circle K Energy Ltd (ROI)", null),
  ];
}

function input(records: NormalizedRegistryRecord[]): IeDxpReconciliationInput {
  return {
    source,
    dxpObservations,
    officialRecords: records,
    registerAlternatives: registerAlternativePartyIdObservations(records),
    generatedAt: GENERATED_AT,
    retrievedAt: RETRIEVED_AT,
  };
}

function summary(report: ReturnType<typeof reconcileIeDxp>) {
  return report.items.map((item) =>
    [item.category, item.idroId, item.locationPartyId].filter(Boolean).join(" "),
  );
}

describe("IE DXP reconciliation", () => {
  it("files every DXP CPO and every register CPO in its category", () => {
    const report = reconcileIeDxp(input(register({ ezoLegalName: "EZO Charge Limited" })));

    expect(summary(report)).toEqual([
      "IDRO_ID_CONFIRMED IE-EPO",
      "IDRO_ID_CONFIRMED IE-EZO",
      "IDRO_ID_CONFIRMED IE-WNI",
      "IDRO_ID_NOT_IN_REGISTER IE-QPA",
      "ALTERNATIVE_ID_CORROBORATED IE-EZO IE-EGO",
      "ALTERNATIVE_ID_CORROBORATED IE-WNI GB-WNI",
      "REGISTER_CPO_NOT_IN_DXP IE-CKE",
      "NAME_DIFFERS IE-EZO",
    ]);
    expect(report.counts).toEqual({
      IDRO_ID_CONFIRMED: 3,
      IDRO_ID_NOT_IN_REGISTER: 1,
      ALTERNATIVE_ID_CORROBORATED: 2,
      ALTERNATIVE_ID_UNDECLARED: 0,
      REGISTER_CPO_NOT_IN_DXP: 1,
      NAME_DIFFERS: 1,
    });
  });

  it("carries the identifiers and the evidence of each item", () => {
    const report = reconcileIeDxp(input(register({ ezoLegalName: "EZO Charge Limited" })));
    const byCategory = (category: string) =>
      report.items.filter((item) => item.category === category);

    expect(byCategory("ALTERNATIVE_ID_CORROBORATED")[0]).toMatchObject({
      idroId: "IE-EZO",
      locationPartyId: "IE-EGO",
      registerKey: "ie-tii:IE:EZO:CPO",
      register: { alternativePartyIds: ["IE-EGO"] },
      evidence: {
        dxpObservationKeys: [expect.stringMatching(/^ie-tii-dxp:OCPI_PARTY_ID:IE:EGO:CPO:/)],
        registerObservationKey: "ie-tii:OCPI_PARTY_ID:IE:EGO:CPO:IEEZO",
      },
    });
    expect(byCategory("REGISTER_CPO_NOT_IN_DXP")[0]).toMatchObject({
      idroId: "IE-CKE",
      registerKey: "ie-tii:IE:CKE:CPO",
      dxp: null,
      note: expect.stringContaining("not deregistration"),
    });
    expect(byCategory("NAME_DIFFERS")[0]?.nameComparisons).toEqual([
      {
        field: "legalName",
        dxp: "EZO Charging Limited",
        register: "EZO Charge Limited",
        normalizedDxp: "ezo charging",
        normalizedRegister: "ezo charge",
      },
    ]);
  });

  it("files a location party ID the register does not declare as undeclared", () => {
    const report = reconcileIeDxp(input(register({ wniAlternatives: null })));

    expect(summary(report)).toContain("ALTERNATIVE_ID_UNDECLARED IE-WNI GB-WNI");
    expect(report.counts.ALTERNATIVE_ID_CORROBORATED).toBe(1);
  });

  it("states the DXP source, its CC BY attribution and the retrieval time", () => {
    const report = reconcileIeDxp(input(register()));

    expect(report).toMatchObject({
      generatedAt: GENERATED_AT,
      retrievedAt: RETRIEVED_AT,
      sourceId: "ie-tii-dxp",
      sourceUrl: "https://dxp.tii.ie/ocpi/static",
      registerSourceId: "ie-tii",
      attribution: {
        notice: source.reuse.attributionNotice,
        licence: "Creative Commons Attribution 4.0 International (CC BY 4.0)",
        licenceUrl: "https://creativecommons.org/licenses/by/4.0/legalcode",
      },
    });
  });

  it("never reads gb-evroam's GB:WNI tombstone nor EasyGo's GB:EGO", () => {
    const homonyms = [
      record("gb-evroam", "GB", "WNI", "Weev.ie Ltd", "Weev.ie Ltd", "GBWNI", "INACTIVE"),
      record("gb-evroam", "GB", "EGO", "EasyGo Charging Limited", null, "IEEGO"),
      record("gb-evroam", "IE", "QPA", "Q-Park", null, null),
    ];

    const without = reconcileIeDxp(input(register({ wniAlternatives: null })));
    const withHomonyms = reconcileIeDxp(
      input([...register({ wniAlternatives: null }), ...homonyms]),
    );

    expect(withHomonyms).toEqual(without);
  });

  it("is deterministic whatever the input order", () => {
    const forward = reconcileIeDxp(input(register()));
    const reversed = reconcileIeDxp({
      ...input([...register()].reverse()),
      dxpObservations: [...dxpObservations].reverse(),
    });

    expect(reversed).toEqual(forward);
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward));
  });
});

describe("organization name normalization", () => {
  it.each([
    ["InstaVolt Europe Ltd", "InstaVolt Europe Limited", true],
    ["Tesla Motors Ireland Limited", "Tesla Motors Ireland", true],
    ["Q-Park Recharge Ireland Ltd.", "Q Park Recharge Ireland DAC", true],
    ["Blink Charging Ireland Ltd.", "Blink Charge Ireland Ltd", false],
    ["Circle K Ireland", "Circle K Energy Ltd (ROI)", false],
  ])("%s vs %s: same name %s", (left, right, same) => {
    expect(normalizeOrganizationName(left) === normalizeOrganizationName(right)).toBe(same);
  });
});

function record(
  registryId: string,
  countryCode: string,
  partyId: string,
  name: string,
  legalName: string | null,
  alternatives: string | null,
  status: NormalizedRegistryRecord["status"] = "ACTIVE",
): NormalizedRegistryRecord {
  const eMobilityId = `${countryCode}${partyId}`;
  return {
    key: `${registryId}:${countryCode}:${partyId}:CPO`,
    countryCode,
    partyId,
    eMobilityId,
    role: "CPO",
    status,
    organization: { name, legalName, website: null },
    source: {
      registryId,
      official: true,
      sourceRecordId: eMobilityId,
      sourceUrl: "https://www.zevi.ie/register.pdf",
      sourceValue: eMobilityId,
      firstSeenAt: RETRIEVED_AT,
      lastSeenAt: RETRIEVED_AT,
      retrievedAt: RETRIEVED_AT,
    },
    metadata: alternatives ? { tiiOcpiPartyIds: alternatives } : {},
  };
}
