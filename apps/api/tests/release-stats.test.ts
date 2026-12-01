import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildImportBundle,
  toImportSql,
  type ImportBundle,
} from "../../../packages/registry-import/src/bundle.js";
import { writeE2eDataset } from "../../../tests/e2e/fixtures/dataset.js";
import { createApp } from "../src/http/app.js";
import { migratedDatabase, recordingD1, type Statement } from "./support/sqlite-d1.js";

/**
 * The import stores the statistics of /api/v1/stats on the release row (#174).
 * Served from that copy, the response must be byte for byte the one the
 * release-wide aggregations answer, key order included.
 */
describe("statistics stored by the import", () => {
  it("answer as the aggregation does on the browser fixture, with conflicts", async () => {
    const workDir = await mkdtemp(resolve(tmpdir(), "release-stats-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      const bundle = await buildImportBundle({ dataDir });
      // Neither the fixture nor the published dataset carries conflicts yet.
      const [first, second] = bundle.parties;
      bundle.conflicts.push(
        conflictOf(bundle, "conflict-a", first?.key ?? "", "HIGH"),
        conflictOf(bundle, "conflict-b", second?.key ?? "", "MEDIUM"),
        conflictOf(bundle, "conflict-c", second?.key ?? "", "HIGH"),
      );

      const { stored, aggregated } = await bothResponses(bundle);

      expect(stored).toBe(aggregated);
      expect(JSON.parse(stored).data).toMatchObject({
        totalConflicts: 3,
        conflictCounts: { HIGH: 2, MEDIUM: 1 },
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("answer as the aggregation does on the published dataset", async () => {
    const { stored, aggregated } = await bothResponses(await buildImportBundle());

    expect(stored).toBe(aggregated);
    expect(JSON.parse(stored).data.totalParties).toBeGreaterThan(1000);
  }, 60_000);
});

/** The /stats body served from the stored copy, then with the copy removed. */
async function bothResponses(bundle: ImportBundle) {
  const db = migratedDatabase();
  db.exec(toImportSql(bundle));
  const stored = await statsBody(db);
  expect(stored.statements.some((sql) => sql.includes("GROUP BY"))).toBe(false);

  db.exec("UPDATE dataset_releases SET stats_json = NULL");
  const aggregated = await statsBody(db);
  expect(aggregated.statements.some((sql) => sql.includes("GROUP BY"))).toBe(true);
  return { stored: stored.body, aggregated: aggregated.body };
}

async function statsBody(db: ReturnType<typeof migratedDatabase>) {
  const statements: Statement[] = [];
  const response = await createApp().request("/api/v1/stats", undefined, {
    REGISTRY_DB: recordingD1(db, statements),
  });
  expect(response.status).toBe(200);
  return { body: await response.text(), statements: statements.map(({ sql }) => sql) };
}

function conflictOf(
  bundle: ImportBundle,
  key: string,
  partyKey: string,
  severity: ImportBundle["conflicts"][number]["severity"],
): ImportBundle["conflicts"][number] {
  return {
    key,
    party_key: partyKey,
    role: null,
    conflict_type: severity === "HIGH" ? "IDENTIFIER_HOLDER_MISMATCH" : "NAME_DIFFERENCE",
    severity,
    summary: "Synthetic conflict.",
    details_json: "{}",
    source_ids_json: "[]",
    detected_at: "1970-01-01T00:00:00.000Z",
    dataset_release_id: bundle.release.id,
  };
}
