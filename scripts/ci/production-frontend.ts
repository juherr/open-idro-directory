// Prints which frontend production serves at the commit checked out: `astro`
// once the web Worker's configuration carries the route `idro.juherr.dev/*`
// (the cutover of #143), `legacy` before it, when the website holds only
// `idro.juherr.dev/_astro/*`. The deploy workflows pass it to
// `tests/operations/site-smoke.ts --expect`.
//
//   bun scripts/ci/production-frontend.ts

import { resolve } from "node:path";

import { experimental_readRawConfig } from "wrangler";

export type Frontend = "astro" | "legacy";

type Route = string | { readonly pattern: string; readonly zone_name?: string };

/** The route the website takes the production host over with. */
export const WEB_PRODUCTION_ROUTE = "idro.juherr.dev/*";

/** The `routes` of apps/web/wrangler.jsonc, read as Wrangler reads them. */
export function readWebRoutes(root: string): readonly Route[] | undefined {
  return experimental_readRawConfig({ config: resolve(root, "apps/web/wrangler.jsonc") }).rawConfig
    .routes;
}

export function productionFrontend(routes: readonly Route[] | undefined): Frontend {
  const serves = (routes ?? []).some(
    (route) => (typeof route === "string" ? route : route.pattern) === WEB_PRODUCTION_ROUTE,
  );
  return serves ? "astro" : "legacy";
}

if (import.meta.main) console.log(productionFrontend(readWebRoutes(process.cwd())));
