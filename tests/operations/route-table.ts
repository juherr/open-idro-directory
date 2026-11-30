// The production routing of idro.juherr.dev, before and after the web Worker
// takes over the site (#143). The API Worker owns the host through its Custom
// Domain; Workers routes on the same host override it: Cloudflare runs a route
// before a Custom Domain on the same hostname, and the most specific route
// pattern wins (developers.cloudflare.com/workers/configuration/routing/routes/).
//
// Before the cutover, the API holds its specific routes and the web Worker
// holds `idro.juherr.dev/_astro/*` only. The legacy pages never request
// `/_astro/`, so that route changes nothing for visitors, and it is already in
// place at the cutover: a location that serves Astro HTML while another still
// sends `/*` to the API finds the hashed assets on the web Worker anyway. The
// cutover adds `idro.juherr.dev/*` to the web Worker.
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
  /**
   * `before-cutover`: attached ahead of the cutover and kept after it (and
   * after a rollback). `at-cutover`: attached by the cutover, deleted by a
   * rollback.
   */
  readonly attached: "before-cutover" | "at-cutover";
}

/** The Workers routes on the production host once the web Worker serves the site. */
export const PRODUCTION_ROUTES: readonly ProductionRoute[] = [
  { pattern: `${PRODUCTION_HOST}/api/*`, owner: "api", attached: "before-cutover" },
  { pattern: `${PRODUCTION_HOST}/docs`, owner: "api", attached: "before-cutover" },
  { pattern: `${PRODUCTION_HOST}/openapi.json`, owner: "api", attached: "before-cutover" },
  ...LEGACY_TRANSITION_SCRIPTS.map((path) => ({
    pattern: `${PRODUCTION_HOST}${path}`,
    owner: "api" as const,
    attached: "before-cutover" as const,
  })),
  { pattern: `${PRODUCTION_HOST}/_astro/*`, owner: "web", attached: "before-cutover" },
  { pattern: `${PRODUCTION_HOST}/*`, owner: "web", attached: "at-cutover" },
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
 * production host. Among the routes attached in `phase` that match, an exact
 * path beats a prefix, and a longer prefix beats a shorter one; with none, the
 * API answers through its Custom Domain. `/docs?lang=fr` matches no exact
 * route, so the web Worker answers it after the cutover.
 */
export function routeOwner(path: string, phase: RoutingPhase): RouteOwner {
  const candidates = PRODUCTION_ROUTES.filter(
    (route) =>
      (phase === "astro" || route.attached === "before-cutover") &&
      matches(patternPath(route.pattern), path),
  );
  const specificity = (route: ProductionRoute): number => {
    const value = patternPath(route.pattern);
    return value.endsWith("*") ? value.length - 1 : Number.MAX_SAFE_INTEGER;
  };
  candidates.sort((a, b) => specificity(b) - specificity(a));
  return candidates[0]?.owner ?? "api";
}
