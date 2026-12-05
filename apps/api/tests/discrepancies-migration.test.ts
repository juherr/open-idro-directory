import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migratedDatabase } from "./support/sqlite-d1.js";

/**
 * The `discrepancies` table of migration 0012 (#120): one row per finding of
 * `data/reports/discrepancies.json`, keyed by its ordinal in the report. Each
 * filter the API offers pages on `key` through an index, without a temp
 * B-tree, and without reading the whole release.
 */

const RELEASE = "release-1";

function insertRelease(db: DatabaseSync) {
  db.prepare(
    "INSERT INTO dataset_releases (id, git_commit_sha, git_ref, generated_at, imported_at, " +
      "dataset_checksum, schema_version, record_count, source_count, importer_version) " +
      "VALUES (?, 'sha', 'main', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', " +
      "'checksum', '1.6.0', 0, 0, '0.1.0')",
  ).run(RELEASE);
}

function insertFinding(db: DatabaseSync, key: string, partyKey: string | null) {
  db.prepare(
    "INSERT INTO discrepancies (key, dataset_release_id, party_key, country_code, party_id, " +
      "role, e_mobility_id, category, severity, confidence, issuing_registry_id, " +
      "observed_registry_id, issuing_confirmation, reason, summary, evidence_json) " +
      "VALUES (?, ?, ?, NULL, NULL, NULL, NULL, 'SOURCE_UNAVAILABLE', 'MEDIUM', 'HIGH', NULL, " +
      "'pl-eipa', NULL, NULL, 'pl-eipa could not be read.', '[]')",
  ).run(key, RELEASE, partyKey);
}

function planOf(db: DatabaseSync, sql: string, params: string[]) {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...params)
    .map((row) => String(row.detail));
}

describe("discrepancies table (#120)", () => {
  it("stores a finding without an identifier, with a NULL party key", () => {
    const db = migratedDatabase();
    insertRelease(db);

    insertFinding(db, "000001", null);

    expect(db.prepare("SELECT key, party_key FROM discrepancies").all()).toEqual([
      { key: "000001", party_key: null },
    ]);
  });

  it("rejects a second finding with the same ordinal in a release", () => {
    const db = migratedDatabase();
    insertRelease(db);
    insertFinding(db, "000001", null);

    expect(() => insertFinding(db, "000001", "PL:ABC")).toThrow(/UNIQUE/);
  });

  it("goes with its release, so an import that does not know the table can replace it", () => {
    const db = migratedDatabase();
    db.exec("PRAGMA foreign_keys = ON;");
    insertRelease(db);
    insertFinding(db, "000001", "PL:ABC");

    db.exec("DELETE FROM dataset_releases;");

    expect(db.prepare("SELECT COUNT(*) AS count FROM discrepancies").get()).toEqual({ count: 0 });
  });

  // Each filter reads the index whose columns match it, key last; the
  // unfiltered page reads the primary key.
  const filters: Array<[string, string, string[], string]> = [
    ["unfiltered", "", [], "sqlite_autoindex_discrepancies_1 (dataset_release_id=? AND key>?)"],
    [
      "by country",
      "AND country_code = ?",
      ["PL"],
      "idx_discrepancies_country (dataset_release_id=? AND country_code=? AND key>?)",
    ],
    [
      "by severity",
      "AND severity = ?",
      ["HIGH"],
      "idx_discrepancies_severity (dataset_release_id=? AND severity=? AND key>?)",
    ],
    [
      "by category",
      "AND category = ?",
      ["NOT_FOUND_IN_ISSUING_REGISTER"],
      "idx_discrepancies_category (dataset_release_id=? AND category=? AND key>?)",
    ],
    [
      "by registry pair",
      "AND issuing_registry_id = ? AND observed_registry_id = ?",
      ["pl-eipa", "benelux-idro"],
      "idx_discrepancies_registry_pair " +
        "(dataset_release_id=? AND issuing_registry_id=? AND observed_registry_id=? AND key>?)",
    ],
    [
      "by issuing registry",
      "AND issuing_registry_id = ?",
      ["pl-eipa"],
      "idx_discrepancies_issuing_registry (dataset_release_id=? AND issuing_registry_id=? AND key>?)",
    ],
    [
      "by observed registry",
      "AND observed_registry_id = ?",
      ["benelux-idro"],
      "idx_discrepancies_observed_registry " +
        "(dataset_release_id=? AND observed_registry_id=? AND key>?)",
    ],
    [
      "by party",
      "AND party_key = ?",
      ["PL:ABC"],
      "idx_discrepancies_party (dataset_release_id=? AND party_key=? AND key>?)",
    ],
  ];

  it.each(filters)("pages on key through an index, %s", (_, where, params, search) => {
    const db = migratedDatabase();

    const plan = planOf(
      db,
      `SELECT * FROM discrepancies WHERE dataset_release_id = ? ${where} AND key > ? ` +
        "ORDER BY key LIMIT ?",
      [RELEASE, ...params, "000000", "50"],
    );

    expect(plan).toEqual([`SEARCH discrepancies USING INDEX ${search}`]);
  });
});
