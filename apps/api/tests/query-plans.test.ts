import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { RegistryRepository } from "../src/infrastructure/d1/repository.js";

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
 * listed in `docs/api-architecture.md`: the `stats()` aggregations of the
 * landing, the `q` text search of `listParties` (`LIKE '%x%'`), and the
 * country conflict count (`party_key LIKE ?`, no conflicts published yet).
 */

const RELEASE = "release-1";
const MIGRATIONS = new URL("../migrations/", import.meta.url);

interface Statement {
  sql: string;
  params: SQLInputValue[];
}

function migratedDatabase() {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }
  return db;
}

/** A D1 binding over `node:sqlite` that records the statements it runs. */
function recordingD1(db: DatabaseSync, statements: Statement[]) {
  const statement = (sql: string, params: SQLInputValue[]) => ({
    bind: (...args: SQLInputValue[]) => statement(sql, args),
    async all() {
      statements.push({ sql, params });
      return { results: db.prepare(sql).all(...params), success: true, meta: {} };
    },
    async first() {
      statements.push({ sql, params });
      return db.prepare(sql).get(...params) ?? null;
    },
  });
  return { prepare: (sql: string) => statement(sql, []) } as unknown as D1Database;
}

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

  it("lists the parties of one country", async () => {
    for (const { plan } of await plansOf((repo) =>
      repo.listParties(RELEASE, { country: "FR", limit: 25 }),
    )) {
      expect(releaseWideSteps(plan)).toEqual([]);
      expect(sorts(plan)).toEqual([]);
    }
  });

  it("aggregates a country page from the country's rows only", async () => {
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
