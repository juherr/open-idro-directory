import { describe, expect, it } from "vitest";
import { computeCountryStats, computeReleaseStats, type ReleaseRows } from "./stats.js";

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

describe("country statistics", () => {
  type Rows = Parameters<typeof computeCountryStats>[0];
  const party = (key: string, country_code: string, consolidated_status: string) =>
    ({ key, country_code, consolidated_status }) as Rows["parties"][number];
  const role = (party_key: string, role: string) =>
    ({ party_key, role }) as Rows["partyRoles"][number];
  const observation = (country_code: string, source_id: string, authority_level: string) =>
    ({ country_code, source_id, authority_level }) as Rows["observations"][number];
  const conflict = (party_key: string) => ({ party_key }) as Rows["conflicts"][number];

  it("counts as the per-country SQL of the API does", () => {
    const stats = computeCountryStats({
      parties: [
        party("FR:AAA", "FR", "INACTIVE"),
        party("FR:BBB", "FR", "ACTIVE"),
        party("FR:CCC", "FR", "ACTIVE"),
        party("DE:AAA", "DE", "ACTIVE"),
      ],
      partyRoles: [
        role("FR:AAA", "EMSP"),
        role("FR:AAA", "CPO"),
        role("FR:BBB", "CPO"),
        role("DE:AAA", "CPO"),
        // An orphan role row: the API joins it to no party, so no country.
        role("BE:ZZZ", "CPO"),
      ],
      observations: [
        // Counted on the observation's own country, not its party's.
        observation("BE", "fr-afirev", "SECONDARY"),
        observation("FR", "fr-afirev", "AUTHORITATIVE"),
        observation("FR", "fr-afirev", "AUTHORITATIVE"),
        observation("FR", "de-bdew", "SECONDARY"),
      ],
      conflicts: [conflict("FR:AAA"), conflict("FR:BBB")],
    });

    expect([...stats.keys()]).toEqual(["BE", "DE", "FR"]);
    expect(stats.get("FR")).toEqual({
      statuses: [
        { key: "ACTIVE", count: 2 },
        { key: "INACTIVE", count: 1 },
      ],
      roles: [
        { key: "CPO", count: 2 },
        { key: "EMSP", count: 1 },
      ],
      observations: [
        { source_id: "de-bdew", authority_level: "SECONDARY", count: 1 },
        { source_id: "fr-afirev", authority_level: "AUTHORITATIVE", count: 2 },
      ],
      conflicts: 2,
    });
    expect(stats.get("BE")).toEqual({
      statuses: [],
      roles: [],
      observations: [{ source_id: "fr-afirev", authority_level: "SECONDARY", count: 1 }],
      conflicts: 0,
    });
  });

  it("orders keys in SQLite's binary order, not the locale's", () => {
    const stats = computeCountryStats({
      parties: ["fr_a", "fr-b", "FR", "de"].map((status, index) =>
        party(`FR:${index}`, "FR", status),
      ),
      partyRoles: [],
      observations: [
        observation("FR", "fr_a", "SECONDARY"),
        observation("FR", "fr-b", "SECONDARY"),
        observation("FR", "fr-b", "AUTHORITATIVE"),
      ],
      conflicts: [],
    });

    expect(stats.get("FR")?.statuses.map((row) => row.key)).toEqual(["FR", "de", "fr-b", "fr_a"]);
    expect(
      stats.get("FR")?.observations.map((row) => `${row.source_id}/${row.authority_level}`),
    ).toEqual(["fr-b/AUTHORITATIVE", "fr-b/SECONDARY", "fr_a/SECONDARY"]);
  });

  it("counts conflicts by key prefix, ignoring ASCII case as LIKE does", () => {
    const stats = computeCountryStats({
      parties: [party("FR:AAA", "FR", "ACTIVE")],
      partyRoles: [],
      observations: [],
      // A conflict whose prefix names a country no party or observation has
      // still answers for that country; "fr:" matches "FR:%".
      conflicts: [conflict("fr:AAA"), conflict("FR:BBB"), conflict("NL:CCC"), conflict("FRX:1")],
    });

    expect(stats.get("FR")?.conflicts).toBe(2);
    expect(stats.get("NL")).toEqual({ statuses: [], roles: [], observations: [], conflicts: 1 });
    expect(stats.has("fr")).toBe(false);
  });
});
