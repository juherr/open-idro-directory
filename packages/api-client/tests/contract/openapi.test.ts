import { describe, expect, it } from "vitest";

import { openApiDocument } from "../../../../apps/api/src/openapi/document.js";
import { ENDPOINTS, type EndpointDefinition } from "../../src/index.js";

interface OpenApiParameter {
  name: string;
  in: string;
}

type OpenApiPaths = Record<string, Record<string, { parameters?: OpenApiParameter[] } | undefined>>;

const paths = openApiDocument().paths as OpenApiPaths;

const endpoints = Object.entries(ENDPOINTS) as Array<[keyof typeof ENDPOINTS, EndpointDefinition]>;

function operation(endpoint: EndpointDefinition) {
  return paths[endpoint.path]?.[endpoint.method.toLowerCase()];
}

function declared(endpoint: EndpointDefinition, location: "path" | "query") {
  return (operation(endpoint)?.parameters ?? [])
    .filter((parameter) => parameter.in === location)
    .map((parameter) => parameter.name);
}

describe("endpoint table against the OpenAPI document", () => {
  it.each(endpoints)("documents %s with its method and path", (_name, endpoint) => {
    expect(operation(endpoint)).toBeDefined();
  });

  it.each(endpoints)("documents the path parameters of %s", (_name, endpoint) => {
    const template = [...endpoint.path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => name);
    expect(declared(endpoint, "path")).toEqual(template);
  });

  it.each(endpoints)("documents every query parameter %s sends", (_name, endpoint) => {
    const undocumented = endpoint.query.filter(
      (parameter) => !declared(endpoint, "query").includes(parameter),
    );
    expect(undocumented).toEqual([]);
  });
});
