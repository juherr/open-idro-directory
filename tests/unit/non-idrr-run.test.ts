import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { formatNonIdrrSummary, runNonIdrrReports } from "../../src/application/non-idrr-run.js";
import type { ObservationLoaderFactory } from "../../src/application/observation-collection.js";
import { createTiiDxpConnector } from "../../src/connectors/ie-tii-dxp/index.js";
import type { IdentifierObservation } from "../../src/domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";

const RETRIEVED_AT = "2026-12-04T10:00:00.000Z";
const GENERATED_AT = "2026-12-04T11:00:00.000Z";
const PREVIOUS_REPORT = '{"previous": true}\n';

let dxp: SourceDefinition;
let dxpObservations: IdentifierObservation[];
let dataDir: string;

beforeAll(async () => {
  dxp = await loadSourceDefinition("ie-tii-dxp");
  const body = await readFile(path.join("tests", "fixtures", "ie-tii-dxp", "static.json"), "utf8");
  const connector = createTiiDxpConnector();
  const parsed = await connector.parse({ source: dxp, body, retrievedAt: RETRIEVED_AT });
  dxpObservations = (
    await connector.normalize({ source: dxp, records: parsed.records, retrievedAt: RETRIEVED_AT })
  ).observations;
});

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "oidr-non-idrr-run-"));
  await mkdir(path.join(dataDir, "reports"), { recursive: true });
  await writeFile(path.join(dataDir, "registry.json"), JSON.stringify([ieTiiRecord("EPO")]));
  await writeFile(path.join(dataDir, "reports", "ie-dxp-reconciliation.json"), PREVIOUS_REPORT);
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

const readReport = async (name: string) =>
  JSON.parse(await readFile(path.join(dataDir, "reports", name), "utf8"));

describe("non-IDRR reports run", () => {
  it("writes the IE DXP reconciliation when the DXP was read", async () => {
    const loaderFor: ObservationLoaderFactory = () => async () => dxpObservations;

    const result = await runNonIdrrReports({
      sources: [dxp],
      loaderFor,
      dataDir,
      generatedAt: GENERATED_AT,
    });

    const reconciliation = await readReport("ie-dxp-reconciliation.json");
    expect(reconciliation).toMatchObject({
      generatedAt: GENERATED_AT,
      retrievedAt: RETRIEVED_AT,
      counts: { IDRO_ID_CONFIRMED: 1, IDRO_ID_NOT_IN_REGISTER: 3 },
    });
    expect(result.reconciliation?.counts).toEqual(reconciliation.counts);
    expect(result.staleSources).toEqual({});
    const additions = await readReport("non-idrr-additions.json");
    expect(additions.additions.length).toBeGreaterThan(0);
    expect(additions.attributions).toEqual([
      expect.objectContaining({ sourceId: "ie-tii-dxp", notice: dxp.reuse.attributionNotice }),
    ]);
  });

  it("leaves the previous reconciliation untouched when the DXP cannot be read", async () => {
    const loaderFor: ObservationLoaderFactory = () => () =>
      Promise.reject(new Error("HTTP 503 while fetching dxp"));

    const result = await runNonIdrrReports({
      sources: [dxp],
      loaderFor,
      dataDir,
      generatedAt: GENERATED_AT,
    });

    expect(
      await readFile(path.join(dataDir, "reports", "ie-dxp-reconciliation.json"), "utf8"),
    ).toBe(PREVIOUS_REPORT);
    expect(result.reconciliation).toBeNull();
    expect(result.staleSources).toEqual({ "ie-tii-dxp": "HTTP 503 while fetching dxp" });
    expect((await readReport("source-health.json")).sources).toEqual([
      expect.objectContaining({
        sourceId: "ie-tii-dxp",
        status: "stale",
        latestError: "HTTP 503 while fetching dxp",
      }),
    ]);
    const additions = await readReport("non-idrr-additions.json");
    expect(additions).toMatchObject({ generatedAt: GENERATED_AT, additions: [], attributions: [] });
    expect(formatNonIdrrSummary(result)).toContain(
      "ie-tii-dxp stale (HTTP 503 while fetching dxp)",
    );
  });

  it.each([
    ["is missing", null],
    ["holds no ie-tii CPO record", "[]"],
  ])("keeps the previous reconciliation when the register %s", async (_case, registry) => {
    const registryPath = path.join(dataDir, "registry.json");
    if (registry === null) await rm(registryPath);
    else await writeFile(registryPath, registry);
    const loaderFor: ObservationLoaderFactory = () => async () => dxpObservations;

    const result = await runNonIdrrReports({
      sources: [dxp],
      loaderFor,
      dataDir,
      generatedAt: GENERATED_AT,
    });

    expect(
      await readFile(path.join(dataDir, "reports", "ie-dxp-reconciliation.json"), "utf8"),
    ).toBe(PREVIOUS_REPORT);
    expect(result.reconciliation).toBeNull();
    expect(result.reconciliationSkipped).toBe("no ie-tii CPO record in registry.json");
    expect(formatNonIdrrSummary(result)).toContain(
      "IE DXP reconciliation not rewritten (no ie-tii CPO record in registry.json)",
    );
  });
});

function ieTiiRecord(partyId: string): NormalizedRegistryRecord {
  return {
    key: `ie-tii:IE:${partyId}:CPO`,
    countryCode: "IE",
    partyId,
    eMobilityId: `IE${partyId}`,
    role: "CPO",
    status: "ACTIVE",
    organization: { name: "ePower", legalName: "Hall Power Ltd", website: null },
    source: {
      registryId: "ie-tii",
      official: true,
      sourceRecordId: `IE${partyId}`,
      sourceUrl: "https://www.zevi.ie/register.pdf",
      sourceValue: `IE${partyId}`,
      firstSeenAt: RETRIEVED_AT,
      lastSeenAt: RETRIEVED_AT,
      retrievedAt: RETRIEVED_AT,
    },
    metadata: {},
  };
}
