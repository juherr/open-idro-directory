import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { formatNonIdrrSummary, runNonIdrrReports } from "../../src/application/non-idrr-run.js";
import type { ObservationLoaderFactory } from "../../src/application/observation-collection.js";
import type { IdentifierObservation } from "../../src/domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";
import { DXP_RETRIEVED_AT as RETRIEVED_AT, loadDxpFixture } from "./support/ie-tii-dxp.js";

const GENERATED_AT = "2026-12-04T11:00:00.000Z";
const LATER_RUN_AT = "2026-12-11T11:00:00.000Z";
/** More than 30 days after RETRIEVED_AT: carried observations have expired. */
const EXPIRY_RUN_AT = "2027-01-04T11:00:00.000Z";
const PREVIOUS_REPORT = '{"previous": true}\n';

let dxp: SourceDefinition;
let dxpObservations: IdentifierObservation[];
let dataDir: string;

beforeAll(async () => {
  ({ source: dxp, observations: dxpObservations } = await loadDxpFixture());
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

const readRawReport = (name: string) => readFile(path.join(dataDir, "reports", name), "utf8");
const readReport = async (name: string) => JSON.parse(await readRawReport(name));
const run = (loaderFor: ObservationLoaderFactory, generatedAt = GENERATED_AT) =>
  runNonIdrrReports({
    registrySources: [],
    observationSources: [dxp],
    loaderFor,
    dataDir,
    generatedAt,
  });
const dxpLoader: ObservationLoaderFactory = () => async () => ({
  observations: dxpObservations,
  issues: [],
});
const failingLoader: ObservationLoaderFactory = () => () =>
  Promise.reject(new Error("HTTP 503 while fetching dxp"));

describe("non-IDRR reports run", () => {
  it("writes the IE DXP reconciliation when the DXP was read", async () => {
    const loaderFor: ObservationLoaderFactory = () => async () => ({
      observations: dxpObservations,
      issues: [],
    });

    const result = await run(loaderFor);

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

  it("reads only the observation sources and lists the registers in source-health", async () => {
    const register = await loadSourceDefinition("ie-tii");
    const loaded: string[] = [];
    const loaderFor: ObservationLoaderFactory = (source) => async () => {
      loaded.push(source.id);
      return { observations: dxpObservations, issues: [] };
    };

    await runNonIdrrReports({
      registrySources: [register],
      observationSources: [dxp],
      loaderFor,
      dataDir,
      generatedAt: GENERATED_AT,
    });

    expect(loaded).toEqual(["ie-tii-dxp"]);
    expect(
      (await readReport("source-health.json")).sources.map(
        (health: { sourceId: string }) => health.sourceId,
      ),
    ).toEqual(["ie-tii", "ie-tii-dxp"]);
  });

  it("leaves the previous reconciliation untouched when the DXP cannot be read", async () => {
    const result = await run(failingLoader);

    expect(await readRawReport("ie-dxp-reconciliation.json")).toBe(PREVIOUS_REPORT);
    expect(result.reconciliation).toBeNull();
    expect(result.staleSources).toEqual({ "ie-tii-dxp": "HTTP 503 while fetching dxp" });
    expect((await readReport("source-health.json")).sources).toEqual([
      expect.objectContaining({
        sourceId: "ie-tii-dxp",
        status: "stale",
        latestError: "HTTP 503 while fetching dxp",
      }),
    ]);
    expect(formatNonIdrrSummary(result)).toContain(
      "ie-tii-dxp stale (HTTP 503 while fetching dxp)",
    );
  });

  it("writes a snapshot of the fresh observations", async () => {
    await run(dxpLoader);

    const snapshot = await readReport("non-idrr-observations.json");
    expect(snapshot).toMatchObject({
      generatedAt: GENERATED_AT,
      sources: [{ sourceId: "ie-tii-dxp", status: "current", lastObservedAt: RETRIEVED_AT }],
    });
    expect(snapshot.observations).toHaveLength(dxpObservations.length);
    expect(
      snapshot.observations.every(
        (observation: { carriedOver: boolean }) => !observation.carriedOver,
      ),
    ).toBe(true);
    const additions = await readReport("non-idrr-additions.json");
    expect(additions.staleSources).toEqual([]);
    expect(additions.additions[0]).toMatchObject({
      carriedOver: false,
      lastObservedAt: RETRIEVED_AT,
    });
  });

  it("carries a stale DXP's previous observations into the reports", async () => {
    await writeFile(path.join(dataDir, "registry.json"), JSON.stringify([holderMismatch()]));
    await run(dxpLoader);
    const fresh = {
      additions: (await readReport("non-idrr-additions.json")).additions,
      conflicts: (await readReport("non-idrr-conflicts.json")).conflicts,
      overlap: (await readReport("non-idrr-overlap.json")).overlap,
    };
    expect(fresh.additions.length).toBeGreaterThan(0);
    expect(fresh.conflicts.length).toBeGreaterThan(0);

    const result = await run(failingLoader, LATER_RUN_AT);

    const staleSources = [
      {
        sourceId: "ie-tii-dxp",
        error: "HTTP 503 while fetching dxp",
        lastObservedAt: RETRIEVED_AT,
      },
    ];
    for (const [file, field] of [
      ["non-idrr-additions.json", "additions"],
      ["non-idrr-conflicts.json", "conflicts"],
      ["non-idrr-overlap.json", "overlap"],
    ] as const) {
      const report = await readReport(file);
      expect(report.generatedAt).toBe(LATER_RUN_AT);
      expect(report.staleSources).toEqual(staleSources);
      expect(report.attributions).toEqual([
        expect.objectContaining({ sourceId: "ie-tii-dxp", notice: dxp.reuse.attributionNotice }),
      ]);
      expect(report[field]).toEqual(
        fresh[field].map((entry: object) => ({ ...entry, carriedOver: true })),
      );
    }
    expect(result.conflicts.length).toBe(fresh.conflicts.length);
    const snapshot = await readReport("non-idrr-observations.json");
    expect(snapshot.sources).toEqual([
      expect.objectContaining({ status: "stale", lastObservedAt: RETRIEVED_AT }),
    ]);
    expect(
      snapshot.observations.every(
        (observation: IdentifierObservation & { carriedOver: boolean }) =>
          observation.carriedOver && observation.source.retrievedAt === RETRIEVED_AT,
      ),
    ).toBe(true);
    expect((await readReport("source-health.json")).sources).toEqual([
      expect.objectContaining({ sourceId: "ie-tii-dxp", status: "stale", observationCount: 0 }),
    ]);
  });

  it("drops expired carried observations from the reports but keeps listing the stale source", async () => {
    await writeFile(path.join(dataDir, "registry.json"), JSON.stringify([holderMismatch()]));
    await run(dxpLoader);
    await run(failingLoader, LATER_RUN_AT);
    expect((await readReport("non-idrr-conflicts.json")).conflicts).not.toEqual([]);

    const result = await run(failingLoader, EXPIRY_RUN_AT);

    const staleSources = [
      {
        sourceId: "ie-tii-dxp",
        error: "HTTP 503 while fetching dxp",
        lastObservedAt: RETRIEVED_AT,
      },
    ];
    for (const [file, field] of [
      ["non-idrr-additions.json", "additions"],
      ["non-idrr-conflicts.json", "conflicts"],
      ["non-idrr-overlap.json", "overlap"],
    ] as const) {
      const report = await readReport(file);
      expect(report.generatedAt).toBe(EXPIRY_RUN_AT);
      expect(report[field]).toEqual([]);
      expect(report.attributions).toEqual([]);
      expect(report.staleSources).toEqual(staleSources);
    }
    expect(result.conflicts).toEqual([]);
    expect(await readReport("non-idrr-observations.json")).toMatchObject({
      generatedAt: EXPIRY_RUN_AT,
      sources: [{ sourceId: "ie-tii-dxp", status: "stale", lastObservedAt: RETRIEVED_AT }],
      observations: [],
    });
  });

  it("attributes carried observations under the reuse terms they were read with", async () => {
    await run(dxpLoader);
    const relicensed: SourceDefinition = {
      ...dxp,
      reuse: {
        ...dxp.reuse,
        licence: { ...dxp.reuse.licence!, name: "New licence", url: "https://example.test/new" },
        attributionNotice: "New notice",
      },
    };

    await runNonIdrrReports({
      registrySources: [],
      observationSources: [relicensed],
      loaderFor: failingLoader,
      dataDir,
      generatedAt: LATER_RUN_AT,
    });

    expect((await readReport("non-idrr-additions.json")).attributions).toEqual([
      {
        sourceId: "ie-tii-dxp",
        notice: dxp.reuse.attributionNotice,
        licence: dxp.reuse.licence?.name,
        licenceUrl: dxp.reuse.licence?.url,
      },
    ]);
    expect((await readReport("non-idrr-observations.json")).sources).toEqual([
      expect.objectContaining({
        licence: dxp.reuse.licence?.name,
        attributionNotice: dxp.reuse.attributionNotice,
      }),
    ]);
  });

  it("carries the previous observations of a source with no connector", async () => {
    await run(dxpLoader);

    const result = await run(() => undefined, LATER_RUN_AT);

    const error = "No observation connector for ie-tii-dxp";
    expect(result.staleSources).toEqual({ "ie-tii-dxp": error });
    const snapshot = await readReport("non-idrr-observations.json");
    expect(snapshot.sources).toEqual([
      expect.objectContaining({ sourceId: "ie-tii-dxp", status: "stale" }),
    ]);
    expect(snapshot.observations).toHaveLength(dxpObservations.length);
    expect(
      snapshot.observations.every(
        (observation: { carriedOver: boolean }) => observation.carriedOver,
      ),
    ).toBe(true);
    expect((await readReport("non-idrr-additions.json")).staleSources).toEqual([
      { sourceId: "ie-tii-dxp", error, lastObservedAt: RETRIEVED_AT },
    ]);
    expect((await readReport("source-health.json")).sources).toEqual([
      expect.objectContaining({ sourceId: "ie-tii-dxp", status: "stale", latestError: error }),
    ]);
  });

  it("recomputes carried conflicts against the current register", async () => {
    const holderMismatches = async () =>
      (await readReport("non-idrr-conflicts.json")).conflicts.filter(
        (conflict: { category: string }) => conflict.category === "IDENTIFIER_HOLDER_MISMATCH",
      );
    await writeFile(path.join(dataDir, "registry.json"), JSON.stringify([holderMismatch()]));
    await run(dxpLoader);
    expect(await holderMismatches()).not.toEqual([]);

    await writeFile(path.join(dataDir, "registry.json"), JSON.stringify([ieTiiRecord("EPO")]));
    await run(failingLoader, LATER_RUN_AT);

    expect(await holderMismatches()).toEqual([]);
    const conflicts = await readReport("non-idrr-conflicts.json");
    expect(conflicts.conflicts).not.toEqual([]);
    expect(conflicts.staleSources).toEqual([expect.objectContaining({ sourceId: "ie-tii-dxp" })]);
  });

  it("lists a stale DXP with no previous snapshot without any entry", async () => {
    await run(failingLoader);

    const additions = await readReport("non-idrr-additions.json");
    expect(additions).toMatchObject({
      generatedAt: GENERATED_AT,
      additions: [],
      attributions: [],
      staleSources: [
        { sourceId: "ie-tii-dxp", error: "HTTP 503 while fetching dxp", lastObservedAt: null },
      ],
    });
    expect((await readReport("non-idrr-observations.json")).observations).toEqual([]);
  });

  it("fails before writing any report when the previous snapshot is malformed", async () => {
    await writeFile(path.join(dataDir, "reports", "non-idrr-observations.json"), "{}");

    await expect(run(dxpLoader)).rejects.toThrow(/Malformed non-IDRR observation snapshot/);
    await expect(readRawReport("non-idrr-additions.json")).rejects.toThrow(/ENOENT/);
  });

  it.each([
    ["is missing", null],
    ["holds no ie-tii CPO record", "[]"],
  ])("keeps the previous reconciliation when the register %s", async (_case, registry) => {
    const registryPath = path.join(dataDir, "registry.json");
    if (registry === null) await rm(registryPath);
    else await writeFile(registryPath, registry);
    const loaderFor: ObservationLoaderFactory = () => async () => ({
      observations: dxpObservations,
      issues: [],
    });

    const result = await run(loaderFor);

    expect(await readRawReport("ie-dxp-reconciliation.json")).toBe(PREVIOUS_REPORT);
    expect(result.reconciliation).toBeNull();
    expect(result.reconciliationSkipped).toBe("no ie-tii CPO record in registry.json");
    expect(formatNonIdrrSummary(result)).toContain(
      "IE DXP reconciliation not rewritten (no ie-tii CPO record in registry.json)",
    );
  });
});

/** The EPO record under another holder name: the DXP's EPO observations conflict with it. */
function holderMismatch(): NormalizedRegistryRecord {
  const record = ieTiiRecord("EPO");
  return { ...record, organization: { ...record.organization, name: "Another Holder Ltd" } };
}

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
