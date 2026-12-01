// The production routing of idro.juherr.dev. The API Worker keeps the host
// through its Custom Domain; Workers routes on the same host override it:
// Cloudflare runs a route before a Custom Domain on the same hostname, and the
// most specific route pattern wins
// (developers.cloudflare.com/workers/configuration/routing/routes/).
//
// The web Worker serves the site through `idro.juherr.dev/*` (#143) and its
// hashed assets through `idro.juherr.dev/_astro/*`; the API keeps its specific
// routes. The legacy frontend of the API Worker is gone (#144), so no path
// falls back to it any more.
//
// The transition harness, the site smoke test and the Wrangler route check all
// read this table, so they agree on which Worker answers which path.

export const PRODUCTION_HOST = "idro.juherr.dev";

export type RouteOwner = "api" | "web";

export interface ProductionRoute {
  /** A Cloudflare route pattern: an exact path, or a prefix ending in `*`. */
  readonly pattern: string;
  readonly owner: RouteOwner;
}

/** The Workers routes on the production host. */
export const PRODUCTION_ROUTES: readonly ProductionRoute[] = [
  { pattern: `${PRODUCTION_HOST}/api/*`, owner: "api" },
  { pattern: `${PRODUCTION_HOST}/docs`, owner: "api" },
  { pattern: `${PRODUCTION_HOST}/openapi.json`, owner: "api" },
  { pattern: `${PRODUCTION_HOST}/_astro/*`, owner: "web" },
  { pattern: `${PRODUCTION_HOST}/*`, owner: "web" },
];

function patternPath(pattern: string): string {
  return pattern.slice(PRODUCTION_HOST.length);
}

/**
 * Cloudflare matches a route against the whole URL, query string included: an
 * exact pattern matches only the URL without a query, and a trailing `*`
 * matches whatever follows, query included.
 */
function matches(patternPathname: string, pathWithQuery: string): boolean {
  if (patternPathname.endsWith("*")) return pathWithQuery.startsWith(patternPathname.slice(0, -1));
  return pathWithQuery === patternPathname;
}

/**
 * The Worker that answers `path` (a pathname, optionally with a query) on the
 * production host. Among the routes that match, an exact path beats a prefix,
 * and a longer prefix beats a shorter one; with none, the API answers through
 * its Custom Domain. `/docs?lang=fr` matches no exact route, so the web Worker
 * answers it.
 */
export function routeOwner(path: string): RouteOwner {
  const candidates = PRODUCTION_ROUTES.filter((route) => matches(patternPath(route.pattern), path));
  const specificity = (route: ProductionRoute): number => {
    const value = patternPath(route.pattern);
    return value.endsWith("*") ? value.length - 1 : Number.MAX_SAFE_INTEGER;
  };
  candidates.sort((a, b) => specificity(b) - specificity(a));
  return candidates[0]?.owner ?? "api";
}
