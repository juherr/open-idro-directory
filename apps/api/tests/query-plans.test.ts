import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { RegistryRepository } from "../src/infrastructure/d1/repository.js";
import { migratedDatabase, recordingD1, type Statement } from "./support/sqlite-d1.js";

/**
 * D1 bills every row a query reads, index entries included, and the free tier
 * stops at 5,000,000 rows a day (#174). The database holds one release, so a
 * plan constrained on `dataset_release_id` alone reads the whole release
 * (~6.4k parties, ~8.7k roles, ~8.7k observations) on every request.
 *
 * These tests apply every migration to a SQLite database and check the plan of
 * the request-path queries, run through the real repository: each table they
 * read must be searched on a column narrower than the release. Without ANALYZE,
 * SQLite plans the same way on an empty database as on the published dataset,
 * which `EXPLAIN QUERY PLAN` on a local D1 loaded with `data/` confirms.
 *
 * Release-wide reads that no index can narrow are left out on purpose and
 * listed in `docs/api-architecture.md`: the `q` text search of `listParties`
 * (`LIKE '%x%'`) and the country conflict count (`party_key LIKE ?`, no
 * conflicts published yet). The `stats()` aggregations only serve a release
 * imported without stored statistics; the landing reads the stored copy.
 */

const RELEASE = "release-1";

function planOf(db: DatabaseSync, { sql, params }: Statement) {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...params)
    .map((row) => String(row.detail));
}

async function plansOf(run: (repo: RegistryRepository) => Promise<unknown>) {
  const db = migratedDatabase();
  const statements: Statement[] = [];
  await run(new RegistryRepository(recordingD1(db, statements)));
  expect(statements.length).toBeGreaterThan(0);
  return statements.map((statement) => ({
    sql: statement.sql.replace(/\s+/g, " ").trim(),
    plan: planOf(db, statement),
  }));
}

/** Plan steps that read a whole release, or a whole table. */
function releaseWideSteps(plan: string[]) {
  return plan.filter(
    (step) =>
      /\(dataset_release_id=\?\)/.test(step) ||
      (step.startsWith("SCAN ") &&
        !/^SCAN (CONSTANT ROW|s USING INDEX sqlite_autoindex_sources_1)/.test(step)),
  );
}

const sorts = (plan: string[]) => plan.filter((step) => step.includes("USE TEMP B-TREE"));

describe("request-path query plans (#174)", () => {
  it("reads the active release by its key", async () => {
    for (const { plan } of await plansOf((repo) => repo.activeRelease())) {
      expect(releaseWideSteps(plan)).toEqual([]);
    }
  });

  it("reads one party by its country and identifier", async () => {
    for (const { plan } of await plansOf((repo) => repo.getParty(RELEASE, "FR", "ABC"))) {
      expect(releaseWideSteps(plan)).toEqual([]);
    }
  });

  it("reads the roles of one party in role order from an index on the party", async () => {
    const [query] = await plansOf((repo) => repo.getPartyRoles(RELEASE, "FR:ABC"));

    expect(query?.plan).toEqual([
      expect.stringMatching(
        /^SEARCH party_roles USING (COVERING )?INDEX \S+ \(dataset_release_id=\? AND party_key=\?\)$/,
      ),
    ]);
  });

  it("reads the observations and conflicts of one party only", async () => {
    const queries = await plansOf(async (repo) => {
      await repo.listPartyObservations(RELEASE, "FR:ABC", { limit: 200 });
      await repo.listPartyConflicts(RELEASE, "FR:ABC", { limit: 200 });
    });

    // Sorting one party's rows by key is cheap; D1 counts rows read, not sorts.
    for (const { plan } of queries) expect(releaseWideSteps(plan)).toEqual([]);
  });

  it("reads the non-IDRR observations of one party from their party index", async () => {
    const queries = await plansOf(async (repo) => {
      await repo.listNonIdrrObservations(RELEASE, "FR:ABC", { limit: 51 });
      await repo.listNonIdrrObservations(RELEASE, "FR:ABC", {
        source: "ie-tii-dxp",
        scheme: "EMI3_OPERATOR_ID",
        observationType: "NETWORK_REGISTRATION",
        cursor: { key: "a" },
        limit: 51,
      });
    });

    for (const { plan } of queries) {
      expect(plan).toEqual([
        expect.stringMatching(
          /^SEARCH non_idrr_observations USING INDEX idx_non_idrr_observations_party \(dataset_release_id=\? AND party_key=\? AND key>\?\)$|^SEARCH non_idrr_observations USING INDEX idx_non_idrr_observations_party \(dataset_release_id=\? AND party_key=\?\)$/,
        ),
      ]);
      expect(releaseWideSteps(plan)).toEqual([]);
      expect(sorts(plan)).toEqual([]);
    }
  });

  it.each([
    ["country", { country: "PL" }, "idx_discrepancies_country", "country_code=?"],
    [
      "issuing registry",
      { issuingRegistry: "pl-eipa" },
      "idx_discrepancies_issuing_registry",
      "issuing_registry_id=?",
    ],
    [
      "observed registry",
      { observedRegistry: "pl-eipa" },
      "idx_discrepancies_observed_registry",
      "observed_registry_id=?",
    ],
    [
      "registry pair",
      { issuingRegistry: "pl-eipa", observedRegistry: "eu-gireve" },
      "idx_discrepancies_registry_pair",
      "issuing_registry_id=? AND observed_registry_id=?",
    ],
    ["category", { category: "SOURCE_STALE" }, "idx_discrepancies_category", "category=?"],
    ["severity", { severity: "HIGH" }, "idx_discrepancies_severity", "severity=?"],
  ])(
    "pages the discrepancies of one %s through its index (#120)",
    async (_, filters, index, columns) => {
      const queries = await plansOf(async (repo) => {
        await repo.listDiscrepancies(RELEASE, { ...filters, limit: 50 });
        await repo.listDiscrepancies(RELEASE, { ...filters, cursor: { key: "000050" }, limit: 50 });
      });

      expect(queries.map(({ plan }) => plan)).toEqual([
        [`SEARCH discrepancies USING INDEX ${index} (dataset_release_id=? AND ${columns})`],
        [
          `SEARCH discrepancies USING INDEX ${index} (dataset_release_id=? AND ${columns} AND key>?)`,
        ],
      ]);
      for (const { plan } of queries) expect(sorts(plan)).toEqual([]);
    },
  );

  it("pages the discrepancies of one party through its index (#120)", async () => {
    const queries = await plansOf(async (repo) => {
      await repo.listPartyDiscrepancies(RELEASE, "PL:ABC", { severity: "HIGH", limit: 50 });
      await repo.listPartyDiscrepancies(RELEASE, "PL:ABC", {
        category: "SOURCE_STALE",
        cursor: { key: "000050" },
        limit: 50,
      });
    });

    expect(queries.map(({ plan }) => plan)).toEqual([
      [
        "SEARCH discrepancies USING INDEX idx_discrepancies_party (dataset_release_id=? AND party_key=?)",
      ],
      [
        "SEARCH discrepancies USING INDEX idx_discrepancies_party (dataset_release_id=? AND party_key=? AND key>?)",
      ],
    ]);
    for (const { plan } of queries) expect(releaseWideSteps(plan)).toEqual([]);
  });

  it("pages the unfiltered discrepancies in primary-key order (#120)", async () => {
    const queries = await plansOf(async (repo) => {
      await repo.listDiscrepancies(RELEASE, { limit: 50 });
      await repo.listDiscrepancies(RELEASE, { cursor: { key: "000050" }, limit: 50 });
    });

    // The first page is the one release-wide search accepted here: the
    // primary key is (dataset_release_id, key), so the search walks the
    // release in key order, needs no sort, and LIMIT stops it after
    // limit + 1 rows. It is not added to the releaseWideSteps allowlist,
    // where it would also let a filter that lost its index pass.
    expect(queries.map(({ plan }) => plan)).toEqual([
      ["SEARCH discrepancies USING INDEX sqlite_autoindex_discrepancies_1 (dataset_release_id=?)"],
      [
        "SEARCH discrepancies USING INDEX sqlite_autoindex_discrepancies_1 (dataset_release_id=? AND key>?)",
      ],
    ]);
    for (const { plan } of queries) expect(sorts(plan)).toEqual([]);
  });

  it("lists the parties of one country", async () => {
    for (const { plan } of await plansOf((repo) =>
      repo.listParties(RELEASE, { country: "FR", limit: 25 }),
    )) {
      expect(releaseWideSteps(plan)).toEqual([]);
      expect(sorts(plan)).toEqual([]);
    }
  });

  it("aggregates a country summary from the country's rows only", async () => {
    const queries = await plansOf((repo) => repo.countryStats(RELEASE, "FR"));
    const checked = queries.filter(({ sql }) => !sql.includes("party_key LIKE ?"));

    expect(checked.map(({ sql }) => sql.slice(0, 40))).toEqual([
      "SELECT consolidated_status AS key, COUNT",
      "SELECT pr.role AS key, COUNT(*) AS count",
      "SELECT source_id, authority_level, COUNT",
    ]);
    for (const { sql, plan } of checked) {
      expect({ sql, steps: releaseWideSteps(plan) }).toEqual({ sql, steps: [] });
    }
    const [statuses, , observations] = checked;
    expect(sorts(statuses?.plan ?? [])).toEqual([]);
    expect(sorts(observations?.plan ?? [])).toEqual([]);
  });

  it("reads a country's stored statistics by their key (#175)", async () => {
    const [query] = await plansOf((repo) => repo.storedCountryStats(RELEASE, "FR"));

    expect(query?.plan).toEqual([
      expect.stringMatching(
        /^SEARCH country_stats USING INDEX \S+ \(dataset_release_id=\? AND country_code=\?\)$/,
      ),
    ]);
  });

  it("counts a country's roles as the released JOIN did", async () => {
    // The query countryStats ran before #174, frozen as the reference.
    const released = `SELECT pr.role AS key, COUNT(*) AS count
      FROM party_roles pr
      JOIN parties p ON p.key = pr.party_key AND p.dataset_release_id = pr.dataset_release_id
      WHERE pr.dataset_release_id = ? AND p.country_code = ?
      GROUP BY pr.role ORDER BY pr.role`;
    const db = migratedDatabase();
    seedTwoCountries(db);
    const repo = new RegistryRepository(recordingD1(db, []));

    for (const country of ["FR", "DE", "IE"]) {
      const expected = db.prepare(released).all(RELEASE, country);
      const { roles } = await repo.countryStats(RELEASE, country);
      expect(roles.map((row) => ({ ...row }))).toEqual(expected.map((row) => ({ ...row })));
    }
    expect((await repo.countryStats(RELEASE, "FR")).roles).toHaveLength(3);
  });
});

describe("landing statistics (#174)", () => {
  // The aggregations read about 60k rows on the published dataset; the import
  // stores their result on the release row instead.
  const releaseWideTable = /\b(parties|party_roles|observations|conflicts|sources|authorities)\b/;

  it("serves /api/v1/stats from the stored copy without reading the release's rows", async () => {
    const db = migratedDatabase();
    seedTwoCountries(db);
    activateRelease(db, JSON.stringify(storedStats));
    const statements: Statement[] = [];

    const response = await createApp().request("/api/v1/stats", undefined, {
      REGISTRY_DB: recordingD1(db, statements),
    });

    expect(response.status).toBe(200);
    expect(statements.map(({ sql }) => sql).filter((sql) => releaseWideTable.test(sql))).toEqual(
      [],
    );
    for (const { plan } of statements.map((statement) => ({ plan: planOf(db, statement) }))) {
      expect(releaseWideSteps(plan)).toEqual([]);
    }
  });

  it("aggregates the release's rows for a release imported without stored statistics", async () => {
    const db = migratedDatabase();
    seedTwoCountries(db);
    activateRelease(db, null);
    const statements: Statement[] = [];

    const response = await createApp().request("/api/v1/stats", undefined, {
      REGISTRY_DB: recordingD1(db, statements),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { totalParties: number } };
    expect(body.data.totalParties).toBe(4);
    expect(statements.some(({ sql }) => releaseWideTable.test(sql))).toBe(true);
  });
});

const storedStats = {
  totalParties: 1,
  totalPartyRoles: 1,
  totalObservations: 1,
  totalConflicts: 0,
  countsByCountry: { FR: 1 },
  countsByIdentifierCountry: { FR: 1 },
  countsByPartyCountry: { FR: 1 },
  countsByRole: { CPO: 1 },
  countsByStatus: { ACTIVE: 1 },
  countsByAuthorityLevel: { AUTHORITATIVE: 1 },
  countsBySource: { "fr-afirev": 1 },
  conflictCounts: {},
};

function activateRelease(db: DatabaseSync, statsJson: string | null) {
  db.prepare(
    `INSERT INTO dataset_releases (id, git_commit_sha, git_ref, generated_at, imported_at,
       dataset_checksum, schema_version, record_count, source_count, importer_version, stats_json)
     VALUES (?, 'sha', 'main', 't', 't', 'checksum', '1', 0, 0, '0.1.0', ?)`,
  ).run(RELEASE, statsJson);
  db.prepare("INSERT INTO active_dataset (singleton, dataset_release_id) VALUES (1, ?)").run(
    RELEASE,
  );
}

/** Two countries in two releases, with a party without roles and a role of another release. */
function seedTwoCountries(db: DatabaseSync) {
  const party = db.prepare(
    `INSERT INTO parties (key, country_code, party_id, emobility_id, consolidated_status,
       highest_authority_level, role_count, observation_count, has_conflict, first_seen_at,
       last_seen_at, normalized_name, dataset_release_id)
     VALUES (?, ?, ?, ?, 'ACTIVE', 'AUTHORITATIVE', 0, 0, 0, 't', 't', '', ?)`,
  );
  const role = db.prepare(
    `INSERT INTO party_roles (party_key, role, consolidated_status, highest_authority_level,
       observation_count, has_conflict, dataset_release_id)
     VALUES (?, ?, 'ACTIVE', 'AUTHORITATIVE', 1, 0, ?)`,
  );
  db.exec(`PRAGMA foreign_keys = OFF`);
  for (const [key, release] of [
    ["FR:AAA", RELEASE],
    ["FR:BBB", RELEASE],
    ["FR:CCC", RELEASE],
    ["DE:AAA", RELEASE],
    ["FR:OLD", "release-0"],
  ] as const) {
    const [country, id] = key.split(":") as [string, string];
    party.run(key, country, id, `${country}${id}`, release);
  }
  for (const [key, name, release] of [
    ["FR:AAA", "CPO", RELEASE],
    ["FR:AAA", "EMSP", RELEASE],
    ["FR:BBB", "CPO", RELEASE],
    ["FR:BBB", "NSP", RELEASE],
    ["DE:AAA", "CPO", RELEASE],
    ["FR:OLD", "CPO", "release-0"],
    ["FR:CCC", "HUB", "release-0"],
  ] as const) {
    role.run(key, name, release);
  }
}
