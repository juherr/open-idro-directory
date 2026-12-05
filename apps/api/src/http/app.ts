import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import type { CountryStats, ReleaseStats } from "@open-idro-directory/registry-model";
import {
  aggregatedReleaseStats,
  conflictPayload,
  countrySummaryPayload,
  datasetPayload,
  discrepancyPayload,
  listPayload,
  nonIdrrObservationPayload,
  observationPayload,
  partyPayload,
  sourcePayload,
  statsPayload,
} from "../application/mappers.js";
import {
  API_PREFIX,
  API_VERSION,
  CACHE_CONTROL,
  DISCLAIMER,
  REPOSITORY_URL,
  SCHEMA_VERSION,
} from "../domain/constants.js";
import { decodeCursor } from "../domain/cursor.js";
import { ifNoneMatchMatches, makeEtag } from "../domain/etag.js";
import { parseEmobilityIdentifierInput } from "../domain/identifier.js";
import { RegistryRepository } from "../infrastructure/d1/repository.js";
import { openApiDocument } from "../openapi/document.js";
import { docsHtml } from "./docs.js";
import { ApiError, errorResponse } from "./errors.js";
import {
  conflictQuerySchema,
  discrepancyQuerySchema,
  nonIdrrObservationQuerySchema,
  parseCountryCode,
  observationQuerySchema,
  parseCountryParty,
  parseQuery,
  partyConflictQuerySchema,
  partyDiscrepancyQuerySchema,
  partyListQuerySchema,
} from "./validation.js";

export interface Env {
  REGISTRY_DB: D1Database;
}

export function createApp() {
  const app = new Hono<{ Bindings: Env; Variables: { requestId: string } }>();

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "HEAD", "OPTIONS"],
      allowHeaders: ["Accept", "If-None-Match"],
      exposeHeaders: ["ETag", "X-Dataset-Release", "X-Registry-Schema-Version", "X-Request-Id"],
      credentials: false,
    }),
  );

  app.use("*", async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);
    c.header("X-Registry-Schema-Version", SCHEMA_VERSION);
    await next();
  });

  app.get("/openapi.json", (c) => c.json(openApiDocument(new URL(c.req.url).origin)));
  app.get("/docs", (c) => c.html(docsHtml()));

  app.get(API_PREFIX, async (c) =>
    withDataset(c, CACHE_CONTROL.dataset, async ({ release }) => ({
      name: "Open IDRO Directory API",
      version: API_VERSION,
      disclaimer: DISCLAIMER,
      dataset: datasetPayload(release),
      links: {
        openapi: "/openapi.json",
        docs: "/docs",
        health: `${API_PREFIX}/health`,
        dataset: `${API_PREFIX}/dataset`,
        sources: `${API_PREFIX}/sources`,
        parties: `${API_PREFIX}/parties`,
        stats: `${API_PREFIX}/stats`,
        countries: `${API_PREFIX}/countries/{countryCode}`,
        github: REPOSITORY_URL,
      },
    })),
  );

  app.get(`${API_PREFIX}/health`, async (c) => {
    const repo = new RegistryRepository(c.env.REGISTRY_DB);
    const release = await repo.activeRelease();
    c.header("Cache-Control", CACHE_CONTROL.health);
    if (!release) throw new ApiError(503, "NO_ACTIVE_DATASET", "No active dataset is available.");
    c.header("X-Dataset-Release", release.id);
    return c.json({ data: { status: "ok" }, meta: meta(release) });
  });

  app.get(`${API_PREFIX}/dataset`, async (c) =>
    withDataset(c, CACHE_CONTROL.dataset, async ({ release }) => datasetPayload(release)),
  );

  app.get(`${API_PREFIX}/parties`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const query = parseQuery(partyListQuerySchema, c.req.query());
      const result = await repo.listParties(release.id, {
        ...query,
        cursor: decodeCursor(query.cursor),
      });
      return listPayload(result.items, result.nextCursor, (party) => partyPayload(party));
    }),
  );

  app.get(`${API_PREFIX}/parties/:countryCode/:partyId`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const id = parseCountryParty(c.req.param("countryCode"), c.req.param("partyId"));
      const party = await repo.getParty(release.id, id.countryCode, id.partyId);
      if (!party) throw new ApiError(404, "PARTY_NOT_FOUND", "Party not found.");
      const roles = await repo.getPartyRoles(release.id, party.key);
      const observations = await repo.listPartyObservations(release.id, party.key, { limit: 200 });
      const conflicts = await repo.listPartyConflicts(release.id, party.key, { limit: 200 });
      return {
        ...partyPayload(party, roles),
        alternativeNames: unique(
          observations.items.map((row) => row.organization_name).filter(isString),
        ),
        sourceSummary: unique(observations.items.map((row) => row.source_id)).map((sourceId) => ({
          id: sourceId,
          url: `${API_PREFIX}/sources/${sourceId}`,
        })),
        conflictSummary: {
          count: conflicts.items.length,
          severities: unique(conflicts.items.map((row) => row.severity)),
        },
        freshnessSummary: {
          latestRetrievedAt:
            observations.items
              .map((row) => row.retrieved_at)
              .sort()
              .at(-1) ?? null,
        },
        links: {
          observations: `${API_PREFIX}/parties/${party.country_code}/${party.party_id}/observations`,
          conflicts: `${API_PREFIX}/parties/${party.country_code}/${party.party_id}/conflicts`,
        },
      };
    }),
  );

  app.get(`${API_PREFIX}/parties/:countryCode/:partyId/observations`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const id = parseCountryParty(c.req.param("countryCode"), c.req.param("partyId"));
      const party = await repo.getParty(release.id, id.countryCode, id.partyId);
      if (!party) throw new ApiError(404, "PARTY_NOT_FOUND", "Party not found.");
      const query = parseQuery(observationQuerySchema, c.req.query());
      const result = await repo.listPartyObservations(release.id, party.key, {
        ...query,
        cursor: decodeCursor(query.cursor),
      });
      return listPayload(result.items, result.nextCursor, observationPayload);
    }),
  );

  app.get(`${API_PREFIX}/parties/:countryCode/:partyId/conflicts`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const id = parseCountryParty(c.req.param("countryCode"), c.req.param("partyId"));
      const party = await repo.getParty(release.id, id.countryCode, id.partyId);
      if (!party) throw new ApiError(404, "PARTY_NOT_FOUND", "Party not found.");
      const query = parseQuery(partyConflictQuerySchema, c.req.query());
      const result = await repo.listPartyConflicts(release.id, party.key, {
        ...query,
        cursor: decodeCursor(query.cursor),
      });
      return listPayload(result.items, result.nextCursor, conflictPayload);
    }),
  );

  // No PARTY_NOT_FOUND here: a NEW_IDENTIFIER observation names an identifier
  // the registry does not hold, so a well-formed unknown party answers its own
  // observations, or an empty list.
  app.get(`${API_PREFIX}/parties/:countryCode/:partyId/non-idrr-observations`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const id = parseCountryParty(c.req.param("countryCode"), c.req.param("partyId"));
      const query = parseQuery(nonIdrrObservationQuerySchema, c.req.query());
      const result = await repo.listNonIdrrObservations(
        release.id,
        `${id.countryCode}:${id.partyId}`,
        { ...query, cursor: decodeCursor(query.cursor) },
      );
      return listPayload(result.items, result.nextCursor, nonIdrrObservationPayload);
    }),
  );

  // No PARTY_NOT_FOUND here either: a finding may name an identifier the
  // registry no longer holds, and every finding with an identifier must be
  // reachable by it. A well-formed party without findings answers an empty list.
  app.get(`${API_PREFIX}/parties/:countryCode/:partyId/discrepancies`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const id = parseCountryParty(c.req.param("countryCode"), c.req.param("partyId"));
      const query = parseQuery(partyDiscrepancyQuerySchema, c.req.query());
      const result = await repo.listPartyDiscrepancies(
        release.id,
        `${id.countryCode}:${id.partyId}`,
        { ...query, cursor: decodeCursor(query.cursor) },
      );
      return listPayload(result.items, result.nextCursor, discrepancyPayload);
    }),
  );

  app.get(`${API_PREFIX}/sources`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => ({
      items: (await repo.listSources(release.id)).map(sourcePayload),
    })),
  );

  app.get(`${API_PREFIX}/sources/:sourceId`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const source = await repo.getSource(release.id, c.req.param("sourceId"));
      if (!source) throw new ApiError(404, "SOURCE_NOT_FOUND", "Source not found.");
      return sourcePayload(source);
    }),
  );

  app.get(`${API_PREFIX}/sources/:sourceId/health`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const source = await repo.getSource(release.id, c.req.param("sourceId"));
      if (!source) throw new ApiError(404, "SOURCE_NOT_FOUND", "Source not found.");
      return sourcePayload(source).health;
    }),
  );

  app.get(`${API_PREFIX}/sources/:sourceId/parties`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const source = await repo.getSource(release.id, c.req.param("sourceId"));
      if (!source) throw new ApiError(404, "SOURCE_NOT_FOUND", "Source not found.");
      const query = parseQuery(partyListQuerySchema, { ...c.req.query(), source: source.id });
      const result = await repo.listParties(release.id, {
        ...query,
        source: source.id,
        cursor: decodeCursor(query.cursor),
      });
      return listPayload(result.items, result.nextCursor, (party) => partyPayload(party));
    }),
  );

  app.get(`${API_PREFIX}/conflicts`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const query = parseQuery(conflictQuerySchema, c.req.query());
      const result = await repo.listConflicts(release.id, {
        ...query,
        cursor: decodeCursor(query.cursor),
      });
      return listPayload(result.items, result.nextCursor, conflictPayload);
    }),
  );

  app.get(`${API_PREFIX}/discrepancies`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const query = parseQuery(discrepancyQuerySchema, c.req.query());
      const result = await repo.listDiscrepancies(release.id, {
        ...query,
        cursor: decodeCursor(query.cursor),
      });
      return listPayload(result.items, result.nextCursor, discrepancyPayload);
    }),
  );

  app.get(`${API_PREFIX}/stats`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      // The import stores the statistics on the release row (#174): the
      // aggregations read the whole release, about 60k D1 rows a call, and
      // only serve a release imported before migration 0008.
      const stats = release.stats_json
        ? (JSON.parse(release.stats_json) as ReleaseStats)
        : aggregatedReleaseStats(await repo.stats(release.id));
      return statsPayload(stats, release);
    }),
  );

  app.get(`${API_PREFIX}/countries/:countryCode`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const countryCode = parseCountryCode(c.req.param("countryCode"));
      return loadCountrySummary(repo, release, countryCode);
    }),
  );

  app.get(`${API_PREFIX}/resolve/:emobilityId`, async (c) =>
    withDataset(c, CACHE_CONTROL.default, async ({ repo, release }) => {
      const parsed = parseEmobilityIdentifierInput(c.req.param("emobilityId"));
      if (!parsed) {
        throw new ApiError(
          422,
          "UNSUPPORTED_IDENTIFIER",
          "Only five-character party identifiers are supported.",
        );
      }
      const party = await repo.getParty(release.id, parsed.countryCode, parsed.partyId);
      return {
        input: parsed.emobilityId,
        warnings: [],
        ambiguous: false,
        party: party ? partyPayload(party, await repo.getPartyRoles(release.id, party.key)) : null,
      };
    }),
  );

  app.notFound((c) =>
    respondWithError(c, routeNotFound(), c.get("requestId") ?? crypto.randomUUID()),
  );

  app.onError((error, c) => {
    const requestId = c.get("requestId") ?? crypto.randomUUID();
    if (error instanceof ApiError) return respondWithError(c, error, requestId);
    console.error(
      JSON.stringify({
        requestId,
        route: c.req.path,
        status: 500,
        errorCode: "INTERNAL_ERROR",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return respondWithError(
      c,
      new ApiError(500, "INTERNAL_ERROR", "Unexpected server failure."),
      requestId,
    );
  });

  return app;
}

type ApiContext = Context<{ Bindings: Env; Variables: { requestId: string } }>;
type ActiveRelease = NonNullable<Awaited<ReturnType<RegistryRepository["activeRelease"]>>>;

function routeNotFound() {
  return new ApiError(404, "ROUTE_NOT_FOUND", "Route not found.");
}

function respondWithError(c: ApiContext, error: ApiError, requestId: string) {
  // A heuristically cached 404 would outlive a release that adds the resource.
  c.header("Cache-Control", CACHE_CONTROL.error);
  // An error raised after the success headers were set must not keep their ETag.
  c.header("ETag", undefined);
  return errorResponse(c, error, requestId);
}

async function activeRelease(repo: RegistryRepository) {
  const release = await repo.activeRelease();
  if (!release) throw new ApiError(503, "NO_ACTIVE_DATASET", "No active dataset is available.");
  return release;
}

async function loadCountrySummary(
  repo: RegistryRepository,
  release: ActiveRelease,
  countryCode: string,
) {
  const [sources, stats] = await Promise.all([
    repo.listSources(release.id),
    countryStats(repo, release, countryCode),
  ]);
  const summary = countrySummaryPayload(countryCode, sources, stats, release);
  if (!summary) {
    throw new ApiError(
      404,
      "COUNTRY_NOT_FOUND",
      "No source covers this country and no identifier carries it.",
    );
  }
  return summary;
}

const NO_COUNTRY_STATS: CountryStats = { statuses: [], roles: [], observations: [], conflicts: 0 };

/**
 * The import stores each country's statistics (#175) and marks the release
 * once it wrote all of them, so a country without a row has none. The marker
 * decides, never a missing row: a release imported before migration 0011 has
 * no row at all, and falls back to the aggregations (four queries).
 */
async function countryStats(
  repo: RegistryRepository,
  release: ActiveRelease,
  countryCode: string,
): Promise<CountryStats> {
  if (release.has_country_stats !== 1) return repo.countryStats(release.id, countryCode);
  const row = await repo.storedCountryStats(release.id, countryCode);
  return row ? (JSON.parse(row.stats_json) as CountryStats) : NO_COUNTRY_STATS;
}

async function withDataset<T>(
  c: ApiContext,
  cacheControl: string,
  handler: (context: { repo: RegistryRepository; release: ActiveRelease }) => Promise<T>,
) {
  const repo = new RegistryRepository(c.env.REGISTRY_DB);
  const release = await activeRelease(repo);
  // Run before any cache header is set, so an error is neither cached nor revalidated.
  const data = await handler({ repo, release });
  c.header("X-Dataset-Release", release.id);
  c.header("Cache-Control", cacheControl);
  const etag = await makeEtag(datasetValidator(release), c.req.url);
  c.header("ETag", etag);
  if (ifNoneMatchMatches(c.req.header("If-None-Match"), etag)) return c.body(null, 304);
  return c.json({ data, meta: meta(release) });
}

/**
 * The checksum covers the normalized records only. Source health and release metadata can
 * change between releases with the same records, so the release id is part of the validator.
 */
function datasetValidator(release: ActiveRelease) {
  return `${release.id}:${release.dataset_checksum}`;
}

function meta(release: ActiveRelease) {
  return {
    datasetReleaseId: release.id,
    generatedAt: release.generated_at,
    schemaVersion: release.schema_version,
  };
}

function unique(values: string[]) {
  return [...new Set(values)].sort();
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
