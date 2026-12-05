import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { TiiConnector } from "../../src/connectors/ie-tii/tii.connector.js";
import { parseTiiSnapshot } from "../../src/connectors/ie-tii/tii.parser.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";
import { classifyIdentifierProvenance } from "../../src/domain/identifier-provenance.js";
import { observedSource } from "../../src/domain/registry-observation.js";
import {
  makeRegistryKey,
  type NormalizedRegistryRecord,
} from "../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";

const MARCH_FIXTURE = "tests/fixtures/ie-tii/idro-public-register.json";
const NOVEMBER_FIXTURE = "tests/fixtures/ie-tii/idro-public-register-2026-11-09.json";
const LATEST_FIXTURE = "tests/fixtures/ie-tii/idro-public-register-2026-11-30.json";

describe("TII parser", () => {
  it("parses the captured public register fixture", async () => {
    const body = await readFile("tests/fixtures/ie-tii/idro-public-register.json", "utf8");
    const result = await parseTiiSnapshot(body);

    expect(result.errors).toHaveLength(0);
    expect(result.records).toHaveLength(5);
    expect(result.records[1]).toMatchObject({
      legalEntityName: "Blink Charge Ireland Ltd",
      tradingName: "Blink Charging",
      idroIssuedPartyId: "IEBLK",
      isCpo: true,
      isEmsp: true,
    });
    expect(result.records[2]?.ocpiPartyIds).toEqual(["IEEGO"]);
    expect(result.records[3]).toMatchObject({
      legalEntityName: "Source EV Ireland Limited",
      tradingName: "Source EV Ireland Limited",
    });
  });

  it("parses the 9 November 2026 register", async () => {
    const result = await parseTiiSnapshot(await readFile(NOVEMBER_FIXTURE, "utf8"));

    expect(result.errors).toEqual([]);
    expect(result.records.map((record) => record.idroIssuedPartyId)).toEqual([
      "IEASP",
      "IEAPG",
      "IEBLK",
      "IECAR",
      "IECKE",
      "IEESB",
      "IEEXG",
      "IEEZO",
      "IEEZV",
      "IEGET",
      "IEGOC",
      "IEEPO",
      "IEIAC",
      "IEICP",
      "IEIOY",
      "IELDL",
      "IEMXL",
      "IE911",
      "IEHAC",
      "IEQPA",
      "IESIE",
      "IETSL",
      "IEEST",
      "IEWNI",
    ]);
    const byId = new Map(result.records.map((record) => [record.idroIssuedPartyId, record]));
    expect(byId.get("IEASP")).toMatchObject({
      legalEntityName: "Allspark Limited",
      tradingName: "Allspark Limited",
      ocpiPartyIds: [],
      isCpo: false,
      isEmsp: true,
    });
    expect(byId.get("IEAPG")).toMatchObject({
      legalEntityName: "Applegreen Electric IRL Service Areas Ltd",
      tradingName: "Applegreen Electric",
      isCpo: true,
      isEmsp: false,
    });
    // Upstream clips Source EV's trading name to its last word.
    expect(byId.get("IESIE")).toMatchObject({
      legalEntityName: "Source EV Ireland Limited",
      tradingName: "Limited",
    });
    expect(byId.get("IETSL")).toMatchObject({
      legalEntityName: "Tesla Motors Ireland Limited",
      tradingName: "Tesla Motors Ireland Limited",
      ocpiPartyIds: [],
      isCpo: true,
      isEmsp: false,
    });
    expect(byId.get("IEEZO")?.ocpiPartyIds).toEqual(["IEEGO"]);
    expect(byId.get("IEWNI")?.ocpiPartyIds).toEqual(["GBWNI"]);
  });

  it("parses the 30 November 2026 register, the edition the descriptor points at", async () => {
    const source = await loadSourceDefinition("ie-tii");
    const result = await parseTiiSnapshot(await readFile(LATEST_FIXTURE, "utf8"));

    expect(source.registry.url).toBe(
      "https://www.zevi.ie/sites/default/files/2026-11/20261130-IDRO-Public-Register.pdf",
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.records).toHaveLength(24);
    const byId = new Map(result.records.map((record) => [record.idroIssuedPartyId, record]));
    expect(byId.get("IESIE")).toMatchObject({
      legalEntityName: "Source EV Ireland Ltd",
      tradingName: "Source EV Ireland Ltd",
    });
    expect(byId.get("IETSL")).toMatchObject({
      legalEntityName: "Tesla Motors Ireland Ltd",
      tradingName: "Tesla Motors Ireland Ltd",
      isCpo: true,
      isEmsp: false,
    });
    expect(byId.get("IEASP")).toMatchObject({ isCpo: false, isEmsp: true });
    expect(byId.get("IEEZO")?.ocpiPartyIds).toEqual(["IEEGO"]);
    expect(byId.get("IEWNI")?.ocpiPartyIds).toEqual(["GBWNI"]);
  });

  it("keeps the March register rows whose cells wrap around the ID line", async () => {
    const result = await parseTiiSnapshot(await readFile(MARCH_FIXTURE, "utf8"));

    expect(result.records.map((record) => record.legalEntityName)).toEqual([
      "Applegreen Electric IRL Service Areas Ltd",
      "Blink Charge Ireland Ltd",
      "EZO Charging Limited",
      "Source EV Ireland Limited",
      "Weev Charging Limited",
    ]);
    expect(result.records.map((record) => record.tradingName)).toEqual([
      "Applegreen Electric",
      "Blink Charging",
      "EZO",
      "Source EV Ireland Limited",
      "Weev",
    ]);
  });

  it("normalizes CPO and EMSP rows", async () => {
    const source = await loadSourceDefinition("ie-tii");
    const connector = new TiiConnector();
    const result = await connector.normalize({
      source,
      retrievedAt: "2026-06-15T00:00:00.000Z",
      records: [
        {
          legalEntityName: "Blink Charge Ireland Ltd",
          tradingName: "Blink Charging",
          idroIssuedPartyId: "IEBLK",
          ocpiPartyIds: [],
          isCpo: true,
          isEmsp: true,
          registerDate: "2026-11-09",
          registerUrl: null,
        },
      ],
    });

    expect(result.records.map((record) => record.key)).toEqual([
      "ie-tii:IE:BLK:CPO",
      "ie-tii:IE:BLK:EMSP",
    ]);
  });
});

describe("TII cross-register listings", () => {
  it("publishes a foreign identifier as a listing observed in Ireland", async () => {
    const source = await loadSourceDefinition("ie-tii");
    const result = await new TiiConnector().normalize({
      source,
      retrievedAt: "2026-06-15T00:00:00.000Z",
      records: [tiiRow("IEBLK"), tiiRow("GBEVR")],
    });

    expect(result.warnings).toEqual([]);
    expect(result.records.map((record) => record.key)).toEqual([
      "ie-tii:IE:BLK:CPO",
      "ie-tii:GB:EVR:CPO",
    ]);
    expect(result.records[0]?.source).toMatchObject({
      official: true,
      observation: { kind: "ASSIGNMENT", observingJurisdiction: "IE" },
    });
    expect(result.records[1]?.source).toMatchObject({
      official: false,
      observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "IE" },
    });
  });
});

function tiiRow(idroIssuedPartyId: string) {
  return {
    legalEntityName: "Example Ltd",
    tradingName: "Example",
    idroIssuedPartyId,
    ocpiPartyIds: [],
    isCpo: true,
    isEmsp: false,
    registerDate: "2026-11-09",
    registerUrl: null,
  };
}

describe("TII register date", () => {
  it.each([
    [MARCH_FIXTURE, "2026-03-19"],
    [NOVEMBER_FIXTURE, "2026-11-09"],
    [LATEST_FIXTURE, "2026-11-30"],
  ])("reads the Last Updated date of %s", async (fixture, expected) => {
    const parsed = await parseTiiSnapshot(await readFile(fixture, "utf8"));
    const result = await new TiiConnector().normalize({
      source: await loadSourceDefinition("ie-tii"),
      retrievedAt: "2026-12-04T00:00:00.000Z",
      records: parsed.records,
    });

    expect(parsed.warnings).toEqual([]);
    expect(new Set(result.records.map((record) => record.metadata.tiiRegisterDate))).toEqual(
      new Set([expected]),
    );
  });

  it.each(["", "Last Updated: 31-February-2026", "Last Updated: 09-Novembre-2026"])(
    "warns when the register carries no readable date (%j)",
    async (replacement) => {
      const text = (await readFile(NOVEMBER_FIXTURE, "utf8")).replace(
        /Last Updated: 09-November-2026/,
        replacement,
      );
      const parsed = await parseTiiSnapshot(text);

      expect(parsed.records).toHaveLength(24);
      expect(parsed.records.every((record) => record.registerDate === null)).toBe(true);
      expect(parsed.warnings.map((warning) => warning.code)).toEqual(["TII_REGISTER_DATE_MISSING"]);
    },
  );
});

describe("TII trading name", () => {
  it("falls back to the legal name when the trading name is only a company form", async () => {
    const parsed = await parseTiiSnapshot(await readFile(NOVEMBER_FIXTURE, "utf8"));
    const result = await new TiiConnector().normalize({
      source: await loadSourceDefinition("ie-tii"),
      retrievedAt: "2026-12-04T00:00:00.000Z",
      records: parsed.records,
    });

    const sourceEv = recordFor(result.records, "ie-tii:IE:SIE:CPO");
    expect(sourceEv.organization).toMatchObject({
      name: "Source EV Ireland Limited",
      legalName: "Source EV Ireland Limited",
    });
    expect(sourceEv.metadata.tiiTradingName).toBe("Limited");
    const suffixWarnings = result.warnings.filter(
      (warning) => warning.code === "TII_TRADING_NAME_SUFFIX_ONLY",
    );
    expect(suffixWarnings).toHaveLength(1);
    expect(suffixWarnings[0]?.message).toContain("IESIE");
  });

  it.each(["Ltd", "ltd.", "LIMITED"])("treats %s as a company form", async (tradingName) => {
    const result = await new TiiConnector().normalize({
      source: await loadSourceDefinition("ie-tii"),
      retrievedAt: "2026-12-04T00:00:00.000Z",
      records: [{ ...tiiRow("IEBLK"), tradingName }],
    });

    expect(result.records[0]?.organization.name).toBe("Example Ltd");
  });

  it("keeps a trading name that only ends with a company form", async () => {
    const result = await new TiiConnector().normalize({
      source: await loadSourceDefinition("ie-tii"),
      retrievedAt: "2026-12-04T00:00:00.000Z",
      records: [{ ...tiiRow("IEBLK"), tradingName: "Maxol Ltd" }],
    });

    expect(result.records[0]?.organization.name).toBe("Maxol Ltd");
    expect(result.warnings).toEqual([]);
  });
});

describe("TII alternative OCPI party IDs", () => {
  it("keeps them in metadata, never as records", async () => {
    const records = await normalizedNovemberRecords();

    const keys = records.map((record) => record.key);
    expect(keys.filter((key) => key.includes("IE:EGO"))).toEqual([]);
    expect(keys.filter((key) => key.includes(":GB:"))).toEqual([]);
    expect(
      records.filter((record) => record.source.observation?.kind === "CROSS_REGISTER_LISTING"),
    ).toEqual([]);
    expect(recordFor(records, "ie-tii:IE:EZO:CPO").metadata.tiiOcpiPartyIds).toBe("IEEGO");
    expect(recordFor(records, "ie-tii:IE:WNI:CPO").metadata.tiiOcpiPartyIds).toBe("GBWNI");
  });

  it("gives no issuing confirmation to the GB identifiers they name", async () => {
    const tiiRecords = await normalizedNovemberRecords();
    const ieTii = await loadSourceDefinition("ie-tii");
    const gbEvroam = await loadSourceDefinition("gb-evroam");
    // GB-WNI is Weev's EV Roam identifier; GB-EGO belongs to EasyGo, another
    // holder than EZO, whose alternative ID is IE-EGO.
    const evroamRecords = ["WNI", "EGO"].map((partyId) =>
      evroamRecord(gbEvroam, recordFor(tiiRecords, "ie-tii:IE:WNI:CPO"), partyId),
    );

    const classification = classifyIdentifierProvenance(
      [...tiiRecords, ...evroamRecords],
      [ieTii, gbEvroam],
      { "ie-tii": "CURRENT", "gb-evroam": "CURRENT" },
    );

    expect(classification.get("GB:WNI:CPO")?.confirmedBy).toEqual(["gb-evroam"]);
    expect(classification.get("GB:EGO:CPO")?.confirmedBy).toEqual(["gb-evroam"]);
    expect(classification.get("IE:EGO:CPO")).toBeUndefined();
    expect(classification.get("IE:WNI:CPO")?.confirmedBy).toEqual(["ie-tii"]);
  });
});

async function normalizedNovemberRecords() {
  const source = await loadSourceDefinition("ie-tii");
  const connector = new TiiConnector();
  const parsed = await parseTiiSnapshot(await readFile(NOVEMBER_FIXTURE, "utf8"));
  const result = await connector.normalize({
    source,
    retrievedAt: "2026-12-04T00:00:00.000Z",
    records: parsed.records,
  });
  return result.records;
}

function recordFor(records: readonly NormalizedRegistryRecord[], key: string) {
  const record = records.find((candidate) => candidate.key === key);
  if (!record) throw new Error(`Missing record ${key}`);
  return record;
}

function evroamRecord(
  source: SourceDefinition,
  template: NormalizedRegistryRecord,
  partyId: string,
): NormalizedRegistryRecord {
  return {
    ...template,
    key: makeRegistryKey(source.id, "GB", partyId, "CPO"),
    countryCode: "GB",
    partyId,
    eMobilityId: `GB${partyId}`,
    source: {
      ...template.source,
      registryId: source.id,
      sourceRecordId: `GB${partyId}`,
      ...observedSource(source, "GB"),
    },
    metadata: {},
  };
}
