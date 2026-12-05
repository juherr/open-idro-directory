import type { ApiClient, ApiResult, QueryValue, RequestOptions } from "./transport.js";
import type {
  ApiIndex,
  CountrySummary,
  Discrepancy,
  Observation,
  Page,
  Party,
  PartyDetail,
  Resolution,
  SourceList,
  Stats,
} from "./types.js";

export interface EndpointDefinition {
  readonly method: "GET";
  /** The OpenAPI path template: `{name}` marks a path parameter. */
  readonly path: string;
  /** The only query parameters the client may send. */
  readonly query: readonly string[];
}

/**
 * Every endpoint the website reads, declared once. The methods of `createDirectoryApi` are
 * built from it, and the contract tests check it against the OpenAPI document and the app.
 */
export const ENDPOINTS = {
  index: { method: "GET", path: "/api/v1", query: [] },
  stats: { method: "GET", path: "/api/v1/stats", query: [] },
  sources: { method: "GET", path: "/api/v1/sources", query: [] },
  country: { method: "GET", path: "/api/v1/countries/{countryCode}", query: [] },
  parties: {
    method: "GET",
    path: "/api/v1/parties",
    query: ["country", "role", "status", "q", "emobilityId", "limit", "cursor"],
  },
  party: { method: "GET", path: "/api/v1/parties/{countryCode}/{partyId}", query: [] },
  partyObservations: {
    method: "GET",
    path: "/api/v1/parties/{countryCode}/{partyId}/observations",
    query: [],
  },
  resolve: { method: "GET", path: "/api/v1/resolve/{emobilityId}", query: [] },
  discrepancies: {
    method: "GET",
    path: "/api/v1/discrepancies",
    query: [
      "country",
      "issuingRegistry",
      "observedRegistry",
      "category",
      "severity",
      "limit",
      "cursor",
    ],
  },
  partyDiscrepancies: {
    method: "GET",
    path: "/api/v1/parties/{countryCode}/{partyId}/discrepancies",
    query: ["category", "severity", "limit", "cursor"],
  },
} as const satisfies Record<string, EndpointDefinition>;

/** The roles `partyListQuerySchema` accepts (`apps/api/src/http/validation.ts`). */
export type PartyRoleFilter = "CPO" | "CSO" | "EMSP" | "NSP" | "HUB" | "OTHER";
/** The statuses `partyListQuerySchema` accepts. */
export type PartyStatusFilter = "ACTIVE" | "INACTIVE" | "RESERVED" | "REVOKED" | "UNKNOWN";

/** The filters the site sends to `GET /api/v1/parties`; it sends `q` or `emobilityId`. */
export interface PartyListQuery {
  /** ISO 3166-1 alpha-2. */
  country?: string | undefined;
  role?: PartyRoleFilter | undefined;
  status?: PartyStatusFilter | undefined;
  /** Name search, 2 to 80 characters. */
  q?: string | undefined;
  emobilityId?: string | undefined;
  /** 1 to 200; the API defaults to 50. */
  limit?: number | undefined;
  /** `pagination.nextCursor` of the previous page. */
  cursor?: string | undefined;
}

/** The categories `discrepancyQuerySchema` accepts (`DISCREPANCY_CATEGORIES` in the API). */
export type DiscrepancyCategoryFilter =
  | "NOT_FOUND_IN_ISSUING_REGISTER"
  | "CONFLICTING_ROLE"
  | "REMOVED_FROM_ISSUING_REGISTER"
  | "ADDED_TO_ISSUING_REGISTER"
  | "CONFLICTING_NAME"
  | "CONFLICTING_STATUS"
  | "ISSUING_REGISTER_UNVERIFIABLE"
  | "OUTSIDE_ISSUING_REGISTER_SCOPE"
  | "DUPLICATE_IDENTIFIER"
  | "MALFORMED_IDENTIFIER"
  | "SOURCE_STALE"
  | "SOURCE_UNAVAILABLE";
/** The severities `discrepancyQuerySchema` accepts, upper-case only. */
export type DiscrepancySeverityFilter = "HIGH" | "MEDIUM" | "LOW" | "INFO";

/** The filters of `GET /api/v1/parties/{cc}/{pid}/discrepancies`. */
export interface PartyDiscrepancyQuery {
  category?: DiscrepancyCategoryFilter | undefined;
  severity?: DiscrepancySeverityFilter | undefined;
  /** 1 to 200; the API defaults to 50. */
  limit?: number | undefined;
  /** `pagination.nextCursor` of the previous page. */
  cursor?: string | undefined;
}

/** The filters of `GET /api/v1/discrepancies`. */
export interface DiscrepancyQuery extends PartyDiscrepancyQuery {
  /** ISO 3166-1 alpha-2. */
  country?: string | undefined;
  /** Source id of the issuing register. */
  issuingRegistry?: string | undefined;
  /** Source id of the observed register. */
  observedRegistry?: string | undefined;
}

export type EndpointOptions = Pick<RequestOptions, "ifNoneMatch" | "signal">;

/** Each method throws a `TypeError` on a path value that is empty, `.` or `..` (`endpointPath`). */
export interface DirectoryApi {
  index(options?: EndpointOptions): Promise<ApiResult<ApiIndex>>;
  stats(options?: EndpointOptions): Promise<ApiResult<Stats>>;
  sources(options?: EndpointOptions): Promise<ApiResult<SourceList>>;
  country(countryCode: string, options?: EndpointOptions): Promise<ApiResult<CountrySummary>>;
  parties(query?: PartyListQuery, options?: EndpointOptions): Promise<ApiResult<Page<Party>>>;
  party(
    countryCode: string,
    partyId: string,
    options?: EndpointOptions,
  ): Promise<ApiResult<PartyDetail>>;
  partyObservations(
    countryCode: string,
    partyId: string,
    options?: EndpointOptions,
  ): Promise<ApiResult<Page<Observation>>>;
  resolve(emobilityId: string, options?: EndpointOptions): Promise<ApiResult<Resolution>>;
  discrepancies(
    query?: DiscrepancyQuery,
    options?: EndpointOptions,
  ): Promise<ApiResult<Page<Discrepancy>>>;
  /** A well-formed party the registry does not hold answers its findings or an empty page. */
  partyDiscrepancies(
    countryCode: string,
    partyId: string,
    query?: PartyDiscrepancyQuery,
    options?: EndpointOptions,
  ): Promise<ApiResult<Page<Discrepancy>>>;
}

/**
 * Fills each `{name}` of the template with its encoded value.
 *
 * Throws a `TypeError` naming the parameter when a value is missing, empty, `.` or `..`:
 * encoding keeps dot segments, and the URL parser would fold them into another path.
 */
export function endpointPath(endpoint: EndpointDefinition, params: Record<string, string> = {}) {
  return endpoint.path.replaceAll(/\{([^}]+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined) {
      throw new TypeError(`Missing path parameter "${name}" for ${endpoint.path}.`);
    }
    if (value === "" || value === "." || value === "..") {
      throw new TypeError(
        `Path parameter "${name}" for ${endpoint.path} must not be ${JSON.stringify(value)}.`,
      );
    }
    return encodeURIComponent(value);
  });
}

export function createDirectoryApi(client: ApiClient): DirectoryApi {
  const get = <T>(
    endpoint: EndpointDefinition,
    params: Record<string, string>,
    options: EndpointOptions = {},
    query: Record<string, QueryValue> = {},
  ) =>
    client.request<T>(endpointPath(endpoint, params), {
      ...options,
      query: declaredQuery(endpoint, query),
    });

  return {
    index: (options) => get(ENDPOINTS.index, {}, options),
    stats: (options) => get(ENDPOINTS.stats, {}, options),
    sources: (options) => get(ENDPOINTS.sources, {}, options),
    country: (countryCode, options) => get(ENDPOINTS.country, { countryCode }, options),
    parties: (query = {}, options) => get(ENDPOINTS.parties, {}, options, { ...query }),
    party: (countryCode, partyId, options) =>
      get(ENDPOINTS.party, { countryCode, partyId }, options),
    partyObservations: (countryCode, partyId, options) =>
      get(ENDPOINTS.partyObservations, { countryCode, partyId }, options),
    resolve: (emobilityId, options) => get(ENDPOINTS.resolve, { emobilityId }, options),
    discrepancies: (query = {}, options) => get(ENDPOINTS.discrepancies, {}, options, { ...query }),
    partyDiscrepancies: (countryCode, partyId, query = {}, options) =>
      get(ENDPOINTS.partyDiscrepancies, { countryCode, partyId }, options, { ...query }),
  };
}

/**
 * Keeps only the parameters the endpoint declares, so the table is the whole contract;
 * `queryString` drops the `undefined` ones.
 */
function declaredQuery(endpoint: EndpointDefinition, query: Record<string, QueryValue>) {
  return Object.fromEntries(endpoint.query.map((name) => [name, query[name]]));
}
