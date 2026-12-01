import { resolve } from "node:path";

import { experimental_readRawConfig } from "wrangler";
import { describe, expect, it } from "vitest";

import { PRODUCTION_HOST, PRODUCTION_ROUTES } from "./route-table.js";
import { wranglerRouteProblems, type WranglerRoute } from "./wrangler-routes.js";

const ROOT = resolve(import.meta.dirname, "../..");

/** The configuration Wrangler itself reads, comments and trailing commas included. */
function readConfig(app: "api" | "web") {
  return experimental_readRawConfig({ config: resolve(ROOT, `apps/${app}/wrangler.jsonc`) })
    .rawConfig;
}

const customDomain: WranglerRoute = { pattern: PRODUCTION_HOST, custom_domain: true };

function zoneRoute(pattern: string): WranglerRoute {
  return { pattern, zone_name: "juherr.dev" };
}

const apiRoutes = [
  customDomain,
  ...PRODUCTION_ROUTES.filter((route) => route.owner === "api").map((route) =>
    zoneRoute(route.pattern),
  ),
];
const assetsWebRoute = zoneRoute(`${PRODUCTION_HOST}/_astro/*`);
const siteWebRoute = zoneRoute(`${PRODUCTION_HOST}/*`);

describe("the committed Wrangler configurations", () => {
  it("agree with the production route table", () => {
    expect(
      wranglerRouteProblems({ api: readConfig("api").routes, web: readConfig("web").routes }),
    ).toEqual([]);
  });

  it("route every API-owned path of the table to the API, behind its Custom Domain", () => {
    const routes = readConfig("api").routes ?? [];

    expect(routes).toContainEqual(customDomain);
    for (const route of PRODUCTION_ROUTES.filter(({ owner }) => owner === "api")) {
      expect(routes).toContainEqual(zoneRoute(route.pattern));
    }
  });

  it("keep the website on workers.dev with its API binding and version metadata", () => {
    const web = readConfig("web");

    expect(web.workers_dev).toBe(true);
    expect(web.services).toContainEqual({ binding: "API", service: "open-idro-directory-api" });
    expect(web.version_metadata).toEqual({ binding: "CF_VERSION_METADATA" });
  });

  it("attach every route of the table to its Worker", () => {
    const routes = { api: readConfig("api").routes ?? [], web: readConfig("web").routes ?? [] };

    for (const route of PRODUCTION_ROUTES) {
      expect(routes[route.owner]).toContainEqual(zoneRoute(route.pattern));
    }
  });
});

describe("wranglerRouteProblems", () => {
  it("accepts the API and website routes of the table", () => {
    expect(wranglerRouteProblems({ api: apiRoutes, web: [assetsWebRoute, siteWebRoute] })).toEqual(
      [],
    );
  });

  it("does not require routes on the website", () => {
    expect(wranglerRouteProblems({ api: apiRoutes, web: [assetsWebRoute] })).toEqual([]);
    expect(wranglerRouteProblems({ api: apiRoutes, web: undefined })).toEqual([]);
  });

  // The legacy frontend left the API Worker (#144); a deploy never removes a
  // route, so the four script routes are deleted in Cloudflare by hand.
  it("reports a legacy script route left on the API", () => {
    expect(
      wranglerRouteProblems({
        api: [...apiRoutes, zoneRoute(`${PRODUCTION_HOST}/shared.js`)],
        web: [],
      }),
    ).toEqual([`api: route ${PRODUCTION_HOST}/shared.js is not in the route table`]);
  });

  it("reports a missing API Custom Domain", () => {
    expect(wranglerRouteProblems({ api: apiRoutes.slice(1), web: [] })).toEqual([
      `api: missing Custom Domain ${PRODUCTION_HOST}`,
    ]);
  });

  it("reports an API-owned table route missing from the API configuration", () => {
    const api = apiRoutes.filter((route) => route !== apiRoutes[2]);
    expect(apiRoutes[2]).toEqual(zoneRoute(`${PRODUCTION_HOST}/docs`));

    expect(wranglerRouteProblems({ api, web: [] })).toEqual([
      `api: missing route ${PRODUCTION_HOST}/docs`,
    ]);
  });

  it("reports a route that is not in the table or belongs to the other Worker", () => {
    const problems = wranglerRouteProblems({
      api: [...apiRoutes, zoneRoute(`${PRODUCTION_HOST}/*`)],
      web: [zoneRoute(`${PRODUCTION_HOST}/api/*`), zoneRoute(`${PRODUCTION_HOST}/extra`)],
    });

    expect(problems).toEqual([
      `api: route ${PRODUCTION_HOST}/* belongs to web in the route table`,
      `web: route ${PRODUCTION_HOST}/api/* belongs to api in the route table`,
      `web: route ${PRODUCTION_HOST}/extra is not in the route table`,
    ]);
  });

  it("reports a route outside the juherr.dev zone or written as a bare string", () => {
    const problems = wranglerRouteProblems({
      api: apiRoutes,
      web: [{ pattern: `${PRODUCTION_HOST}/*` }, `${PRODUCTION_HOST}/*`],
    });

    expect(problems).toEqual([
      `web: route ${PRODUCTION_HOST}/* must set zone_name "juherr.dev"`,
      `web: route ${PRODUCTION_HOST}/* must set zone_name "juherr.dev"`,
    ]);
  });

  it("reports a Custom Domain on the website", () => {
    expect(wranglerRouteProblems({ api: apiRoutes, web: [customDomain] })).toEqual([
      `web: unexpected Custom Domain ${PRODUCTION_HOST}`,
    ]);
  });
});
