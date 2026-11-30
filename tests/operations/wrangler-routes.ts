// Checks the `routes` of both Wrangler configurations against the production
// route table, so a deploy can only attach routes the table describes. The web
// configuration may carry no route (before the cutover) or the web-owned ones
// (after it): both states pass.

import { PRODUCTION_HOST, PRODUCTION_ROUTES, type RouteOwner } from "./route-table.js";

/** A `routes` entry as Wrangler accepts it in `wrangler.jsonc`. */
export type WranglerRoute =
  | string
  | {
      readonly pattern: string;
      readonly zone_name?: string;
      readonly zone_id?: string;
      readonly custom_domain?: boolean;
    };

export const PRODUCTION_ZONE = "juherr.dev";

function isCustomDomain(route: WranglerRoute): boolean {
  return typeof route !== "string" && route.custom_domain === true;
}

function pattern(route: WranglerRoute): string {
  return typeof route === "string" ? route : route.pattern;
}

function problemsOf(
  owner: RouteOwner,
  routes: readonly WranglerRoute[],
  { customDomainRequired }: { customDomainRequired: boolean },
): string[] {
  const problems: string[] = [];
  const hasCustomDomain = routes.some(
    (route) => isCustomDomain(route) && pattern(route) === PRODUCTION_HOST,
  );
  if (customDomainRequired && !hasCustomDomain) {
    problems.push(`${owner}: missing Custom Domain ${PRODUCTION_HOST}`);
  }
  for (const route of routes) {
    if (isCustomDomain(route)) {
      if (!customDomainRequired || pattern(route) !== PRODUCTION_HOST) {
        problems.push(`${owner}: unexpected Custom Domain ${pattern(route)}`);
      }
      continue;
    }
    const tableRoute = PRODUCTION_ROUTES.find((entry) => entry.pattern === pattern(route));
    if (tableRoute === undefined) {
      problems.push(`${owner}: route ${pattern(route)} is not in the route table`);
    } else if (tableRoute.owner !== owner) {
      problems.push(
        `${owner}: route ${pattern(route)} belongs to ${tableRoute.owner} in the route table`,
      );
    } else if (typeof route === "string" || route.zone_name !== PRODUCTION_ZONE) {
      problems.push(`${owner}: route ${pattern(route)} must set zone_name "${PRODUCTION_ZONE}"`);
    }
  }
  return problems;
}

/**
 * The disagreements between the Wrangler `routes` of both Workers and the
 * route table; empty when they agree. The API must keep its Custom Domain and
 * carry every API-owned table route; the website may only carry web-owned
 * table routes, and none before the cutover.
 */
export function wranglerRouteProblems(configs: {
  readonly api: readonly WranglerRoute[] | undefined;
  readonly web: readonly WranglerRoute[] | undefined;
}): string[] {
  const api = configs.api ?? [];
  const missing = PRODUCTION_ROUTES.filter(
    (entry) =>
      entry.owner === "api" &&
      !api.some((route) => !isCustomDomain(route) && pattern(route) === entry.pattern),
  ).map((entry) => `api: missing route ${entry.pattern}`);
  return [
    ...problemsOf("api", api, { customDomainRequired: true }),
    ...missing,
    ...problemsOf("web", configs.web ?? [], { customDomainRequired: false }),
  ];
}
