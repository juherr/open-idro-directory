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
import { RegistryRepository } from "../src/infrastructure/d1/repository.js";
import { migratedDatabase, recordingD1 } from "./support/sqlite-d1.js";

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
