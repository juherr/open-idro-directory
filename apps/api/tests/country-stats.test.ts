import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { CountryStats } from "@open-idro-directory/registry-model";
import { describe, expect, it } from "vitest";
import {
  buildImportBundle,
  toCountryStatsRows,
  toImportSql,
  type ImportBundle,
} from "../../../packages/registry-import/src/bundle.js";
import { writeE2eDataset } from "../../../tests/e2e/fixtures/dataset.js";
import { createApp } from "../src/http/app.js";
import { RegistryRepository } from "../src/infrastructure/d1/repository.js";
import { migratedDatabase, recordingD1, type Statement } from "./support/sqlite-d1.js";

const noStats: CountryStats = { statuses: [], roles: [], observations: [], conflicts: 0 };

/**
 * The import stores each country's statistics (#175). For every country the
 * API can be asked about, the stored copy must be what the per-request
 * aggregations of `repo.countryStats` answer on the same release, in the same
 * order, and zero statistics where no row is stored.
 */
describe("country statistics stored by the import", () => {
  it("match the aggregation for every country of the browser fixture, with conflicts", async () => {
    const workDir = await mkdtemp(resolve(tmpdir(), "country-stats-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      const bundle = await buildImportBundle({ dataDir });
      // Neither the fixture nor the published dataset carries conflicts yet.
      const french = bundle.parties.find((party) => party.country_code === "FR");
      const german = bundle.parties.find((party) => party.country_code === "DE");
      bundle.conflicts.push(
        conflictOf(bundle, "conflict-a", french?.key ?? ""),
        conflictOf(bundle, "conflict-b", german?.key ?? ""),
        conflictOf(bundle, "conflict-c", german?.key ?? ""),
      );
      bundle.countryStats = toCountryStatsRows(bundle, bundle.release.id);

      const compared = await compareEveryCountry(bundle);

      expect(compared).toEqual(expect.arrayContaining(["CY", "DE", "FR"]));
      const stored = storedStats(bundle);
      expect(stored.get("DE")?.conflicts).toBe(2);
      expect(stored.get("FR")?.conflicts).toBe(1);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("match the aggregation for every country of the published dataset", async () => {
    const bundle = await buildImportBundle();

    const compared = await compareEveryCountry(bundle);

    expect(compared.length).toBeGreaterThan(20);
  }, 60_000);
});

/**
 * /api/v1/countries/{cc} reads the stored row when the release says the
 * import wrote them (`has_country_stats = 1`), and falls back to the
 * aggregations otherwise. Both paths must answer the same bytes.
 */
describe("country summaries served from the stored statistics", () => {
  it("answer as the aggregation does on the browser fixture, with conflicts", async () => {
    const workDir = await mkdtemp(resolve(tmpdir(), "country-summary-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      const bundle = await buildImportBundle({ dataDir });
      const french = bundle.parties.find((party) => party.country_code === "FR");
      const german = bundle.parties.find((party) => party.country_code === "DE");
      bundle.conflicts.push(
        conflictOf(bundle, "conflict-a", french?.key ?? ""),
        conflictOf(bundle, "conflict-b", german?.key ?? ""),
      );
      bundle.countryStats = toCountryStatsRows(bundle, bundle.release.id);

      const { stored, aggregated } = await bothCountryResponses(bundle);

      expect(stored).toEqual(aggregated);
      const byCountry = new Map(stored.map((response) => [response.country, response]));
      // A country with parties and a conflict.
      expect(byCountry.get("DE")).toMatchObject({ status: 200 });
      expect(JSON.parse(byCountry.get("DE")?.body ?? "{}").data.statistics).toMatchObject({
        conflicts: 1,
      });
      expect(byCountry.get("ZZ")).toMatchObject({ status: 404, etag: null });
      // A country only a source jurisdiction names has no stored row.
      const jurisdictionOnly = jurisdictionOnlyCountries(bundle);
      expect(jurisdictionOnly.length).toBeGreaterThan(0);
      for (const country of jurisdictionOnly) {
        expect(byCountry.get(country)?.status).toBe(200);
        expect(JSON.parse(byCountry.get(country)?.body ?? "{}").data.statistics).toEqual({
          parties: 0,
          partyRoles: 0,
          observations: 0,
          conflicts: 0,
          countsByStatus: {},
        });
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("answer as the aggregation does on the published dataset", async () => {
    const { stored, aggregated } = await bothCountryResponses(await buildImportBundle());

    expect(stored).toEqual(aggregated);
    expect(stored.filter((response) => response.status === 200).length).toBeGreaterThan(20);
  }, 60_000);
});

/**
 * A code rollback to a commit before #175 keeps migration 0011 applied, and
 * its import deletes the release without touching country_stats. Deleting
 * the release must take its country_stats rows along, and the release the
 * old import writes keeps the marker at 0, so the API aggregates.
 */
describe("an import written before #175", () => {
  it("replaces a release that has stored country statistics", async () => {
    const workDir = await mkdtemp(resolve(tmpdir(), "country-stats-rollback-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      const bundle = await buildImportBundle({ dataDir });
      const db = migratedDatabase();
      expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      db.exec(toImportSql(bundle));
      const count = () => db.prepare("SELECT COUNT(*) AS rows FROM country_stats").get();
      expect(count()).not.toEqual({ rows: 0 });

      db.exec(preCountryStatsImportSql(bundle));

      expect(count()).toEqual({ rows: 0 });
      expect(
        db
          .prepare(
            `SELECT r.id, r.has_country_stats AS marker FROM active_dataset a
             JOIN dataset_releases r ON r.id = a.dataset_release_id`,
          )
          .get(),
      ).toEqual({ id: bundle.release.id, marker: 0 });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});

/**
 * The import SQL of the commits before #175: no country_stats statement, and
 * no has_country_stats column on the release row.
 */
function preCountryStatsImportSql(bundle: ImportBundle) {
  const lines = toImportSql({ ...bundle, countryStats: [] })
    .split("\n")
    .filter((line) => line !== "DELETE FROM country_stats;");
  const release = lines.findIndex((line) => line.startsWith("INSERT INTO dataset_releases ("));
  const columns = lines[release] ?? "";
  const values = lines[release + 1] ?? "";
  expect(columns.endsWith(", has_country_stats) VALUES")).toBe(true);
  expect(values.endsWith(", 1);")).toBe(true);
  lines[release] = columns.replace(", has_country_stats) VALUES", ") VALUES");
  lines[release + 1] = `${values.slice(0, -", 1);".length)});`;
  const sql = lines.join("\n");
  expect(sql).not.toContain("country_stats");
  return sql;
}

/**
 * Every country of the superset, and an unknown one, requested once with
 * the stored statistics and once with the release marker reset to 0.
 */
async function bothCountryResponses(bundle: ImportBundle) {
  const db = migratedDatabase();
  db.exec(toImportSql(bundle));
  const countries = [...countrySuperset(bundle), "ZZ"].sort();

  const stored = await countryResponses(db, countries);
  expect(stored.statements.filter((sql) => /GROUP BY|LIKE/.test(sql))).toEqual([]);
  expect(stored.statements.filter((sql) => sql.includes("FROM country_stats"))).toHaveLength(
    countries.length,
  );

  db.exec("UPDATE dataset_releases SET has_country_stats = 0");
  const aggregated = await countryResponses(db, countries);
  expect(aggregated.statements.some((sql) => sql.includes("FROM country_stats"))).toBe(false);
  expect(aggregated.statements.filter((sql) => sql.includes("GROUP BY"))).toHaveLength(
    countries.length * 3,
  );
  return { stored: stored.responses, aggregated: aggregated.responses };
}

async function countryResponses(db: ReturnType<typeof migratedDatabase>, countries: string[]) {
  const statements: Statement[] = [];
  const app = createApp();
  const responses = [];
  for (const country of countries) {
    const response = await app.request(`/api/v1/countries/${country.toLowerCase()}`, undefined, {
      REGISTRY_DB: recordingD1(db, statements),
    });
    responses.push({
      country,
      status: response.status,
      // An error body carries the random id of its request.
      body: (await response.text()).replaceAll(
        response.headers.get("x-request-id") ?? "",
        "<request-id>",
      ),
      contentType: response.headers.get("content-type"),
      cacheControl: response.headers.get("cache-control"),
      etag: response.headers.get("etag"),
      release: response.headers.get("x-dataset-release"),
    });
  }
  return { responses, statements: statements.map(({ sql }) => sql) };
}

function jurisdictionOnlyCountries(bundle: ImportBundle) {
  const named = new Set<string>();
  for (const party of bundle.parties) named.add(party.country_code);
  for (const observation of bundle.observations) named.add(observation.country_code);
  for (const conflict of bundle.conflicts) {
    named.add((conflict.party_key.split(":")[0] ?? "").toUpperCase());
  }
  return [...countrySuperset(bundle)].filter((country) => !named.has(country));
}

/**
 * Imports `bundle`, then compares the stored statistics with
 * `repo.countryStats` for every country a party, an observation, a conflict
 * key or a source jurisdiction names. Returns the countries compared.
 */
async function compareEveryCountry(bundle: ImportBundle) {
  const db = migratedDatabase();
  db.exec(toImportSql(bundle));
  const release = db.prepare("SELECT id, has_country_stats AS marker FROM dataset_releases").get();
  expect(release).toEqual({ id: bundle.release.id, marker: 1 });

  const stored = new Map(
    (
      db.prepare("SELECT country_code, stats_json FROM country_stats").all() as Array<{
        country_code: string;
        stats_json: string;
      }>
    ).map((row) => [row.country_code, row.stats_json]),
  );
  const repo = new RegistryRepository(recordingD1(db, []));
  const countries = [...countrySuperset(bundle)].sort();
  for (const country of countries) {
    const expected = await repo.countryStats(bundle.release.id, country);
    const json = stored.get(country);
    // Same bytes as the aggregation, key and array order included.
    expect({ country, stats: json ?? JSON.stringify(noStats) }).toEqual({
      country,
      stats: JSON.stringify(expected),
    });
  }
  return countries;
}

function countrySuperset(bundle: ImportBundle) {
  const countries = new Set<string>();
  for (const party of bundle.parties) countries.add(party.country_code);
  for (const observation of bundle.observations) countries.add(observation.country_code);
  // The API upper-cases the country it is asked about (parseCountryCode).
  for (const conflict of bundle.conflicts) {
    countries.add((conflict.party_key.split(":")[0] ?? "").toUpperCase());
  }
  for (const source of bundle.sources) {
    for (const country of JSON.parse(source.jurisdictions_json) as string[]) countries.add(country);
  }
  return countries;
}

function storedStats(bundle: ImportBundle) {
  return new Map(
    bundle.countryStats.map((row) => [
      row.country_code,
      JSON.parse(row.stats_json) as CountryStats,
    ]),
  );
}

function conflictOf(
  bundle: ImportBundle,
  key: string,
  partyKey: string,
): ImportBundle["conflicts"][number] {
  return {
    key,
    party_key: partyKey,
    role: null,
    conflict_type: "NAME_DIFFERENCE",
    severity: "MEDIUM",
    summary: "Synthetic conflict.",
    details_json: "{}",
    source_ids_json: "[]",
    detected_at: "1970-01-01T00:00:00.000Z",
    dataset_release_id: bundle.release.id,
  };
}
