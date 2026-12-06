import {
  API_PREFIX,
  DISCLAIMER,
  DISCREPANCY_CATEGORIES,
  DISCREPANCY_SEVERITIES,
  OBSERVATION_TYPES,
  SCHEMA_VERSION,
} from "../domain/constants.js";

/** `dataSchema` names a component; a `[]` suffix makes it a page of that component. */
function successResponse(dataSchema?: string) {
  if (!dataSchema) return { description: "Success" };
  const item = { $ref: `#/components/schemas/${dataSchema.replace(/\[\]$/, "")}` };
  const data = dataSchema.endsWith("[]")
    ? {
        type: "object",
        required: ["items", "pagination"],
        properties: {
          items: { type: "array", items: item },
          pagination: {
            type: "object",
            required: ["nextCursor"],
            properties: { nextCursor: { type: ["string", "null"] } },
          },
        },
      }
    : item;
  return {
    description: "Success",
    content: {
      "application/json": {
        schema: {
          allOf: [
            { $ref: "#/components/schemas/SuccessResponse" },
            { type: "object", properties: { data } },
          ],
        },
      },
    },
  };
}

const AUTHORITY_LEVELS = [
  "AUTHORITATIVE",
  "SUPRANATIONAL_DIRECTORY",
  "SECONDARY",
  "SELF_ASSERTED",
  "UNVERIFIED",
];

const NULL_UNTIL_0006 = "Null until the first import after migration 0006.";
const NULL_UNTIL_REFRESH =
  "Also null for a confirmation published before the dataset carried it, until the next dataset update.";

const nullableString = { type: ["string", "null"] };
const dateTime = { type: "string", format: "date-time" };
const countMap = { type: "object", additionalProperties: { type: "integer" } };

function errorResponse(description: string) {
  return {
    description,
    content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
  };
}

/** Error responses documented with their codes, by path. */
const ERROR_RESPONSES: Record<string, Record<string, ReturnType<typeof errorResponse>>> = {
  [`${API_PREFIX}/countries/{countryCode}`]: {
    "404": errorResponse(
      "`COUNTRY_NOT_FOUND`: no source covers the country and no identifier carries it.",
    ),
    "422": errorResponse("`INVALID_COUNTRY_CODE`: the code is not an ISO 3166-1 alpha-2 code."),
  },
};

const NON_IDRR_OBSERVATIONS =
  "Complementary observations of non-IDRR observation sources (such as a national charge point data platform), never merged into registry records: they do not change a party's status, roles or conflicts. `carriedOver` marks a source that was unreadable on the last run, whose rows were kept from an earlier one. The absence of an observation never implies a deregistration.";

/**
 * One optional query parameter. `schema` restates what the route's zod schema
 * (`apps/api/src/http/validation.ts`) accepts as input; `tests/openapi.test.ts`
 * compares the two.
 */
type QueryField = { schema: Record<string, unknown>; description: string };

function field(schema: Record<string, unknown>, description: string): QueryField {
  return { schema, description };
}

/** Declares the query parameters of a route, in the order given. */
function queryParameters(fields: Record<string, QueryField>) {
  return Object.entries(fields).map(([name, { schema, description }]) => ({
    name,
    in: "query",
    required: false,
    schema,
    description,
  }));
}

const PARTY_ROLES = ["CPO", "CSO", "EMSP", "NSP", "HUB", "OTHER"];
const PARTY_STATUSES = ["ACTIVE", "INACTIVE", "RESERVED", "REVOKED", "UNKNOWN"];
const shortText = { type: "string", minLength: 1, maxLength: 80 };

const PAGINATION = {
  limit: field({ type: "integer", minimum: 1, maximum: 200, default: 50 }, "Page size."),
  cursor: field(
    { type: "string", maxLength: 500 },
    "Cursor of the next page, from `pagination.nextCursor`.",
  ),
};

const FILTERS = {
  country: field(
    { type: "string", minLength: 2, maxLength: 2 },
    "ISO 3166-1 alpha-2 country code of the identifier, case-insensitive.",
  ),
  role: field({ type: "string", enum: PARTY_ROLES }, "Party role."),
  status: field({ type: "string", enum: PARTY_STATUSES }, "Consolidated status."),
};

const PARTY_LIST_QUERY = {
  country: FILTERS.country,
  partyId: field(
    { type: "string", minLength: 1, maxLength: 10 },
    "Party id within its country, case-insensitive.",
  ),
  emobilityId: field(
    { type: "string", minLength: 3, maxLength: 20 },
    "Full e-mobility party identifier, such as `FRABC` or `FR*ABC`; an unsupported format answers 400.",
  ),
  role: FILTERS.role,
  status: FILTERS.status,
  authority: field(
    { type: "string", enum: AUTHORITY_LEVELS },
    "Highest authority level among the party's observations.",
  ),
  source: field(shortText, "Id of a source that observes the party."),
  hasConflict: field(
    { type: "string", enum: ["true", "false"] },
    "Whether the party has a conflict.",
  ),
  q: field(
    { type: "string", minLength: 2, maxLength: 80 },
    "Search: a name or legal name containing the text (case- and accent-insensitive), or an identifier or party id starting with it. Surrounding spaces are trimmed before the length limits apply, so the text needs at least 2 characters after trimming.",
  ),
  sort: field(
    { type: "string", enum: ["countryCode", "partyId"], default: "countryCode" },
    "Accepted for compatibility: parties are always ordered by country code, then party id.",
  ),
  ...PAGINATION,
};

/** The path names the source, which replaces any `source` query value. */
const SOURCE_PARTY_QUERY = Object.fromEntries(
  Object.entries(PARTY_LIST_QUERY).filter(([name]) => name !== "source"),
);

const OBSERVATION_QUERY = {
  role: FILTERS.role,
  status: field({ type: "string", enum: PARTY_STATUSES }, "Status of the observation."),
  source: field(shortText, "Id of the observing source."),
  authority: field(
    { type: "string", enum: AUTHORITY_LEVELS },
    "Authority level of the observation.",
  ),
  observationType: field(shortText, "Observation type of the source."),
  ...PAGINATION,
};

const CONFLICT_FILTERS = {
  role: FILTERS.role,
  type: field(shortText, "Conflict type."),
  severity: field({ type: "string", enum: ["LOW", "MEDIUM", "HIGH"] }, "Conflict severity."),
};

/** The path names the party: no country or source filter. */
const PARTY_CONFLICT_QUERY = { ...CONFLICT_FILTERS, ...PAGINATION };

const CONFLICT_QUERY = {
  country: field(FILTERS.country.schema, "ISO 3166-1 alpha-2 country code of the party."),
  ...CONFLICT_FILTERS,
  source: field(shortText, "Id of a source involved in the conflict."),
  ...PAGINATION,
};

const NON_IDRR_OBSERVATION_QUERY = {
  source: field(shortText, "Observation source id."),
  scheme: field(shortText, "Identifier scheme."),
  observationType: field(
    { type: "string", enum: [...OBSERVATION_TYPES] },
    "Observation type of the source.",
  ),
  ...PAGINATION,
};

const DISCREPANCY_FILTERS = {
  category: field(
    { type: "string", enum: [...DISCREPANCY_CATEGORIES] },
    "Finding category, as the discrepancy report writes it.",
  ),
  severity: field({ type: "string", enum: [...DISCREPANCY_SEVERITIES] }, "Finding severity."),
};

const DISCREPANCY_QUERY = {
  country: field(
    FILTERS.country.schema,
    "ISO 3166-1 alpha-2 country code of the finding, case-insensitive.",
  ),
  issuingRegistry: field(shortText, "Id of the issuing register the finding compares against."),
  observedRegistry: field(shortText, "Id of the register whose observation the finding is about."),
  ...DISCREPANCY_FILTERS,
  ...PAGINATION,
};

/** The path names the party: no country or registry filter. */
const PARTY_DISCREPANCY_QUERY = { ...DISCREPANCY_FILTERS, ...PAGINATION };

const DISCREPANCIES =
  "Findings of the discrepancy report: what each issuing register publishes compared with what other registers observe, in report order. A finding is not a claim about an identifier's legal standing. Categories, confidence and evidence are the report's, source timestamps included. A stale or unavailable source is reported under `SOURCE_STALE` or `SOURCE_UNAVAILABLE`, never as a removal.";

/** Operation description and query parameters documented beyond the summary. */
type OperationDetails = {
  description?: string;
  query?: Record<string, QueryField>;
};

type Operation = [path: string, summary: string, dataSchema?: string, details?: OperationDetails];

/** Declares each `{name}` template variable of a path as a required path parameter. */
function pathParameters(path: string) {
  return [...path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
}

export function openApiDocument(origin = "http://localhost:8787") {
  return {
    openapi: "3.1.0",
    info: {
      title: "Open IDRO Directory API",
      version: SCHEMA_VERSION,
      description: DISCLAIMER,
      license: { name: "Apache-2.0" },
    },
    servers: [{ url: origin }],
    paths: Object.fromEntries(
      (
        [
          [API_PREFIX, "API root and dataset links", "ApiIndex"],
          [`${API_PREFIX}/health`, "Service health", "Health"],
          [`${API_PREFIX}/dataset`, "Active dataset metadata", "DatasetInfo"],
          [
            `${API_PREFIX}/parties`,
            "List parties with filters and cursor pagination",
            "Party[]",
            { query: PARTY_LIST_QUERY },
          ],
          [`${API_PREFIX}/parties/{countryCode}/{partyId}`, "Get a consolidated party", "Party"],
          [
            `${API_PREFIX}/parties/{countryCode}/{partyId}/observations`,
            "List party observations",
            "Observation[]",
            { query: OBSERVATION_QUERY },
          ],
          [
            `${API_PREFIX}/parties/{countryCode}/{partyId}/conflicts`,
            "List party conflicts",
            "Conflict[]",
            { query: PARTY_CONFLICT_QUERY },
          ],
          [
            `${API_PREFIX}/parties/{countryCode}/{partyId}/non-idrr-observations`,
            "List the non-IDRR observations of a party",
            "NonIdrrObservation[]",
            {
              description: `${NON_IDRR_OBSERVATIONS} A well-formed party the registry does not hold answers its observations, or an empty list, rather than a 404.`,
              query: NON_IDRR_OBSERVATION_QUERY,
            },
          ],
          [
            `${API_PREFIX}/parties/{countryCode}/{partyId}/discrepancies`,
            "List the discrepancy findings of a party",
            "Discrepancy[]",
            {
              description: `${DISCREPANCIES} A well-formed party the registry does not hold answers its findings, or an empty list, rather than a 404. A finding without an identifier is listed by \`/api/v1/discrepancies\` only.`,
              query: PARTY_DISCREPANCY_QUERY,
            },
          ],
          [`${API_PREFIX}/sources`, "List sources", "SourceList"],
          [`${API_PREFIX}/sources/{sourceId}`, "Get a source", "Source"],
          [
            `${API_PREFIX}/sources/{sourceId}/parties`,
            "List parties from a source",
            "Party[]",
            { query: SOURCE_PARTY_QUERY },
          ],
          [`${API_PREFIX}/sources/{sourceId}/health`, "Get source health", "SourceHealth"],
          [`${API_PREFIX}/conflicts`, "List conflicts", "Conflict[]", { query: CONFLICT_QUERY }],
          [
            `${API_PREFIX}/discrepancies`,
            "List discrepancy findings",
            "Discrepancy[]",
            { description: DISCREPANCIES, query: DISCREPANCY_QUERY },
          ],
          [`${API_PREFIX}/stats`, "Dataset statistics", "Stats"],
          [`${API_PREFIX}/countries/{countryCode}`, "Get a country summary", "CountrySummary"],
          [
            `${API_PREFIX}/resolve/{emobilityId}`,
            "Resolve an e-mobility party identifier",
            "Resolution",
          ],
        ] satisfies Operation[]
      ).map(([path, summary, dataSchema, details]: Operation) => [
        path,
        {
          get: {
            summary,
            ...(details?.description && { description: details.description }),
            ...((path.includes("{") || details?.query) && {
              parameters: [...pathParameters(path), ...queryParameters(details?.query ?? {})],
            }),
            responses: {
              "200": successResponse(dataSchema),
              "304": { description: "Not modified" },
              "400": { description: "Malformed request" },
              "404": { description: "Unknown resource" },
              "422": { description: "Unsupported filter or identifier" },
              "503": { description: "Database or active dataset unavailable" },
              ...ERROR_RESPONSES[path],
            },
          },
        },
      ]),
    ),
    components: {
      schemas: {
        SuccessResponse: {
          type: "object",
          required: ["data", "meta"],
          properties: {
            data: {},
            meta: {
              type: "object",
              properties: {
                datasetReleaseId: { type: "string" },
                generatedAt: { type: "string", format: "date-time" },
                schemaVersion: { const: SCHEMA_VERSION },
              },
            },
          },
        },
        ErrorResponse: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message", "requestId"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                details: {},
                requestId: { type: "string" },
              },
            },
          },
        },
        Source: {
          type: "object",
          description:
            "A source descriptor. `authority`, `registry`, and `publication` are the three distinct identities; the sibling flat fields are derived and retained for API schema 1.1.x consumers.",
          required: ["id", "name", "authority", "registry", "publication", "reuse", "health"],
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            authority: { $ref: "#/components/schemas/SourceAuthority" },
            registry: { $ref: "#/components/schemas/SourceRegistry" },
            publication: { $ref: "#/components/schemas/SourcePublication" },
            reuse: { $ref: "#/components/schemas/SourceReuse" },
            official: {
              type: "boolean",
              deprecated: true,
              description:
                'Derived from authority.level === "AUTHORITATIVE". Kept for schema 1.1.x consumers; prefer authority.level.',
            },
            health: { $ref: "#/components/schemas/SourceHealth" },
            disclaimer: { type: "string" },
          },
        },
        SourceList: {
          type: "object",
          description: "Every source of the active dataset, in one unpaginated list.",
          required: ["items"],
          properties: { items: { type: "array", items: { $ref: "#/components/schemas/Source" } } },
        },
        SourceHealth: {
          type: "object",
          description: "The source's state on the run that produced the active dataset.",
          required: [
            "status",
            "freshness",
            "recordCount",
            "lastAttemptedAt",
            "lastSuccessfulAt",
            "lastChangedAt",
            "latestErrorSummary",
            "checksum",
          ],
          properties: {
            status: { type: "string" },
            freshness: { type: "string" },
            recordCount: { type: "integer" },
            lastAttemptedAt: { type: ["string", "null"], format: "date-time" },
            lastSuccessfulAt: { type: ["string", "null"], format: "date-time" },
            lastChangedAt: { type: ["string", "null"], format: "date-time" },
            latestErrorSummary: nullableString,
            checksum: nullableString,
          },
        },
        Health: {
          type: "object",
          description: "Answered while an active dataset is available; 503 otherwise.",
          required: ["status"],
          properties: { status: { const: "ok" } },
        },
        DatasetInfo: {
          type: "object",
          description: "The active dataset release and the published files it was imported from.",
          required: [
            "releaseId",
            "gitCommitSha",
            "gitRef",
            "schemaVersion",
            "checksum",
            "recordCount",
            "sourceCount",
            "generatedAt",
            "importedAt",
            "importerVersion",
            "downloads",
          ],
          properties: {
            releaseId: { type: "string" },
            gitCommitSha: { type: "string" },
            gitRef: { type: "string" },
            schemaVersion: { type: "string" },
            checksum: { type: "string" },
            recordCount: { type: "integer" },
            sourceCount: { type: "integer" },
            generatedAt: dateTime,
            importedAt: dateTime,
            importerVersion: { type: "string" },
            downloads: {
              type: "object",
              description: "Repository paths of the published dataset files.",
              required: [
                "registryJson",
                "registryNdjson",
                "registryCsv",
                "sourcesJson",
                "statsJson",
              ],
              properties: {
                registryJson: { type: "string" },
                registryNdjson: { type: "string" },
                registryCsv: { type: "string" },
                sourcesJson: { type: "string" },
                statsJson: { type: "string" },
              },
            },
          },
        },
        ApiIndex: {
          type: "object",
          required: ["name", "version", "disclaimer", "dataset", "links"],
          properties: {
            name: { type: "string" },
            version: { type: "string" },
            disclaimer: { type: "string" },
            dataset: { $ref: "#/components/schemas/DatasetInfo" },
            links: {
              type: "object",
              description: "Entry points; `countries` is a path template.",
              required: [
                "openapi",
                "docs",
                "health",
                "dataset",
                "sources",
                "parties",
                "stats",
                "countries",
                "github",
              ],
              properties: Object.fromEntries(
                [
                  "openapi",
                  "docs",
                  "health",
                  "dataset",
                  "sources",
                  "parties",
                  "stats",
                  "countries",
                  "github",
                ].map((name) => [name, { type: "string" }]),
              ),
            },
          },
        },
        Stats: {
          type: "object",
          description:
            "Release-wide statistics. Each `countsBy*` member and `conflictCounts` map a key to a count.",
          required: [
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
          ],
          properties: {
            totalParties: { type: "integer" },
            totalPartyRoles: { type: "integer" },
            totalObservations: { type: "integer" },
            totalConflicts: { type: "integer" },
            countsByCountry: {
              ...countMap,
              description:
                "Observations by identifier country; repeats `countsByIdentifierCountry`.",
            },
            countsByIdentifierCountry: {
              ...countMap,
              description: "Observations by identifier country.",
            },
            countsByPartyCountry: { ...countMap, description: "Parties by country." },
            countsByRole: { ...countMap, description: "Party roles by role." },
            countsByStatus: { ...countMap, description: "Parties by consolidated status." },
            countsByAuthorityLevel: {
              ...countMap,
              description: "Parties by highest authority level.",
            },
            countsBySource: {
              ...countMap,
              description: "The record count each source's health reports, not its observations.",
            },
            conflictCounts: { ...countMap, description: "Conflicts by severity." },
            datasetTimestamp: dateTime,
          },
        },
        Resolution: {
          type: "object",
          required: ["input", "warnings", "ambiguous", "party"],
          properties: {
            input: {
              type: "string",
              description: "The identifier as normalized, such as `FRABC` for `FR*ABC`.",
            },
            warnings: { type: "array", items: { type: "string" } },
            ambiguous: { type: "boolean" },
            party: {
              anyOf: [{ $ref: "#/components/schemas/Party" }, { type: "null" }],
              description: "Null when the active dataset holds no such party.",
            },
          },
        },
        Conflict: {
          type: "object",
          description: "A diagnostic raised when the observations of a party disagree.",
          required: [
            "key",
            "partyKey",
            "role",
            "type",
            "severity",
            "summary",
            "details",
            "sourceIds",
            "detectedAt",
          ],
          properties: {
            key: { type: "string" },
            partyKey: { type: "string" },
            role: nullableString,
            type: { type: "string" },
            severity: { type: "string", enum: ["LOW", "MEDIUM", "HIGH"] },
            summary: { type: "string" },
            details: {},
            sourceIds: { type: "array", items: { type: "string" } },
            detectedAt: dateTime,
          },
        },
        Discrepancy: {
          type: "object",
          description:
            "One finding of the discrepancy report. `key` is its ordinal in report order. A stale or unavailable source keeps its own category and is never presented as a removal.",
          required: [
            "key",
            "countryCode",
            "issuingRegistryId",
            "observedRegistryId",
            "category",
            "severity",
            "confidence",
            "identifier",
            "issuingConfirmation",
            "reason",
            "summary",
            "evidence",
          ],
          properties: {
            key: { type: "string" },
            countryCode: nullableString,
            issuingRegistryId: {
              type: ["string", "null"],
              description: "Null when no issuing register covers the finding.",
            },
            observedRegistryId: { type: "string" },
            category: { type: "string", enum: [...DISCREPANCY_CATEGORIES] },
            severity: { type: "string", enum: [...DISCREPANCY_SEVERITIES] },
            confidence: { type: "string", description: "The report's confidence, as written." },
            identifier: {
              anyOf: [{ $ref: "#/components/schemas/DiscrepancyIdentifier" }, { type: "null" }],
              description:
                "Null for a finding without an identifier, such as a source-wide finding.",
            },
            issuingConfirmation: {
              type: ["string", "null"],
              description: "What the issuing register says about the identifier and role.",
            },
            reason: nullableString,
            summary: { type: "string" },
            evidence: {
              type: "array",
              minItems: 1,
              items: { $ref: "#/components/schemas/DiscrepancyEvidence" },
            },
          },
        },
        DiscrepancyIdentifier: {
          type: "object",
          required: ["countryCode", "partyId", "role", "eMobilityId"],
          properties: {
            countryCode: { type: "string" },
            partyId: { type: "string" },
            role: { type: "string" },
            eMobilityId: { type: "string" },
          },
        },
        DiscrepancyEvidence: {
          type: "object",
          description:
            "One evidence entry, as the report writes it. Entries carry more fields depending on the category (role, status, upstreamStatus, healthState, firstSeenAt...), all kept. On a record entry, `status` is the published status and `upstreamStatus` the status its register published, which `CONFLICTING_STATUS` compares.",
          required: ["recordKey", "registryId", "retrievedAt", "lastSeenAt"],
          additionalProperties: true,
          properties: {
            recordKey: nullableString,
            registryId: { type: "string" },
            retrievedAt: { type: ["string", "null"], format: "date-time" },
            lastSeenAt: { type: ["string", "null"], format: "date-time" },
          },
        },
        SourceReuse: {
          type: "object",
          required: [
            "status",
            "legalBasis",
            "licence",
            "attributionNotice",
            "redistributionAllowed",
            "notes",
          ],
          properties: {
            status: {
              type: "string",
              enum: ["licensed", "statutory", "permission-granted", "restricted", "unspecified"],
            },
            legalBasis: {
              anyOf: [{ $ref: "#/components/schemas/SourceReference" }, { type: "null" }],
            },
            licence: {
              anyOf: [{ $ref: "#/components/schemas/SourceReference" }, { type: "null" }],
            },
            attributionNotice: { type: ["string", "null"] },
            redistributionAllowed: { type: ["boolean", "null"] },
            notes: { type: ["string", "null"] },
          },
        },
        SourceReference: {
          type: "object",
          required: ["name", "url"],
          properties: {
            name: { type: "string" },
            url: { type: "string", format: "uri" },
          },
        },
        SourceAuthority: {
          type: "object",
          description:
            "The organisation appointed to assign identifiers. Several sources may reference the same authority.",
          required: ["id", "name", "level", "jurisdictions", "homepageUrl"],
          properties: {
            id: { type: ["string", "null"] },
            name: { type: ["string", "null"] },
            level: { type: "string", enum: AUTHORITY_LEVELS },
            jurisdictions: { type: "array", items: { type: "string" } },
            homepageUrl: { type: ["string", "null"], format: "uri" },
            notes: { type: ["string", "null"] },
          },
        },
        SourceRegistry: {
          type: "object",
          description: "The register operated by the authority, and what its entries mean.",
          required: ["url", "observationType", "jurisdictions", "supportedRoles"],
          properties: {
            url: { type: ["string", "null"], format: "uri" },
            observationType: { type: "string", enum: [...OBSERVATION_TYPES] },
            jurisdictions: { type: "array", items: { type: "string" } },
            supportedRoles: {
              type: ["array", "null"],
              items: { type: "string", enum: ["CPO", "EMSP"] },
              description:
                "Roles the register declares it publishes. Null when not yet imported, not when no role is published.",
            },
          },
        },
        CountrySummary: {
          type: "object",
          description:
            "Everything known about one country. Every authority whose remit includes the country is listed and none is designated: where several registers cover a country, `sources[].countryObservations.byAuthorityLevel` shows which one is authoritative for it.",
          required: [
            "countryCode",
            "authorities",
            "sources",
            "coverage",
            "statistics",
            "freshness",
            "datasetTimestamp",
            "links",
          ],
          properties: {
            countryCode: { type: "string", pattern: "^[A-Z]{2}$" },
            authorities: {
              type: "array",
              items: { $ref: "#/components/schemas/CountryAuthority" },
            },
            sources: {
              type: "array",
              description:
                "Sources whose registry declares the country, and any source with identifiers in it.",
              items: { $ref: "#/components/schemas/CountrySource" },
            },
            coverage: {
              type: "object",
              required: ["status", "declaredRoles", "publishedRoles"],
              properties: {
                status: { type: "string", enum: ["PUBLISHED", "NO_PUBLISHED_IDENTIFIERS"] },
                declaredRoles: {
                  type: ["array", "null"],
                  items: { type: "string" },
                  description:
                    "Union of the roles the declaring registers publish. Null when unknown.",
                },
                publishedRoles: {
                  type: "object",
                  additionalProperties: { type: "integer" },
                  description: "Party-role counts for the country, by role.",
                },
              },
            },
            statistics: {
              type: "object",
              required: ["parties", "partyRoles", "observations", "conflicts", "countsByStatus"],
              properties: {
                parties: { type: "integer" },
                partyRoles: { type: "integer" },
                observations: { type: "integer" },
                conflicts: { type: "integer" },
                countsByStatus: { type: "object", additionalProperties: { type: "integer" } },
              },
            },
            freshness: {
              type: "object",
              required: ["latestSuccessfulRetrievalAt", "staleSourceIds"],
              properties: {
                latestSuccessfulRetrievalAt: { type: ["string", "null"], format: "date-time" },
                staleSourceIds: { type: "array", items: { type: "string" } },
              },
            },
            datasetTimestamp: { type: "string", format: "date-time" },
            links: {
              type: "object",
              required: ["self", "parties", "conflicts"],
              properties: {
                self: { type: "string" },
                parties: { type: "string" },
                conflicts: { type: "string" },
              },
            },
          },
        },
        CountryAuthority: {
          allOf: [
            { $ref: "#/components/schemas/SourceAuthority" },
            {
              type: "object",
              required: ["sourceIds"],
              properties: {
                sourceIds: {
                  type: "array",
                  items: { type: "string" },
                  description:
                    "This authority's sources relevant to the country. Empty when it publishes nothing for it.",
                },
              },
            },
          ],
        },
        CountrySource: {
          allOf: [
            { $ref: "#/components/schemas/Source" },
            {
              type: "object",
              required: ["countryObservations"],
              properties: {
                countryObservations: {
                  type: "object",
                  required: ["total", "byAuthorityLevel"],
                  properties: {
                    total: { type: "integer" },
                    byAuthorityLevel: {
                      type: "object",
                      additionalProperties: { type: "integer" },
                    },
                  },
                },
              },
            },
          ],
        },
        Party: {
          type: "object",
          description:
            "A consolidated party. The issuing country, the observations (`/observations`) and each role's `issuing` confirmation are distinct facts. `status`, `highestAuthorityLevel` and `hasConflict` are derived from the observations for convenience and never replace them. The party detail adds `alternativeNames`, `sourceSummary`, `conflictSummary`, `freshnessSummary` and `links`; party lists return `roles` empty.",
          required: [
            "key",
            "countryCode",
            "issuingCountry",
            "partyId",
            "eMobilityId",
            "preferredName",
            "legalName",
            "website",
            "status",
            "highestAuthorityLevel",
            "roleCount",
            "observationCount",
            "hasConflict",
            "firstSeenAt",
            "lastSeenAt",
            "roles",
          ],
          properties: {
            key: { type: "string" },
            countryCode: { type: "string", pattern: "^[A-Z]{2}$" },
            issuingCountry: {
              type: "string",
              pattern: "^[A-Z]{2}$",
              description:
                "The identifier's prefix country, which issues it. A listing by another country's register never changes it.",
            },
            partyId: { type: "string" },
            eMobilityId: { type: "string" },
            preferredName: {
              ...nullableString,
              description:
                "Name from the preferred observation: an assignment by the issuing register comes before any cross-register listing.",
            },
            legalName: nullableString,
            website: nullableString,
            status: {
              type: "string",
              description: "Derived from the statuses of the observations.",
            },
            highestAuthorityLevel: {
              type: "string",
              enum: AUTHORITY_LEVELS,
              description:
                "Derived: the strongest authority level among the observations. A party only listed outside its country is SECONDARY.",
            },
            roleCount: { type: "integer" },
            observationCount: { type: "integer" },
            hasConflict: {
              type: "boolean",
              description: "Derived from the conflict diagnostics.",
            },
            firstSeenAt: dateTime,
            lastSeenAt: dateTime,
            roles: { type: "array", items: { $ref: "#/components/schemas/PartyRole" } },
          },
        },
        PartyRole: {
          type: "object",
          required: [
            "role",
            "status",
            "highestAuthorityLevel",
            "observationCount",
            "hasConflict",
            "issuing",
          ],
          properties: {
            role: { type: "string", enum: ["CPO", "EMSP"] },
            status: { type: "string", description: "Derived from the role's observations." },
            highestAuthorityLevel: {
              type: "string",
              enum: AUTHORITY_LEVELS,
              description: "Derived: the strongest authority level among the role's observations.",
            },
            observationCount: { type: "integer" },
            hasConflict: { type: "boolean", description: "Derived from the conflict diagnostics." },
            issuing: { $ref: "#/components/schemas/IssuingConfirmation" },
          },
        },
        IssuingConfirmation: {
          type: "object",
          description:
            "What the issuing country's register says about this identifier and role, evaluated independently of any listing by another register. It states whether the identifier was found in the issuing register, not whether it is legally valid.",
          required: ["confirmation", "confirmedBy", "confirmedAt", "confirmingHealth"],
          properties: {
            confirmation: {
              type: ["string", "null"],
              enum: [
                "CONFIRMED",
                "NOT_FOUND",
                "SOURCE_STALE",
                "SOURCE_UNAVAILABLE",
                "UNSUPPORTED_ROLE",
                "NO_ISSUING_SOURCE",
                null,
              ],
              description: `CONFIRMED: an issuing register lists it. NOT_FOUND: not found in the issuing register, every issuing register being current. SOURCE_STALE / SOURCE_UNAVAILABLE: an issuing register is stale, or failed or disabled, so its silence proves nothing. UNSUPPORTED_ROLE: the country's registers do not publish this role. NO_ISSUING_SOURCE: no authoritative register covers the country. ${NULL_UNTIL_0006}`,
            },
            confirmedBy: {
              type: ["array", "null"],
              items: { type: "string" },
              description: `Ids of the issuing registers that list it; empty unless CONFIRMED. ${NULL_UNTIL_0006}`,
            },
            confirmedAt: {
              type: ["string", "null"],
              format: "date-time",
              description: `When a confirming register was last retrieved: the latest retrieval among the records that confirm it. Null unless CONFIRMED. ${NULL_UNTIL_REFRESH}`,
            },
            confirmingHealth: {
              type: ["string", "null"],
              enum: ["CURRENT", "STALE", "UNAVAILABLE", null],
              description: `The best health among the confirming registers. CURRENT: at least one confirming register is current. STALE / UNAVAILABLE: no confirming register is current (the best one is stale, or every one failed or is disabled), so the confirmation is not current: it holds as of \`confirmedAt\`. Aggregated independently of \`confirmedAt\`: with several confirming registers, the two may come from different registers. Null unless CONFIRMED. ${NULL_UNTIL_REFRESH}`,
            },
          },
        },
        Observation: {
          type: "object",
          description:
            "One source's claim about an identifier and role, with its provenance. Several registers may observe the same identifier; a listing by another country's register does not make that country the issuer.",
          required: [
            "key",
            "partyKey",
            "sourceId",
            "scheme",
            "countryCode",
            "partyId",
            "eMobilityId",
            "role",
            "status",
            "organizationName",
            "legalName",
            "website",
            "sourceRecordId",
            "sourceValue",
            "sourceUrl",
            "authorityLevel",
            "observationType",
            "observationKind",
            "observingJurisdiction",
            "upstreamStatus",
            "firstSeenAt",
            "lastSeenAt",
            "retrievedAt",
            "metadata",
            "rawRecordChecksum",
          ],
          properties: {
            key: { type: "string" },
            partyKey: { type: "string" },
            sourceId: { type: "string" },
            scheme: { type: "string" },
            countryCode: { type: "string", pattern: "^[A-Z]{2}$" },
            partyId: { type: "string" },
            eMobilityId: { type: "string" },
            role: { type: "string", enum: ["CPO", "EMSP"] },
            status: { type: "string" },
            organizationName: nullableString,
            legalName: nullableString,
            website: nullableString,
            sourceRecordId: nullableString,
            sourceValue: { type: "string" },
            sourceUrl: { type: "string" },
            authorityLevel: {
              type: "string",
              enum: AUTHORITY_LEVELS,
              description:
                "The source's level for an assignment; SECONDARY for a cross-register listing.",
            },
            observationType: { type: "string", enum: [...OBSERVATION_TYPES] },
            observationKind: {
              type: ["string", "null"],
              enum: ["ASSIGNMENT", "CROSS_REGISTER_LISTING", null],
              description: `ASSIGNMENT: the register covers the identifier's country. CROSS_REGISTER_LISTING: the register lists another country's identifier, which neither makes it the issuer nor says anything about the identifier's standing with its issuer. ${NULL_UNTIL_0006}`,
            },
            observingJurisdiction: {
              ...nullableString,
              description: `Country of the register that published the observation. Also null for a listing by a register covering several countries. ${NULL_UNTIL_0006}`,
            },
            upstreamStatus: {
              type: ["string", "null"],
              enum: [...PARTY_STATUSES, null],
              description:
                "The status the register published, when the status policy rewrote `status` (an ACTIVE listing of a country with official records is published UNKNOWN: the observing register cannot speak for the issuer). Null when `status` is as published. Read `upstreamStatus ?? status` for what the observing register says. An observation rewritten before the field existed (migration 0013) reads null with `status` UNKNOWN until a dataset in which its source was rebuilt is imported: `upstreamStatus ?? status` then returns UNKNOWN, not the register's status.",
            },
            firstSeenAt: dateTime,
            lastSeenAt: dateTime,
            retrievedAt: dateTime,
            metadata: { type: "object" },
            rawRecordChecksum: nullableString,
          },
        },
        NonIdrrObservation: {
          type: "object",
          description: `${NON_IDRR_OBSERVATIONS} The licence and attribution are the observation source's own, carried with each row.`,
          required: [
            "key",
            "scheme",
            "countryCode",
            "partyId",
            "normalizedValue",
            "role",
            "status",
            "organization",
            "source",
            "lastObservedAt",
            "carriedOver",
            "confidence",
            "licence",
          ],
          properties: {
            key: { type: "string" },
            scheme: { type: "string" },
            countryCode: { type: ["string", "null"], pattern: "^[A-Z]{2}$" },
            partyId: { type: "string" },
            normalizedValue: { type: "string" },
            role: { type: "string" },
            status: { type: "string" },
            organization: {
              type: "object",
              required: ["name", "legalName", "website"],
              properties: {
                name: nullableString,
                legalName: nullableString,
                website: nullableString,
              },
            },
            source: {
              type: "object",
              required: [
                "sourceId",
                "name",
                "authorityLevel",
                "observationType",
                "sourceRecordId",
                "sourceValue",
                "sourceUrl",
                "evidenceUrl",
                "firstSeenAt",
                "lastSeenAt",
              ],
              properties: {
                sourceId: { type: "string" },
                name: { type: "string" },
                authorityLevel: { type: "string", enum: AUTHORITY_LEVELS },
                observationType: { type: "string", enum: [...OBSERVATION_TYPES] },
                sourceRecordId: nullableString,
                sourceValue: { type: "string" },
                sourceUrl: { type: "string" },
                evidenceUrl: nullableString,
                firstSeenAt: dateTime,
                lastSeenAt: dateTime,
              },
            },
            lastObservedAt: {
              ...dateTime,
              description: "When the observation source was last read.",
            },
            carriedOver: {
              type: "boolean",
              description:
                "True when the source was unreadable on the last run and this row was kept from an earlier one.",
            },
            confidence: { type: "number" },
            licence: {
              type: "object",
              required: ["name", "url", "attributionNotice"],
              properties: {
                name: nullableString,
                url: nullableString,
                attributionNotice: nullableString,
              },
            },
          },
        },
        SourcePublication: {
          type: "object",
          description:
            "The technical resource this project consumes. A null machineReadableUrl means no stable machine-readable publication was found, not that the registry is absent.",
          required: ["machineReadableUrl", "verifiedAt"],
          properties: {
            machineReadableUrl: { type: ["string", "null"], format: "uri" },
            verifiedAt: { type: ["string", "null"], format: "date" },
          },
        },
      },
    },
    "x-disclaimer": DISCLAIMER,
    "x-pagination": "Cursor pagination only. Default limit is 50 and maximum limit is 200.",
    "x-cache":
      "ETags are derived from the active dataset release, its checksum and the canonical request URL.",
  };
}
