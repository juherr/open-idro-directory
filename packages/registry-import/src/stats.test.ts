import { describe, expect, it } from "vitest";
import { computeReleaseStats, type ReleaseRows } from "./stats.js";

describe("release statistics", () => {
  it("keys every map in SQLite's binary order, not the locale's", () => {
    // Binary order puts upper case before lower case and '-' before '_';
    // localeCompare does neither.
    const ids = ["fr_a", "fr-b", "FR", "de"];
    const rows: ReleaseRows = {
      parties: [],
      partyRoles: [],
      observations: ids.map((id) => ({ country_code: id }) as ReleaseRows["observations"][number]),
      conflicts: [],
      sources: ids.map(
        (id, index) => ({ id, record_count: index }) as ReleaseRows["sources"][number],
      ),
    };

    const stats = computeReleaseStats(rows);

    expect(Object.keys(stats.countsByIdentifierCountry)).toEqual(["FR", "de", "fr-b", "fr_a"]);
    expect(Object.entries(stats.countsBySource)).toEqual([
      ["FR", 2],
      ["de", 3],
      ["fr-b", 1],
      ["fr_a", 0],
    ]);
  });

  it("counts sources by their reported record count and conflicts by severity", () => {
    const stats = computeReleaseStats({
      parties: [],
      partyRoles: [],
      observations: [],
      conflicts: (["HIGH", "MEDIUM", "HIGH"] as const).map(
        (severity) => ({ severity }) as ReleaseRows["conflicts"][number],
      ),
      sources: [{ id: "fr-afirev", record_count: 42 } as ReleaseRows["sources"][number]],
    });

    expect(stats.countsBySource).toEqual({ "fr-afirev": 42 });
    expect(stats.conflictCounts).toEqual({ HIGH: 2, MEDIUM: 1 });
    expect(stats.totalConflicts).toBe(3);
  });
});
