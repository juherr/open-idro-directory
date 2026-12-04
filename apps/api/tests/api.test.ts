import { describe, expect, it, vi } from "vitest";
import { ifNoneMatchMatches } from "../src/domain/etag.js";
import { createApp, type Env } from "../src/http/app.js";
import worker from "../src/index.js";
import type { SQLInputValue } from "node:sqlite";
import { CACHE_CONTROL } from "../src/domain/constants.js";
import type { NonIdrrObservationRow, SourceRow } from "../src/infrastructure/d1/types.js";
import {
  fakeD1,
  first,
  nonIdrrObservation,
  release,
  source,
  unknownPartyNonIdrrObservation,
  type FakeD1Options,
} from "./support/api-fixtures.js";
import { migratedDatabase, recordingD1 } from "./support/sqlite-d1.js";

// Passthrough, so a test can fail a request right after its ETag is set.
vi.mock("../src/domain/etag.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/domain/etag.js")>();
  return { ...original, ifNoneMatchMatches: vi.fn(original.ifNoneMatchMatches) };
});

describe("Cloudflare API", () => {
  it("serves the root response with disclaimer and ETag", async () => {
    const response = await request("/api/v1");
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toMatch(/^"/);
    expect(response.headers.get("x-dataset-release")).toBe(release.id);
    const body = (await response.json()) as { data: { disclaimer: string } };
    expect(body.data.disclaimer).toContain("does not issue e-mobility identifiers");
  });

  it("returns 304 when the ETag matches", async () => {
    const first = await request("/api/v1/dataset");
    const second = await request("/api/v1/dataset", {
      headers: { "If-None-Match": first.headers.get("etag") ?? "" },
    });
    expect(second.status).toBe(304);
  });

  it("returns 304 when an If-None-Match list holds the weak form of the ETag", async () => {
    const first = await request("/api/v1/dataset");
    const second = await request("/api/v1/dataset", {
      headers: { "If-None-Match": `"other", W/${first.headers.get("etag") ?? ""}` },
    });
    expect(second.status).toBe(304);
  });

  it("lists and resolves parties", async () => {
    const list = await request("/api/v1/parties?country=fr&limit=1");
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { data: { items: Array<{ eMobilityId: string }> } };
    expect(listBody.data.items[0]?.eMobilityId).toBe("FRABC");

    const legalNameSearch = await request("/api/v1/parties?q=legal%20group&limit=1");
    expect(legalNameSearch.status).toBe(200);
    const legalNameSearchBody = (await legalNameSearch.json()) as {
      data: { items: Array<{ eMobilityId: string }> };
    };
    expect(legalNameSearchBody.data.items[0]?.eMobilityId).toBe("FRABC");

    const resolved = await request("/api/v1/resolve/FRABC");
    const resolvedBody = (await resolved.json()) as { data: { party: { partyId: string } } };
    expect(resolvedBody.data.party.partyId).toBe("ABC");
  });

  it("rejects unsupported identifier formats", async () => {
    const response = await request("/api/v1/resolve/FRABC123456");
    expect(response.status).toBe(422);
  });

  it("rejects an unsupported identifier even when If-None-Match is *", async () => {
    const response = await request("/api/v1/resolve/FRABC123456", {
      headers: { "If-None-Match": "*" },
    });
    expect(response.status).toBe(422);
  });

  it("falls back to the source row when the authority join misses", async () => {
    // Between migration 0004 and the next import, sources.authority_id is NULL for
    // every row, so the LEFT JOIN yields no authority columns. The response must
    // still describe the source rather than reporting a nameless authority.
    const unjoined: SourceRow = {
      ...source,
      authority_id: null,
      joined_authority_name: null,
      joined_authority_level: null,
      authority_jurisdictions_json: null,
      authority_homepage_url: null,
      authority_notes: null,
    };
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => (sql.includes("FROM sources") ? unjoined : first(sql, [], release)),
          all: async () => ({ results: [] }),
        }),
      }),
    } as unknown as D1Database;
    const app = createApp();
    const response = await app.request("/api/v1/sources/fr-afirev", undefined, {
      REGISTRY_DB: db,
    } satisfies Env);
    const body = (await response.json()) as {
      data: {
        authority: { name: string; level: string; jurisdictions: string[]; homepageUrl: string };
        authorityName: string;
      };
    };

    expect(response.status).toBe(200);
    expect(body.data.authority).toMatchObject({
      name: "AFIREV",
      level: "AUTHORITATIVE",
      jurisdictions: ["FR"],
      homepageUrl: "https://afirev.fr/",
    });
    expect(body.data.authorityName).toBe("AFIREV");
  });

  it("rejects unknown query filters", async () => {
    const response = await request("/api/v1/parties?unknown=1");
    expect(response.status).toBe(400);
  });

  it("exposes source health, observations, conflicts, stats and OpenAPI", async () => {
    const sourceResponse = await request("/api/v1/sources/fr-afirev");
    const sourceBody = (await sourceResponse.json()) as {
      data: {
        authority: { id: string; name: string; level: string; homepageUrl: string };
        registry: { url: string; observationType: string };
        publication: { machineReadableUrl: string; verifiedAt: string };
        machineReadableUrl: string;
        verifiedAt: string;
        reuse: {
          status: string;
          licence: { name: string; url: string };
          attributionNotice: string;
          redistributionAllowed: boolean;
          notes: null;
        };
        disclaimer: string;
      };
    };
    expect(sourceBody.data).toMatchObject({
      authority: {
        id: "fr-afirev",
        name: "AFIREV",
        level: "AUTHORITATIVE",
        homepageUrl: "https://afirev.fr/",
      },
      registry: {
        url: "https://api.afirev.fr/public/prefixes",
        observationType: "OFFICIAL_ASSIGNMENT",
      },
      publication: {
        machineReadableUrl: "https://api.afirev.fr/public/prefixes",
        verifiedAt: "2026-01-02",
      },
      machineReadableUrl: "https://api.afirev.fr/public/prefixes",
      verifiedAt: "2026-01-02",
      reuse: {
        status: "licensed",
        licence: {
          name: "CC BY 4.0",
          url: "https://creativecommons.org/licenses/by/4.0/",
        },
        attributionNotice: "Cite the source.",
        redistributionAllowed: true,
        notes: null,
      },
    });
    expect(sourceBody.data).not.toHaveProperty("license");
    expect(sourceBody.data.disclaimer).toContain("independent aggregation");
    expect((await request("/api/v1/sources/fr-afirev/health")).status).toBe(200);
    expect((await request("/api/v1/parties/FR/ABC/observations")).status).toBe(200);
    expect((await request("/api/v1/parties/FR/ABC/conflicts")).status).toBe(200);
    const stats = await request("/api/v1/stats");
    expect(stats.status).toBe(200);
    const statsBody = (await stats.json()) as {
      data: {
        countsByCountry: Record<string, number>;
        countsByIdentifierCountry: Record<string, number>;
        countsByPartyCountry: Record<string, number>;
      };
    };
    expect(statsBody.data.countsByCountry.FR).toBe(2);
    expect(statsBody.data.countsByIdentifierCountry.FR).toBe(2);
    expect(statsBody.data.countsByPartyCountry.FR).toBe(1);
    expect((await request("/openapi.json")).status).toBe(200);
  });

  it("serves a country summary", async () => {
    const response = await request("/api/v1/countries/fr");
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toMatch(/^"/);
    const body = (await response.json()) as {
      data: Record<string, unknown> & { sources: Array<Record<string, unknown>> };
      meta: { datasetReleaseId: string };
    };

    expect(body.meta.datasetReleaseId).toBe(release.id);
    expect(body.data).toMatchObject({
      countryCode: "FR",
      authorities: [{ id: "fr-afirev", name: "AFIREV", level: "AUTHORITATIVE" }],
      coverage: { status: "PUBLISHED", declaredRoles: ["CPO", "EMSP"], publishedRoles: { CPO: 1 } },
      statistics: { parties: 1, partyRoles: 1, observations: 2, conflicts: 1 },
      datasetTimestamp: release.generated_at,
    });
    expect(body.data.sources).toEqual([
      expect.objectContaining({
        id: "fr-afirev",
        countryObservations: { total: 2, byAuthorityLevel: { AUTHORITATIVE: 2 } },
      }),
    ]);
  });

  it("serves the same country summary from a release with stored country statistics", async () => {
    const storedDb = fakeD1({ activeRelease: { ...release, has_country_stats: 1 } });
    for (const path of ["/api/v1/countries/fr", "/api/v1/countries/ZZ"]) {
      const stored = await createApp().request(path, undefined, { REGISTRY_DB: storedDb });
      const aggregated = await request(path);

      // An error body carries the random id of its request.
      const body = async (response: Response) =>
        (await response.text()).replaceAll(response.headers.get("x-request-id") ?? "", "<id>");

      expect({ path, status: stored.status, body: await body(stored) }).toEqual({
        path,
        status: aggregated.status,
        body: await body(aggregated),
      });
    }
  });

  it("returns a documented error for an unknown country", async () => {
    const response = await request("/api/v1/countries/ZZ");
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("COUNTRY_NOT_FOUND");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("etag")).toBeNull();
  });

  it("never revalidates a JSON error into a 304", async () => {
    const response = await request("/api/v1/countries/ZZ", {
      headers: { "If-None-Match": "*" },
    });
    expect(response.status).toBe(404);
  });

  it("rejects a malformed country code", async () => {
    const response = await request("/api/v1/countries/F1");
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_COUNTRY_CODE");
  });

  it("documents the country summary and its errors in OpenAPI", async () => {
    const document = (await (await request("/openapi.json")).json()) as {
      paths: Record<string, { get: { responses: Record<string, unknown> } }>;
      components: { schemas: Record<string, { required?: string[] }> };
    };
    const responses = document.paths["/api/v1/countries/{countryCode}"]?.get.responses;
    const errorSchema = { $ref: "#/components/schemas/ErrorResponse" };

    expect(JSON.stringify(responses?.["200"])).toContain("#/components/schemas/CountrySummary");
    expect(responses?.["404"]).toMatchObject({
      description: expect.stringContaining("COUNTRY_NOT_FOUND"),
      content: { "application/json": { schema: errorSchema } },
    });
    expect(responses?.["422"]).toMatchObject({
      description: expect.stringContaining("INVALID_COUNTRY_CODE"),
      content: { "application/json": { schema: errorSchema } },
    });

    const summary = (await (await request("/api/v1/countries/FR")).json()) as {
      data: Record<string, unknown>;
    };
    expect(document.components.schemas.CountrySummary?.required?.slice().sort()).toEqual(
      Object.keys(summary.data).sort(),
    );
    expect(document.components.schemas.SourceRegistry?.required).toContain("supportedRoles");
  });

  it("declares a required path parameter for every path template variable", async () => {
    const document = (await (await request("/openapi.json")).json()) as {
      paths: Record<string, { get: { parameters?: Array<Record<string, unknown>> } }>;
    };
    const pathParameters = (parameters: Array<Record<string, unknown>> = []) =>
      parameters.filter((parameter) => parameter.in === "path");

    expect(document.paths["/api/v1/countries/{countryCode}"]?.get.parameters).toEqual([
      { name: "countryCode", in: "path", required: true, schema: { type: "string" } },
    ]);
    for (const [path, item] of Object.entries(document.paths)) {
      const variables = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
      expect(pathParameters(item.get.parameters), path).toEqual(
        variables.map((name) => ({ name, in: "path", required: true, schema: { type: "string" } })),
      );
    }
  });

  describe("statistics", () => {
    const statsFields = [
      "totalParties",
      "totalPartyRoles",
      "totalObservations",
      "totalConflicts",
      "countsByCountry",
      "countsByIdentifierCountry",
      "countsByPartyCountry",
      "countsByRole",
      "countsByStatus",
      "countsByAuthorityLevel",
      "countsBySource",
      "conflictCounts",
      "datasetTimestamp",
    ];
    // Differs from every count the fake D1 aggregates, so it proves the source.
    const stored = {
      totalParties: 6400,
      totalPartyRoles: 8700,
      totalObservations: 8800,
      totalConflicts: 0,
      countsByCountry: { DE: 5000, FR: 3800 },
      countsByIdentifierCountry: { DE: 5000, FR: 3800 },
      countsByPartyCountry: { DE: 4000, FR: 2400 },
      countsByRole: { CPO: 4500, EMSP: 4200 },
      countsByStatus: { ACTIVE: 6400 },
      countsByAuthorityLevel: { AUTHORITATIVE: 6400 },
      countsBySource: { "de-bdew": 5000, "fr-afirev": 3800 },
      conflictCounts: {},
    };

    function statsRequest(activeRelease: typeof release, init?: RequestInit) {
      return createApp().request("/api/v1/stats", init, {
        REGISTRY_DB: fakeD1({ activeRelease }),
      } satisfies Env);
    }

    it("serves the statistics stored with the release", async () => {
      const response = await statsRequest({ ...release, stats_json: JSON.stringify(stored) });

      expect(response.status).toBe(200);
      const body = (await response.json()) as { data: Record<string, unknown> };
      expect(body.data).toEqual({ ...stored, datasetTimestamp: release.generated_at });
      expect(Object.keys(body.data)).toEqual(statsFields);
    });

    it("aggregates the release when it carries no stored statistics", async () => {
      const response = await statsRequest({ ...release, stats_json: null });

      expect(response.status).toBe(200);
      const body = (await response.json()) as { data: Record<string, unknown> };
      expect(body.data).toMatchObject({ totalParties: 1, countsByPartyCountry: { FR: 1 } });
      expect(Object.keys(body.data)).toEqual(statsFields);
    });

    it("keeps the dataset ETag and revalidation on the stored path", async () => {
      const withStats = { ...release, stats_json: JSON.stringify(stored) };
      const served = await statsRequest(withStats);
      const aggregated = await statsRequest(release);

      expect(served.headers.get("etag")).toBe(aggregated.headers.get("etag"));
      expect(served.headers.get("cache-control")).toBe(aggregated.headers.get("cache-control"));
      const revalidated = await statsRequest(withStats, {
        headers: { "If-None-Match": served.headers.get("etag") ?? "" },
      });
      expect(revalidated.status).toBe(304);
    });
  });

  // The website is served by apps/web (#144): outside the API, its docs and its
  // OpenAPI document, the API Worker answers with its JSON error envelope.
  it.each(["/", "/explore/", "/countries/fr/", "/shared.js", "/does-not-exist"])(
    "answers %s with an uncached JSON ROUTE_NOT_FOUND",
    async (path) => {
      const response = await workerRequest(path);

      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("etag")).toBeNull();
      const body = (await response.json()) as { error: { code: string; requestId: string } };
      expect(body.error.code).toBe("ROUTE_NOT_FOUND");
      expect(body.error.requestId).toEqual(expect.any(String));
    },
  );

  it("still serves the API documentation through the Worker", async () => {
    const response = await workerRequest("/docs");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
  });

  it("serves the API through the Worker", async () => {
    const stats = await workerRequest("/api/v1/stats");
    expect(stats.status).toBe(200);
    const statsBody = (await stats.json()) as {
      data: { totalParties: number; countsByIdentifierCountry: Record<string, number> };
    };
    expect(statsBody.data.totalParties).toBe(1);
    expect(statsBody.data.countsByIdentifierCountry.FR).toBe(2);
  });

  it.each(["/api/v1/dataset", "/api/v1/sources"])(
    "does not revalidate %s across releases that share a dataset checksum",
    async (path) => {
      const etag = (await workerRequest(path)).headers.get("etag");
      expect(etag).toMatch(/^"/);

      const next = { ...release, id: "release-2", generated_at: "2026-06-16T06:39:47.501Z" };
      const response = await workerRequest(
        path,
        { headers: { "If-None-Match": etag ?? "" } },
        { activeRelease: next },
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("x-dataset-release")).toBe("release-2");
    },
  );

  it("drops the success ETag from an error raised after it was set", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    vi.mocked(ifNoneMatchMatches).mockImplementationOnce(() => {
      throw new Error("revalidation failed");
    });
    const response = await workerRequest("/api/v1/dataset");

    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("etag")).toBeNull();
  });
});

describe("non-IDRR observations (#184)", () => {
  const route = "/api/v1/parties/FR/ABC/non-idrr-observations";

  it("lists a party's observations with their licence and carried-over flag", async () => {
    const response = await request(route);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(CACHE_CONTROL.default);
    expect(response.headers.get("etag")).toMatch(/^"/);
    const body = (await response.json()) as { data: unknown };
    expect(body.data).toEqual({
      items: [
        {
          key: "ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:CPO",
          scheme: "EMI3_OPERATOR_ID",
          countryCode: "FR",
          partyId: "ABC",
          normalizedValue: "FRABC",
          role: "CPO",
          status: "ACTIVE",
          organization: {
            name: "Example Mobility",
            legalName: "Example Legal Group",
            website: "https://example.com",
          },
          source: {
            sourceId: "ie-tii-dxp",
            name: "TII Data Exchange Platform",
            authorityLevel: "SECONDARY",
            observationType: "NETWORK_REGISTRATION",
            sourceRecordId: "dxp-1",
            sourceValue: "FR*ABC",
            sourceUrl: "https://dxp.example/feed",
            evidenceUrl: "https://dxp.example/feed#dxp-1",
            firstSeenAt: "2026-01-01T00:00:00.000Z",
            lastSeenAt: "2026-01-02T00:00:00.000Z",
          },
          lastObservedAt: "2026-01-03T00:00:00.000Z",
          carriedOver: true,
          confidence: 0.7,
          licence: {
            name: "CC BY 4.0",
            url: "https://creativecommons.org/licenses/by/4.0/",
            attributionNotice: "Contains TII data.",
          },
        },
      ],
      pagination: { nextCursor: null },
    });
  });

  it("revalidates the route with the dataset ETag", async () => {
    const first = await request(route);
    const second = await request(route, {
      headers: { "If-None-Match": first.headers.get("etag") ?? "" },
    });
    expect(second.status).toBe(304);
  });

  it("serves the observations of a party the registry does not hold", async () => {
    const response = await request("/api/v1/parties/ie/new/non-idrr-observations");

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { items: Array<{ partyId: string; carriedOver: boolean; licence: unknown }> };
    };
    expect(body.data.items).toEqual([
      expect.objectContaining({
        partyId: "NEW",
        carriedOver: false,
        licence: { name: null, url: null, attributionNotice: null },
      }),
    ]);
  });

  it("answers an empty list, not a 404, for a party without observations", async () => {
    const response = await request("/api/v1/parties/DE/QQQ/non-idrr-observations");

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: unknown };
    expect(body.data).toEqual({ items: [], pagination: { nextCursor: null } });
  });

  it("rejects a malformed party like the other party routes", async () => {
    const response = await request("/api/v1/parties/F1/ABC/non-idrr-observations");

    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNSUPPORTED_IDENTIFIER");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("etag")).toBeNull();
  });

  it("documents the route, its filters and its item schema in OpenAPI", async () => {
    const document = (await (await request("/openapi.json")).json()) as {
      paths: Record<
        string,
        {
          get: {
            description?: string;
            parameters: Array<{ name: string; in: string }>;
            responses: Record<string, unknown>;
          };
        }
      >;
      components: { schemas: Record<string, { required?: string[]; description?: string }> };
    };
    const operation =
      document.paths["/api/v1/parties/{countryCode}/{partyId}/non-idrr-observations"]?.get;

    expect(JSON.stringify(operation?.responses["200"])).toContain(
      "#/components/schemas/NonIdrrObservation",
    );
    expect(operation?.responses["400"]).toBeDefined();
    expect(operation?.parameters.filter((parameter) => parameter.in === "query")).toEqual(
      ["source", "scheme", "observationType", "limit", "cursor"].map((name) =>
        expect.objectContaining({ name, in: "query" }),
      ),
    );
    expect(operation?.description).toContain("never merged into registry records");
    expect(operation?.description).toContain("never implies a deregistration");
    expect(operation?.description).toContain("carriedOver");

    const body = (await (await request(route)).json()) as {
      data: { items: Array<Record<string, unknown>> };
    };
    expect(document.components.schemas.NonIdrrObservation?.required?.slice().sort()).toEqual(
      Object.keys(body.data.items[0] ?? {}).sort(),
    );
  });

  it("rejects an unknown filter", async () => {
    const response = await request(`${route}?severity=HIGH`);

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_QUERY");
  });

  it("rejects an observation type outside the documented enum", async () => {
    const response = await request(`${route}?observationType=RUMOUR`);

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_QUERY");
  });

  describe("on SQLite", () => {
    const rows: NonIdrrObservationRow[] = [
      nonIdrrObservation,
      {
        ...nonIdrrObservation,
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:EMSP",
        role: "EMSP",
        observation_type: "INFRASTRUCTURE_OBSERVATION",
      },
      {
        ...nonIdrrObservation,
        key: "other-feed:LEGACY:FRABC:CPO",
        scheme: "LEGACY",
        source_id: "other-feed",
      },
      unknownPartyNonIdrrObservation,
    ];

    function sqliteRequest(path: string) {
      const db = migratedDatabase();
      db.prepare(
        `INSERT INTO dataset_releases (id, git_commit_sha, git_ref, generated_at, imported_at,
           dataset_checksum, schema_version, record_count, source_count, importer_version)
         VALUES (?, 'sha', 'main', 't', 't', 'checksum', '1', 0, 0, '0.1.0')`,
      ).run(release.id);
      db.prepare("INSERT INTO active_dataset (singleton, dataset_release_id) VALUES (1, ?)").run(
        release.id,
      );
      const columns = Object.keys(nonIdrrObservation);
      const insert = db.prepare(
        `INSERT INTO non_idrr_observations (${columns.join(", ")})
         VALUES (${columns.map(() => "?").join(", ")})`,
      );
      for (const row of rows) insert.run(...(Object.values(row) as SQLInputValue[]));
      return createApp().request(path, undefined, { REGISTRY_DB: recordingD1(db, []) });
    }

    async function keys(path: string) {
      const response = await sqliteRequest(path);
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        data: { items: Array<{ key: string }>; pagination: { nextCursor: string | null } };
      };
      return { keys: body.data.items.map((item) => item.key), next: body.data.pagination };
    }

    it("lists only the requested party, in key order", async () => {
      expect((await keys(route)).keys).toEqual([
        "ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:CPO",
        "ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:EMSP",
        "other-feed:LEGACY:FRABC:CPO",
      ]);
    });

    it.each([
      ["source=other-feed", ["other-feed:LEGACY:FRABC:CPO"]],
      [
        "scheme=EMI3_OPERATOR_ID",
        ["ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:CPO", "ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:EMSP"],
      ],
      ["observationType=INFRASTRUCTURE_OBSERVATION", ["ie-tii-dxp:EMI3_OPERATOR_ID:FRABC:EMSP"]],
    ])("filters on %s", async (filter, expected) => {
      expect((await keys(`${route}?${filter}`)).keys).toEqual(expected);
    });

    it("pages with a keyset cursor", async () => {
      const firstPage = await keys(`${route}?limit=2`);
      expect(firstPage.keys).toHaveLength(2);
      expect(firstPage.next.nextCursor).toEqual(expect.any(String));

      const secondPage = await keys(
        `${route}?limit=2&cursor=${encodeURIComponent(firstPage.next.nextCursor ?? "")}`,
      );
      expect(secondPage).toEqual({
        keys: ["other-feed:LEGACY:FRABC:CPO"],
        next: { nextCursor: null },
      });
    });
  });
});

function request(path: string, init?: RequestInit) {
  const app = createApp();
  return app.request(path, init, { REGISTRY_DB: fakeD1() } satisfies Env);
}

function workerRequest(path: string, init?: RequestInit, options?: FakeD1Options) {
  return worker.fetch(
    new Request(`https://example.test${path}`, init) as Parameters<
      NonNullable<typeof worker.fetch>
    >[0],
    { REGISTRY_DB: fakeD1(options) } satisfies Env,
    {} as ExecutionContext,
  );
}
