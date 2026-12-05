import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  discrepancyCategorySchema,
  discrepancySeveritySchema,
} from "@open-idro-directory/registry-model";
import { describe, expect, it } from "vitest";
import { discrepancyPayload } from "../src/application/mappers.js";
import { createApp } from "../src/http/app.js";
import {
  CACHE_CONTROL,
  DISCREPANCY_CATEGORIES,
  DISCREPANCY_SEVERITIES,
} from "../src/domain/constants.js";
import type { DiscrepancyRow } from "../src/infrastructure/d1/types.js";
import { migratedDatabase, recordingD1 } from "./support/sqlite-d1.js";

/**
 * The discrepancy findings of #120, served from the migrated SQLite: filters
 * and pagination run on the real `discrepancies` table and its indexes.
 */

const RELEASE = "release-1";

const unavailableEvidence = [
  {
    recordKey: null,
    registryId: "pl-eipa",
    retrievedAt: "2026-11-23T12:48:29.197Z",
    lastSeenAt: null,
    healthState: "UNAVAILABLE",
    recordCount: 14,
  },
];

const staleEvidence = [
  {
    recordKey: "de-bdew:DE:XYZ:CPO",
    registryId: "de-bdew",
    retrievedAt: "2026-10-01T08:00:00.000Z",
    lastSeenAt: "2026-10-01T08:00:00.000Z",
    healthState: "STALE",
  },
];

const roleEvidence = [
  {
    recordKey: "fr-afirev:FR:ABC:CPO",
    registryId: "fr-afirev",
    retrievedAt: "2026-11-30T13:44:48.697Z",
    lastSeenAt: "2026-11-30T13:44:48.697Z",
    firstSeenAt: "2026-01-02T03:04:05.006Z",
    role: "CPO",
    organizationName: "Société Exemple",
  },
  {
    recordKey: "eu-gireve:FR:ABC:EMSP",
    registryId: "eu-gireve",
    retrievedAt: "2026-11-29T00:00:00.000Z",
    lastSeenAt: "2026-11-28T00:00:00.000Z",
    role: "EMSP",
  },
];

function finding(overrides: Partial<DiscrepancyRow>): DiscrepancyRow {
  return {
    key: "000000",
    dataset_release_id: RELEASE,
    party_key: "FR:ABC",
    country_code: "FR",
    party_id: "ABC",
    role: "CPO",
    e_mobility_id: "FRABC",
    category: "CONFLICTING_ROLE",
    severity: "HIGH",
    confidence: "high",
    issuing_registry_id: "fr-afirev",
    observed_registry_id: "eu-gireve",
    issuing_confirmation: "CONFIRMED",
    reason: null,
    summary: "FRABC has another role in eu-gireve.",
    evidence_json: JSON.stringify(roleEvidence),
    ...overrides,
  };
}

const rows: DiscrepancyRow[] = [
  finding({ key: "000001" }),
  finding({
    key: "000002",
    category: "ADDED_TO_ISSUING_REGISTER",
    severity: "INFO",
    observed_registry_id: "fr-afirev",
    summary: "FRABC is newly listed.",
  }),
  finding({
    key: "000003",
    party_key: null,
    country_code: "PL",
    party_id: null,
    role: null,
    e_mobility_id: null,
    category: "SOURCE_UNAVAILABLE",
    severity: "MEDIUM",
    issuing_registry_id: null,
    observed_registry_id: "pl-eipa",
    issuing_confirmation: null,
    summary: "pl-eipa could not be retrieved in the latest build.",
    evidence_json: JSON.stringify(unavailableEvidence),
  }),
  finding({
    key: "000004",
    party_key: "DE:XYZ",
    country_code: "DE",
    party_id: "XYZ",
    e_mobility_id: "DEXYZ",
    category: "SOURCE_STALE",
    severity: "LOW",
    confidence: "medium",
    issuing_registry_id: "de-bdew",
    observed_registry_id: "de-bdew",
    issuing_confirmation: "SOURCE_STALE",
    reason: "The register was last read 60 days ago.",
    summary: "de-bdew is stale.",
    evidence_json: JSON.stringify(staleEvidence),
  }),
  finding({
    key: "000005",
    severity: "LOW",
    category: "CONFLICTING_NAME",
    observed_registry_id: "fr-afirev",
  }),
  // Another release: never served.
  finding({ key: "000001", dataset_release_id: "release-0" }),
];

function seed(db: DatabaseSync) {
  db.exec("PRAGMA foreign_keys = OFF");
  db.prepare(
    `INSERT INTO dataset_releases (id, git_commit_sha, git_ref, generated_at, imported_at,
       dataset_checksum, schema_version, record_count, source_count, importer_version)
     VALUES (?, 'sha', 'main', 't', 't', 'checksum', '1', 0, 0, '0.1.0')`,
  ).run(RELEASE);
  db.prepare("INSERT INTO active_dataset (singleton, dataset_release_id) VALUES (1, ?)").run(
    RELEASE,
  );
  const columns = Object.keys(rows[0] as DiscrepancyRow);
  const insert = db.prepare(
    `INSERT INTO discrepancies (${columns.join(", ")})
     VALUES (${columns.map(() => "?").join(", ")})`,
  );
  for (const row of rows) insert.run(...(Object.values(row) as SQLInputValue[]));
}

function request(path: string) {
  const db = migratedDatabase();
  seed(db);
  return createApp().request(path, undefined, { REGISTRY_DB: recordingD1(db, []) });
}

interface Page {
  items: Array<Record<string, unknown> & { key: string }>;
  pagination: { nextCursor: string | null };
}

async function page(path: string) {
  const response = await request(path);
  expect(response.status).toBe(200);
  return ((await response.json()) as { data: Page }).data;
}

async function keys(path: string) {
  return (await page(path)).items.map((item) => item.key);
}

describe("GET /api/v1/discrepancies (#120)", () => {
  it("lists the release's findings in report order, with the dataset cache headers", async () => {
    const response = await request("/api/v1/discrepancies");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL.default);
    expect(response.headers.get("etag")).toMatch(/^"/);
    const body = (await response.json()) as { data: Page };
    expect(body.data.items.map((item) => item.key)).toEqual([
      "000001",
      "000002",
      "000003",
      "000004",
      "000005",
    ]);
    expect(body.data.pagination).toEqual({ nextCursor: null });
  });

  it("returns a finding's fields, its evidence and source timestamps verbatim", async () => {
    const { items } = await page("/api/v1/discrepancies?limit=1");

    expect(items[0]).toEqual({
      key: "000001",
      countryCode: "FR",
      issuingRegistryId: "fr-afirev",
      observedRegistryId: "eu-gireve",
      category: "CONFLICTING_ROLE",
      severity: "HIGH",
      confidence: "high",
      identifier: { countryCode: "FR", partyId: "ABC", role: "CPO", eMobilityId: "FRABC" },
      issuingConfirmation: "CONFIRMED",
      reason: null,
      summary: "FRABC has another role in eu-gireve.",
      evidence: roleEvidence,
    });
  });

  it("serves an unavailable or stale source under its own category, never as a removal", async () => {
    const { items } = await page("/api/v1/discrepancies");
    const unavailable = items.find((item) => item.key === "000003");
    const stale = items.find((item) => item.key === "000004");

    expect(unavailable).toMatchObject({
      category: "SOURCE_UNAVAILABLE",
      identifier: null,
      issuingRegistryId: null,
      evidence: unavailableEvidence,
    });
    expect(stale).toMatchObject({
      category: "SOURCE_STALE",
      issuingConfirmation: "SOURCE_STALE",
      reason: "The register was last read 60 days ago.",
      evidence: staleEvidence,
    });
    expect(items.map((item) => item.category)).not.toContain("REMOVED_FROM_ISSUING_REGISTER");
  });

  it.each([
    ["country=PL", ["000003"]],
    ["country=de", ["000004"]],
    ["issuingRegistry=fr-afirev", ["000001", "000002", "000005"]],
    ["observedRegistry=fr-afirev", ["000002", "000005"]],
    ["category=SOURCE_STALE", ["000004"]],
    ["severity=LOW", ["000004", "000005"]],
    ["country=FR&severity=LOW", ["000005"]],
    ["issuingRegistry=fr-afirev&observedRegistry=fr-afirev", ["000002", "000005"]],
    ["country=FR&category=CONFLICTING_ROLE&severity=HIGH", ["000001"]],
    ["severity=INFO&observedRegistry=pl-eipa", []],
  ])("filters on %s", async (filter, expected) => {
    expect(await keys(`/api/v1/discrepancies?${filter}`)).toEqual(expected);
  });

  it("pages with a keyset cursor", async () => {
    const first = await page("/api/v1/discrepancies?limit=3");
    expect(first.items.map((item) => item.key)).toEqual(["000001", "000002", "000003"]);
    expect(first.pagination.nextCursor).toEqual(expect.any(String));

    const second = await page(
      `/api/v1/discrepancies?limit=3&cursor=${encodeURIComponent(first.pagination.nextCursor ?? "")}`,
    );
    expect(second).toMatchObject({
      items: [{ key: "000004" }, { key: "000005" }],
      pagination: { nextCursor: null },
    });
  });

  it.each([
    "country=POL",
    "category=REMOVED",
    "severity=high",
    "severity=CRITICAL",
    "limit=0",
    "limit=201",
    "issuingRegistry=",
    "observedRegistry=",
    "type=ROLE",
  ])("rejects %s as an invalid query, uncached and without an ETag", async (filter) => {
    const response = await request(`/api/v1/discrepancies?${filter}`);

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_QUERY");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("etag")).toBeNull();
  });
});

describe("GET /api/v1/parties/{cc}/{pid}/discrepancies (#120)", () => {
  it("lists the findings that name the party, in report order", async () => {
    const response = await request("/api/v1/parties/fr/abc/discrepancies");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL.default);
    const body = (await response.json()) as { data: Page };
    expect(body.data.items.map((item) => item.key)).toEqual(["000001", "000002", "000005"]);
  });

  it.each([
    ["severity=LOW", ["000005"]],
    ["category=ADDED_TO_ISSUING_REGISTER", ["000002"]],
    ["category=CONFLICTING_ROLE&severity=HIGH", ["000001"]],
  ])("filters on %s", async (filter, expected) => {
    expect(await keys(`/api/v1/parties/FR/ABC/discrepancies?${filter}`)).toEqual(expected);
  });

  it("pages with a keyset cursor", async () => {
    const first = await page("/api/v1/parties/FR/ABC/discrepancies?limit=2");
    expect(first.items.map((item) => item.key)).toEqual(["000001", "000002"]);

    const second = await page(
      `/api/v1/parties/FR/ABC/discrepancies?limit=2&cursor=${encodeURIComponent(first.pagination.nextCursor ?? "")}`,
    );
    expect(second).toMatchObject({ items: [{ key: "000005" }], pagination: { nextCursor: null } });
  });

  it("answers the findings of a party the registry does not hold", async () => {
    // No parties row is seeded at all: DE:XYZ is known to the report only.
    expect(await keys("/api/v1/parties/DE/XYZ/discrepancies")).toEqual(["000004"]);
  });

  it("answers an empty list, not a 404, for a well-formed party without findings", async () => {
    expect(await page("/api/v1/parties/DE/QQQ/discrepancies")).toEqual({
      items: [],
      pagination: { nextCursor: null },
    });
  });

  it("never lists a finding without an identifier under a party", async () => {
    for (const path of ["PL/EIPA", "PL/ABC", "FR/ABC", "DE/XYZ"]) {
      expect(await keys(`/api/v1/parties/${path}/discrepancies`)).not.toContain("000003");
    }
  });

  it.each([
    "country=FR",
    "issuingRegistry=fr-afirev",
    "observedRegistry=fr-afirev",
    "severity=high",
  ])("rejects %s as an invalid query", async (filter) => {
    const response = await request(`/api/v1/parties/FR/ABC/discrepancies?${filter}`);

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_QUERY");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("etag")).toBeNull();
  });

  it("rejects a malformed party like the other party routes", async () => {
    const response = await request("/api/v1/parties/F1/ABC/discrepancies");

    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNSUPPORTED_IDENTIFIER");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("etag")).toBeNull();
  });
});

describe("discrepancyPayload", () => {
  it("names a complete identifier", () => {
    expect(discrepancyPayload(finding({})).identifier).toEqual({
      countryCode: "FR",
      partyId: "ABC",
      role: "CPO",
      eMobilityId: "FRABC",
    });
  });

  it("answers no identifier for a row without one", () => {
    expect(
      discrepancyPayload(
        finding({ party_key: null, party_id: null, role: null, e_mobility_id: null }),
      ).identifier,
    ).toBeNull();
  });

  it.each([
    ["party_key", { party_key: null }],
    ["party_id", { party_id: null }],
    ["role", { role: null }],
    ["e_mobility_id", { e_mobility_id: null }],
  ] as const)("answers no identifier when %s is NULL, never a partial one", (_, overrides) => {
    expect(discrepancyPayload(finding(overrides)).identifier).toBeNull();
  });
});

describe("discrepancy enums", () => {
  it("accept the categories of the import contract", () => {
    expect([...DISCREPANCY_CATEGORIES]).toEqual(discrepancyCategorySchema.options);
  });

  it("accept the import contract's severities, upper-cased as the import stores them", () => {
    expect([...DISCREPANCY_SEVERITIES]).toEqual(
      discrepancySeveritySchema.options.map((severity) => severity.toUpperCase()),
    );
  });
});
