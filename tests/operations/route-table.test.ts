import { describe, expect, it } from "vitest";
import {
  LEGACY_TRANSITION_SCRIPTS,
  PRODUCTION_HOST,
  PRODUCTION_ROUTES,
  routeOwner,
} from "./route-table.js";

describe("routeOwner", () => {
  it("gives the host to the API before the cutover, except the website's hashed assets", () => {
    for (const path of [
      "/",
      "/explore/",
      "/countries/fr/",
      "/api/v1/health",
      "/docs",
      "/shared.js",
      "/styles.css",
      "/_astro",
      "/_astrox.js",
    ]) {
      expect(routeOwner(path, "legacy")).toBe("api");
    }
  });

  it("gives /_astro/* to the web Worker in both phases", () => {
    for (const phase of ["legacy", "astro"] as const) {
      expect(routeOwner("/_astro/a.js", phase)).toBe("web");
      expect(routeOwner("/_astro/page.B1x2.css?v=1", phase)).toBe("web");
    }
  });

  it("keeps the API, its docs and its OpenAPI document on the API after the cutover", () => {
    for (const path of ["/api/v1/health", "/api/v1/parties", "/api/", "/docs", "/openapi.json"]) {
      expect(routeOwner(path, "astro")).toBe("api");
    }
  });

  it("keeps the legacy scripts on the API after the cutover", () => {
    for (const script of LEGACY_TRANSITION_SCRIPTS) {
      expect(routeOwner(script, "astro")).toBe("api");
    }
  });

  it("gives every other path to the web Worker after the cutover", () => {
    for (const path of [
      "/",
      "/explore/",
      "/countries/fr/",
      "/styles.css",
      "/_astro/a.js",
      "/docs/",
      "/docsx",
      "/openapi.json.bak",
      "/api",
      "/shared.js.map",
    ]) {
      expect(routeOwner(path, "astro")).toBe("web");
    }
  });

  // Cloudflare matches a route on the whole URL, query string included: an exact
  // pattern matches only the URL without a query, a `*` matches the query too
  // (developers.cloudflare.com/workers/configuration/routing/routes/).
  it("matches an exact pattern only without a query string", () => {
    expect(routeOwner("/docs", "astro")).toBe("api");
    expect(routeOwner("/docs?lang=fr", "astro")).toBe("web");
    expect(routeOwner("/shared.js?v=1", "astro")).toBe("web");
    expect(routeOwner("/openapi.json?x=1", "astro")).toBe("web");
  });

  it("matches a prefix pattern with a query string", () => {
    expect(routeOwner("/api/v1/health?x=1", "astro")).toBe("api");
    expect(routeOwner("/?q=FR", "astro")).toBe("web");
  });

  it("leaves URLs with a query string to the API before the cutover", () => {
    for (const path of ["/docs?lang=fr", "/api/v1/health?x=1", "/shared.js?v=1"]) {
      expect(routeOwner(path, "legacy")).toBe("api");
    }
  });
});

describe("PRODUCTION_ROUTES", () => {
  it("names only the production host", () => {
    for (const route of PRODUCTION_ROUTES) {
      expect(route.pattern.startsWith(`${PRODUCTION_HOST}/`)).toBe(true);
    }
  });

  it("attaches only the website's /* route at the cutover", () => {
    expect(
      PRODUCTION_ROUTES.filter((route) => route.attached === "at-cutover").map(
        (route) => route.pattern,
      ),
    ).toEqual([`${PRODUCTION_HOST}/*`]);
    expect(PRODUCTION_ROUTES).toContainEqual({
      pattern: `${PRODUCTION_HOST}/_astro/*`,
      owner: "web",
      attached: "before-cutover",
    });
  });

  it("lists each pattern once", () => {
    const patterns = PRODUCTION_ROUTES.map((route) => route.pattern);
    expect(new Set(patterns).size).toBe(patterns.length);
  });
});
