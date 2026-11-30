// The production routing of idro.juherr.dev, before and after the web Worker
// takes over the site (#143). Before the cutover, the API Worker owns the whole
// host through its Custom Domain. After it, the web Worker holds the route
// `idro.juherr.dev/*` and the API keeps more specific routes: Cloudflare runs a
// route before a Custom Domain on the same hostname, and the most specific route
// pattern wins (developers.cloudflare.com/workers/configuration/routing/routes/).
//
// The transition harness, the site smoke test and the parity checks all read
// this table, so they agree on which Worker answers which path.

export const PRODUCTION_HOST = "idro.juherr.dev";

export type RouteOwner = "api" | "web";

/** `legacy`: before the cutover, or after a rollback. `astro`: after the cutover. */
export type RoutingPhase = "legacy" | "astro";

/**
 * The scripts a legacy country page loads. A browser may reuse such a page for
 * up to 25 h after the cutover (`max-age=3600, stale-while-revalidate=86400`),
 * and the web Worker does not serve them, so the API keeps them until #144.
 * `/styles.css` is not listed: both Workers serve the same file.
 */
export const LEGACY_TRANSITION_SCRIPTS = [
  "/shared.js",
  "/explorer.js",
  "/explorer-core.js",
  "/explorer-copy.js",
] as const;

export interface ProductionRoute {
  /** A Cloudflare route pattern: an exact path, or a prefix ending in `*`. */
  readonly pattern: string;
  readonly owner: RouteOwner;
}

/** The Workers routes on the production host once the web Worker serves the site. */
export const PRODUCTION_ROUTES: readonly ProductionRoute[] = [
  { pattern: `${PRODUCTION_HOST}/api/*`, owner: "api" },
  { pattern: `${PRODUCTION_HOST}/docs`, owner: "api" },
  { pattern: `${PRODUCTION_HOST}/openapi.json`, owner: "api" },
  ...LEGACY_TRANSITION_SCRIPTS.map((path) => ({
    pattern: `${PRODUCTION_HOST}${path}`,
    owner: "api" as const,
  })),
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
 * production host. Among matching routes, an exact path beats a prefix, and a
 * longer prefix beats a shorter one. `/docs?lang=fr` matches no exact route,
 * so the web Worker answers it after the cutover.
 */
export function routeOwner(path: string, phase: RoutingPhase): RouteOwner {
  if (phase === "legacy") return "api";
  const candidates = PRODUCTION_ROUTES.filter((route) => matches(patternPath(route.pattern), path));
  const specificity = (route: ProductionRoute): number => {
    const value = patternPath(route.pattern);
    return value.endsWith("*") ? value.length - 1 : Number.MAX_SAFE_INTEGER;
  };
  candidates.sort((a, b) => specificity(b) - specificity(a));
  // `/*` matches every path, so a route always exists after the cutover.
  return candidates[0]!.owner;
}
