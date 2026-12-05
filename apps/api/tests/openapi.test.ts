import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DISCREPANCY_CATEGORIES, DISCREPANCY_SEVERITIES } from "../src/domain/constants.js";
import { createApp, type Env } from "../src/http/app.js";
import {
  conflictQuerySchema,
  discrepancyQuerySchema,
  nonIdrrObservationQuerySchema,
  observationQuerySchema,
  partyConflictQuerySchema,
  partyDiscrepancyQuerySchema,
  partyListQuerySchema,
} from "../src/http/validation.js";
import { openApiDocument } from "../src/openapi/document.js";
import { fakeD1 } from "./support/api-fixtures.js";

interface Parameter {
  name: string;
  in: string;
  required: boolean;
  schema: Record<string, unknown>;
}

interface Schema {
  required?: string[];
  properties?: Record<string, unknown>;
}

const document = openApiDocument();
const paths = document.paths as Record<string, { get: { parameters?: Parameter[] } }>;
const schemas = document.components.schemas as Record<string, Schema>;

/**
 * The zod schema each route parses its query string with (`apps/api/src/http/app.ts`).
 * `excluded` names keys the schema accepts but the route overrides, so the document omits them.
 */
const QUERY_SCHEMAS: Array<{ path: string; schema: z.ZodObject; excluded?: string[] }> = [
  { path: "/api/v1/parties", schema: partyListQuerySchema },
  {
    path: "/api/v1/parties/{countryCode}/{partyId}/observations",
    schema: observationQuerySchema,
  },
  {
    path: "/api/v1/parties/{countryCode}/{partyId}/conflicts",
    schema: partyConflictQuerySchema,
  },
  {
    path: "/api/v1/parties/{countryCode}/{partyId}/non-idrr-observations",
    schema: nonIdrrObservationQuerySchema,
  },
  // The path names the source: a `source` query value is replaced by it.
  {
    path: "/api/v1/sources/{sourceId}/parties",
    schema: partyListQuerySchema,
    excluded: ["source"],
  },
  { path: "/api/v1/conflicts", schema: conflictQuerySchema },
  { path: "/api/v1/discrepancies", schema: discrepancyQuerySchema },
  {
    path: "/api/v1/parties/{countryCode}/{partyId}/discrepancies",
    schema: partyDiscrepancyQuerySchema,
  },
];

function queryParameters(path: string) {
  return (paths[path]?.get.parameters ?? []).filter((parameter) => parameter.in === "query");
}

/** What a client may send for each key: the input side of the zod schema. */
function inputProperties(schema: z.ZodObject) {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as {
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  return { properties: json.properties, required: json.required ?? [] };
}

describe("OpenAPI query parameters", () => {
  it.each(QUERY_SCHEMAS)("declares every key $path accepts", ({ path, schema, excluded = [] }) => {
    const accepted = Object.keys(schema.shape).filter((key) => !excluded.includes(key));
    expect(
      queryParameters(path)
        .map((parameter) => parameter.name)
        .sort(),
    ).toEqual(accepted.sort());
  });

  it.each(QUERY_SCHEMAS)("declares the constraints zod enforces on $path", ({ path, schema }) => {
    const { properties, required } = inputProperties(schema);
    for (const parameter of queryParameters(path)) {
      expect(parameter.schema, `${path} ${parameter.name}`).toEqual(properties[parameter.name]);
      expect(parameter.required, `${path} ${parameter.name}`).toBe(
        required.includes(parameter.name),
      );
    }
  });

  it("declares no query parameter on a route that parses none", () => {
    const parsed = new Set(QUERY_SCHEMAS.map(({ path }) => path));
    for (const path of Object.keys(paths).filter((path) => !parsed.has(path))) {
      expect(queryParameters(path), path).toEqual([]);
    }
  });
});

interface DataSchema {
  $ref?: string;
  properties?: { items?: { items?: { $ref?: string } } };
}

interface SuccessResponse {
  content?: {
    "application/json"?: { schema?: { allOf?: Array<{ properties?: { data?: DataSchema } }> } };
  };
}

/** The `data` member of the 200 response of a path, as declared. */
function declaredData(path: string) {
  const responses = (
    document.paths as Record<string, { get: { responses: Record<string, SuccessResponse> } }>
  )[path]?.get.responses;
  return responses?.["200"]?.content?.["application/json"]?.schema?.allOf?.[1]?.properties?.data;
}

function componentName(ref: string | undefined) {
  return ref?.replace("#/components/schemas/", "");
}

async function data(path: string) {
  const response = await createApp().request(path, undefined, {
    REGISTRY_DB: fakeD1(),
  } satisfies Env);
  expect(response.status, path).toBe(200);
  return ((await response.json()) as { data: unknown }).data;
}

function keys(value: unknown) {
  return Object.keys(value as Record<string, unknown>).sort();
}

describe("OpenAPI response shapes", () => {
  it.each([
    ["/api/v1", "ApiIndex"],
    ["/api/v1/health", "Health"],
    ["/api/v1/dataset", "DatasetInfo"],
    ["/api/v1/sources", "SourceList"],
    ["/api/v1/sources/{sourceId}/health", "SourceHealth"],
    ["/api/v1/stats", "Stats"],
    ["/api/v1/resolve/{emobilityId}", "Resolution"],
  ])("declares the data of %s as %s", (path, name) => {
    expect(componentName(declaredData(path)?.$ref)).toBe(name);
  });

  it.each(["/api/v1/conflicts", "/api/v1/parties/{countryCode}/{partyId}/conflicts"])(
    "declares %s as a page of Conflict",
    (path) => {
      expect(componentName(declaredData(path)?.properties?.items?.items?.$ref)).toBe("Conflict");
    },
  );

  it.each([
    ["/api/v1", "ApiIndex"],
    ["/api/v1/health", "Health"],
    ["/api/v1/dataset", "DatasetInfo"],
    ["/api/v1/sources/fr-afirev/health", "SourceHealth"],
    ["/api/v1/stats", "Stats"],
    ["/api/v1/resolve/FRABC", "Resolution"],
  ])("requires and describes every field %s answers", async (path, name) => {
    const payload = await data(path);
    expect(schemas[name]?.required?.slice().sort()).toEqual(keys(payload));
    expect(keys(schemas[name]?.properties)).toEqual(keys(payload));
  });

  it("requires and describes every field of a conflict, on both conflict routes", async () => {
    for (const path of ["/api/v1/conflicts", "/api/v1/parties/FR/ABC/conflicts"]) {
      const page = (await data(path)) as { items: unknown[] };
      expect(page.items.length, path).toBeGreaterThan(0);
      expect(schemas.Conflict?.required?.slice().sort(), path).toEqual(keys(page.items[0]));
      expect(keys(schemas.Conflict?.properties), path).toEqual(keys(page.items[0]));
    }
  });

  it.each(["/api/v1/discrepancies", "/api/v1/parties/{countryCode}/{partyId}/discrepancies"])(
    "declares %s as a page of Discrepancy",
    (path) => {
      expect(componentName(declaredData(path)?.properties?.items?.items?.$ref)).toBe("Discrepancy");
    },
  );

  it("requires and describes every field of a discrepancy, on both discrepancy routes", async () => {
    for (const path of ["/api/v1/discrepancies", "/api/v1/parties/FR/ABC/discrepancies"]) {
      const page = (await data(path)) as {
        items: Array<Record<string, unknown> & { evidence: Array<Record<string, unknown>> }>;
      };
      expect(page.items.length, path).toBeGreaterThan(0);
      const finding = page.items[0] ?? { evidence: [] };
      expect(schemas.Discrepancy?.required?.slice().sort(), path).toEqual(keys(finding));
      expect(keys(schemas.Discrepancy?.properties), path).toEqual(keys(finding));
      expect(keys(schemas.DiscrepancyIdentifier?.properties), path).toEqual(
        keys(finding.identifier),
      );
      // Evidence entries keep every field the report writes: only the common ones are required.
      const [evidence] = finding.evidence;
      expect(keys(evidence)).toEqual(
        expect.arrayContaining(schemas.DiscrepancyEvidence?.required ?? []),
      );
      expect(schemas.DiscrepancyEvidence).toMatchObject({ additionalProperties: true });
    }
  });

  it("declares the discrepancy enums the API filters on", () => {
    const properties = schemas.Discrepancy?.properties as Record<string, { enum?: unknown[] }>;
    expect(properties.category?.enum).toEqual([...DISCREPANCY_CATEGORIES]);
    expect(properties.severity?.enum).toEqual([...DISCREPANCY_SEVERITIES]);
  });

  it("requires the items of the source list and only fields a source carries", async () => {
    const list = (await data("/api/v1/sources")) as { items: unknown[] };
    expect(schemas.SourceList?.required).toEqual(keys(list));
    expect(list.items.length).toBeGreaterThan(0);
    const source = keys(list.items[0]);
    expect(source).toEqual(expect.arrayContaining(schemas.Source?.required ?? []));
    expect(source).toEqual(expect.arrayContaining(keys(schemas.Source?.properties)));
    expect(schemas.Source?.properties).toHaveProperty("health", {
      $ref: "#/components/schemas/SourceHealth",
    });
  });

  it("resolves an unknown identifier to a null party", async () => {
    const resolution = (await data("/api/v1/resolve/DEZZZ")) as Record<string, unknown>;
    expect(resolution.party).toBeNull();
    expect(schemas.Resolution?.properties?.party).toMatchObject({
      anyOf: [{ $ref: "#/components/schemas/Party" }, { type: "null" }],
    });
  });
});
