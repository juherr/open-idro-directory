import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  ObservationSourceConnector,
  SourceObservation,
} from "../../src/connectors/connector.js";
import { createNonIdrrReportPayloads } from "../../src/application/non-idrr-reports.js";
import { collectObservations } from "../../src/application/observation-collection.js";
import { createObservationLoaderFactory } from "../../src/application/observation-loading.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";

const RETRIEVED_AT = "2026-12-04T11:00:00.000Z";

let source: SourceDefinition;
let dataDir: string;

beforeAll(async () => {
  // ie-tii-dxp declares safety.maxParseErrorRatio: 0.1.
  source = await loadSourceDefinition("ie-tii-dxp");
});

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "oidr-observation-loading-"));
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

/** A connector whose single snapshot parses into `records` rows and `errors` row errors. */
function fakeConnector(records: number, errors: number): ObservationSourceConnector {
  return {
    sourceId: source.id,
    fetch: async () => [
      {
        status: "changed",
        sourceId: source.id,
        body: "{}",
        contentType: "application/json",
        finalUrl: source.registry.url,
        httpStatus: 200,
        retrievedAt: RETRIEVED_AT,
        checksum: "sha256:fake",
        etag: null,
        lastModified: null,
      },
    ],
    parse: async () => ({
      records: Array.from({ length: records }, (_, index): SourceObservation => ({
        sourceRecordId: `IE-R${index}`,
        sourceValue: `IE-R${index}`,
        raw: {},
      })),
      warnings: [],
      errors: Array.from({ length: errors }, (_, index) => ({
        severity: "error" as const,
        code: "DXP_INVALID_IDRO_ID",
        message: `Malformed idro_id row ${index}`,
        sourceId: source.id,
      })),
    }),
    normalize: async () => ({ observations: [], warnings: [], errors: [] }),
    assess: async () => {
      throw new Error("not used");
    },
  };
}

function loaderWith(connector: ObservationSourceConnector) {
  const load = createObservationLoaderFactory({
    dataDir,
    createConnector: () => connector,
    now: () => new Date(RETRIEVED_AT),
  })(source);
  if (!load) throw new Error("no loader");
  return load;
}

const rawSnapshotKept = async () =>
  (await readdir(path.join(dataDir, "raw"), { recursive: true }).catch(() => [])).length > 0;

describe("observation loader parse error ratio", () => {
  it("accepts a snapshot whose parse error ratio equals the source's limit", async () => {
    // 1 error over 10 rows: 0.1, not above maxParseErrorRatio 0.1.
    const load = loaderWith(fakeConnector(9, 1));

    await expect(load(source)).resolves.toBeDefined();
    expect(await rawSnapshotKept()).toBe(true);
  });

  it("fails a snapshot whose parse error ratio exceeds the limit, keeping no raw snapshot", async () => {
    // 1 error over 9 rows: 0.111 > 0.1.
    const load = loaderWith(fakeConnector(8, 1));

    await expect(load(source)).rejects.toThrow(
      "ie-tii-dxp: 1 parse errors in 9 rows (ratio 0.111) exceed maxParseErrorRatio 0.1",
    );
    expect(await rawSnapshotKept()).toBe(false);
  });

  it("still fails a snapshot that yields nothing but errors", async () => {
    const load = loaderWith(fakeConnector(0, 1));

    await expect(load(source)).rejects.toThrow(/^ie-tii-dxp: Malformed idro_id row 0$/);
    expect(await rawSnapshotKept()).toBe(false);
  });
});

// A row rejected below the ratio must not vanish: the CPO it carried would
// read as REGISTER_CPO_NOT_IN_DXP with nothing in the reports to explain it.
describe("observation row issues in source health", () => {
  async function sourceHealthAfter(connector: ObservationSourceConnector) {
    const loaderFor = createObservationLoaderFactory({
      dataDir,
      createConnector: () => connector,
      now: () => new Date(RETRIEVED_AT),
    });
    const collection = await collectObservations([source], loaderFor);
    const reports = await createNonIdrrReportPayloads([source], collection, RETRIEVED_AT, []);
    return reports.sourceHealthReport.sources;
  }

  it("reports a malformed row under the ratio while the source stays current", async () => {
    expect(await sourceHealthAfter(fakeConnector(9, 1))).toEqual([
      expect.objectContaining({
        sourceId: "ie-tii-dxp",
        status: "current",
        latestError: null,
        rowIssues: ["Malformed idro_id row 0"],
      }),
    ]);
  });

  it("reports no row issue for a clean snapshot", async () => {
    expect(await sourceHealthAfter(fakeConnector(10, 0))).toEqual([
      expect.objectContaining({ sourceId: "ie-tii-dxp", status: "current", rowIssues: [] }),
    ]);
  });
});
