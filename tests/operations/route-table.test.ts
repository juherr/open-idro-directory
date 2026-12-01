import { describe, expect, it } from "vitest";
import { PRODUCTION_HOST, PRODUCTION_ROUTES, routeOwner } from "./route-table.js";

describe("routeOwner", () => {
  it("gives /_astro/* to the web Worker", () => {
    expect(routeOwner("/_astro/a.js")).toBe("web");
    expect(routeOwner("/_astro/page.B1x2.css?v=1")).toBe("web");
  });

  it("keeps the API, its docs and its OpenAPI document on the API", () => {
    for (const path of ["/api/v1/health", "/api/v1/parties", "/api/", "/docs", "/openapi.json"]) {
      expect(routeOwner(path)).toBe("api");
    }
  });

  // The legacy scripts left the API Worker with its frontend (#144).
  it("gives every other path to the web Worker, the former legacy scripts included", () => {
    for (const path of [
      "/",
      "/explore/",
      "/countries/fr/",
      "/styles.css",
      "/shared.js",
      "/explorer.js",
      "/explorer-core.js",
      "/explorer-copy.js",
      "/_astro/a.js",
      "/docs/",
      "/docsx",
      "/openapi.json.bak",
      "/api",
    ]) {
      expect(routeOwner(path)).toBe("web");
    }
  });

  // Cloudflare matches a route on the whole URL, query string included: an exact
  // pattern matches only the URL without a query, a `*` matches the query too
  // (developers.cloudflare.com/workers/configuration/routing/routes/).
  it("matches an exact pattern only without a query string", () => {
    expect(routeOwner("/docs")).toBe("api");
    expect(routeOwner("/docs?lang=fr")).toBe("web");
    expect(routeOwner("/openapi.json?x=1")).toBe("web");
  });

  it("matches a prefix pattern with a query string", () => {
    expect(routeOwner("/api/v1/health?x=1")).toBe("api");
    expect(routeOwner("/?q=FR")).toBe("web");
  });
});

describe("PRODUCTION_ROUTES", () => {
  it("names only the production host", () => {
    for (const route of PRODUCTION_ROUTES) {
      expect(route.pattern.startsWith(`${PRODUCTION_HOST}/`)).toBe(true);
    }
  });

  it("gives the API only its endpoints, its docs and its OpenAPI document", () => {
    expect(
      PRODUCTION_ROUTES.filter((route) => route.owner === "api").map((route) => route.pattern),
    ).toEqual([
      `${PRODUCTION_HOST}/api/*`,
      `${PRODUCTION_HOST}/docs`,
      `${PRODUCTION_HOST}/openapi.json`,
    ]);
  });

  it("lists each pattern once", () => {
    const patterns = PRODUCTION_ROUTES.map((route) => route.pattern);
    expect(new Set(patterns).size).toBe(patterns.length);
  });
});
