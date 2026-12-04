import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createObservationLoaderFactory } from "../../src/application/observation-loading.js";
import { createTiiDxpConnector } from "../../src/connectors/ie-tii-dxp/index.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";
import { validateObservations } from "../../src/validation/observation-validator.js";

const FIXTURE = path.join("tests", "fixtures", "ie-tii-dxp", "static.json");
const RETRIEVED_AT = "2026-12-04T10:00:00.000Z";
const DXP_URL = "https://dxp.tii.ie/ocpi/static";

let source: SourceDefinition;
let body: string;

beforeAll(async () => {
  source = await loadSourceDefinition("ie-tii-dxp");
  body = await readFile(FIXTURE, "utf8");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function observe(snapshot = body) {
  const connector = createTiiDxpConnector();
  const parsed = await connector.parse({ source, body: snapshot, retrievedAt: RETRIEVED_AT });
  const normalized = await connector.normalize({
    source,
    records: parsed.records,
    retrievedAt: RETRIEVED_AT,
  });
  return { parsed, normalized };
}

describe("ie-tii-dxp descriptor", () => {
  it("is an enabled CPO-only infrastructure observation source of a secondary authority", () => {
    expect(source.registry).toMatchObject({
      url: DXP_URL,
      observationType: "INFRASTRUCTURE_OBSERVATION",
      supportedRoles: ["CPO"],
    });
    expect(source.authority).toMatchObject({ level: "SECONDARY", jurisdictions: ["IE"] });
    expect(source.publication).toMatchObject({ connector: "ie-tii-dxp", enabled: true });
    expect(source.reuse.licence?.name).toContain("CC BY 4.0");
  });
});

describe("ie-tii-dxp parser", () => {
  it("reads the CPO envelope", async () => {
    const { parsed } = await observe();

    expect(parsed.errors).toEqual([]);
    expect(parsed.records.map((record) => record.idroId)).toEqual([
      "IE-EPO",
      "IE-EZO",
      "IE-QPA",
      "IE-WNI",
    ]);
    expect(parsed.records.find((record) => record.idroId === "IE-EZO")).toMatchObject({
      legalEntityName: "EZO Charging Limited",
      tradingName: "EZO",
      locationPartyIds: ["IE-EGO"],
      websites: ["https://ezo.ie/"],
    });
  });

  it.each([
    ["a missing envelope", "{}"],
    ["a non-array envelope", '{"cpo":{}}'],
    ["invalid JSON", "<html>rate limited</html>"],
  ])("rejects %s", async (_, snapshot) => {
    const { parsed } = await observe(snapshot);

    expect(parsed.records).toEqual([]);
    expect(parsed.errors.map((error) => error.code)).toEqual(["DXP_INVALID_SNAPSHOT"]);
  });

  it("rejects a malformed idro_id as a row error and keeps the other rows", async () => {
    const snapshot = JSON.stringify({
      cpo: [
        { idro_id: "IEEPO", legal_entity_name: "Bad", trading_name: null, locations: [] },
        { idro_id: "IE*EPO", legal_entity_name: "Hall Power Ltd", trading_name: null },
      ],
    });

    const { parsed } = await observe(snapshot);

    expect(parsed.errors.map((error) => error.code)).toEqual(["DXP_INVALID_IDRO_ID"]);
    expect(parsed.records.map((record) => record.idroId)).toEqual(["IE-EPO"]);
  });
});

describe("ie-tii-dxp normalization", () => {
  it("emits one IDRO operator ID and one OCPI party ID per location party", async () => {
    const { normalized } = await observe();

    expect(normalized.errors).toEqual([]);
    expect(validateObservations(normalized.observations)).toEqual([]);
    expect(normalized.observations.map((observation) => observation.key)).toEqual([
      "ie-tii-dxp:EMI3_OPERATOR_ID:IE:EPO:CPO:IE-EPO",
      "ie-tii-dxp:EMI3_OPERATOR_ID:IE:EZO:CPO:IE-EZO",
      "ie-tii-dxp:EMI3_OPERATOR_ID:IE:QPA:CPO:IE-QPA",
      "ie-tii-dxp:EMI3_OPERATOR_ID:IE:WNI:CPO:IE-WNI",
      "ie-tii-dxp:OCPI_PARTY_ID:GB:WNI:CPO:IE-WNI",
      "ie-tii-dxp:OCPI_PARTY_ID:IE:EGO:CPO:IE-EZO",
      "ie-tii-dxp:OCPI_PARTY_ID:IE:EPO:CPO:IE-EPO",
      "ie-tii-dxp:OCPI_PARTY_ID:IE:QPA:CPO:IE-QPA",
    ]);
    for (const observation of normalized.observations) {
      expect(observation.role).toBe("CPO");
      expect(observation.source).toMatchObject({
        sourceId: "ie-tii-dxp",
        authorityLevel: "SECONDARY",
        observationType: "INFRASTRUCTURE_OBSERVATION",
        evidenceUrl: DXP_URL,
      });
    }
  });

  it("surfaces the alternative party IDs the CPOs publish their locations under", async () => {
    const { normalized } = await observe();
    const ocpi = normalized.observations.filter((o) => o.scheme === "OCPI_PARTY_ID");

    expect(ocpi.find((o) => o.source.sourceRecordId === "IE-EZO")).toMatchObject({
      countryCode: "IE",
      partyId: "EGO",
      normalizedValue: "IEEGO",
      organization: { legalName: "EZO Charging Limited", name: "EZO" },
    });
    expect(ocpi.find((o) => o.source.sourceRecordId === "IE-WNI")).toMatchObject({
      countryCode: "GB",
      partyId: "WNI",
      normalizedValue: "GBWNI",
      organization: { legalName: "Weev Charging Limited", name: "Weev", website: null },
    });
  });

  it("is deterministic and sorted", async () => {
    const first = (await observe()).normalized.observations;
    const second = (await observe()).normalized.observations;

    expect(second).toEqual(first);
    const keys = first.map((observation) => observation.key);
    expect(keys).toEqual([...keys].sort());
  });

  it("never extracts location owners or suboperators", async () => {
    expect(body).toContain("Talbot Hotel Group");
    expect(body).toContain("Pharmacy");
    expect(body).toContain("suboperator");
    const { parsed, normalized } = await observe();

    const output = JSON.stringify({ records: parsed.records, normalized });
    expect(output).not.toContain("Talbot Hotel Group");
    expect(output).not.toContain("Pharmacy");
    expect(output).not.toContain("Ardee River Car Park");
    expect(output).not.toMatch(/owner|suboperator/i);
  });
});

describe("observation loader factory", () => {
  let dataDir: string;

  afterEach(async () => {
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  async function loaderFor() {
    dataDir = await mkdtemp(path.join(tmpdir(), "ie-tii-dxp-"));
    const load = createObservationLoaderFactory({ dataDir })(source);
    if (!load) throw new Error("no loader for ie-tii-dxp");
    return load;
  }

  it("fetches, keeps the raw snapshot and returns the observations", async () => {
    stubFetch(200, body);
    const load = await loaderFor();

    const observations = await load(source);

    expect(observations).toHaveLength(8);
    const metadata = JSON.parse(
      await readFile(path.join(dataDir, "raw", "ie-tii-dxp", "current", "metadata.json"), "utf8"),
    );
    expect(metadata).toMatchObject({ sourceId: "ie-tii-dxp", finalUrl: DXP_URL });
  });

  it("throws on an HTTP failure", async () => {
    stubFetch(404, "not found");
    const load = await loaderFor();

    await expect(load(source)).rejects.toThrow("HTTP 404");
  });

  it("throws on invalid JSON", async () => {
    stubFetch(200, "<html>maintenance</html>");
    const load = await loaderFor();

    await expect(load(source)).rejects.toThrow(/ie-tii-dxp/);
  });

  it("has no loader for a source without an observation connector", () => {
    const registry = { ...source, publication: { ...source.publication, connector: "ie-tii" } };

    expect(createObservationLoaderFactory()(registry)).toBeUndefined();
  });
});

function stubFetch(status: number, responseBody: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const response = new Response(responseBody, {
        status,
        headers: { "content-type": "application/json" },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    }),
  );
}
