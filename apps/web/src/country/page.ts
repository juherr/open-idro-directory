import type { CountrySummary, DirectoryApi } from "@open-idro-directory/api-client";

import { pageLanguage, type Lang } from "../i18n/lang.ts";
import { COUNTRY_PAGE_CACHE_CONTROL, ifNoneMatchMatches, pageEtag } from "./cache.ts";
import { errorPageResponse } from "./error-page.ts";
import { loadCountry } from "./load.ts";
import { resolveCountryPage } from "./route.ts";

export type CountryPageOutcome =
  /** A complete answer (301, 304 or an error page) the page returns as is. */
  | { kind: "response"; response: Response }
  /** A 200 to render, with the headers to set on it. */
  | {
      kind: "render";
      countryCode: string;
      lang: Lang;
      /** The request origin, which the page URLs start with, as in the legacy page. */
      origin: string;
      summary: CountrySummary;
      headers: Headers;
    };

export interface CountryPageDependencies {
  api: DirectoryApi;
  /** The request id of an answer the API did not give one to. */
  requestId?: () => string;
}

const CONFLICT_MESSAGE = "The country query parameter names another country than the page path.";
const ROUTE_NOT_FOUND_MESSAGE = "Route not found.";

/**
 * Everything `/countries/*` answers, in the legacy order: the route first (301,
 * 400 before any redirect, 404), then the API summary, and only once it has
 * loaded the cache headers and the 304. An error therefore never carries an
 * ETag, a dataset release or a 304, even after the API answered.
 */
export async function countryPage(
  request: Request,
  { api, requestId = () => crypto.randomUUID() }: CountryPageDependencies,
): Promise<CountryPageOutcome> {
  const url = new URL(request.url);
  const route = resolveCountryPage(url);
  if (route.kind === "redirect") {
    return {
      kind: "response",
      response: new Response(null, {
        status: 301,
        headers: { Location: route.location, "X-Request-Id": requestId() },
      }),
    };
  }
  if (route.kind === "conflict") return errorPage(400, CONFLICT_MESSAGE, requestId());
  if (route.kind === "not-found") return errorPage(404, ROUTE_NOT_FOUND_MESSAGE, requestId());

  const load = await loadCountry(api, route.countryCode);
  if (load.kind === "failed") {
    const { status, message, requestId: apiRequestId } = load.failure;
    return errorPage(status, message, apiRequestId ?? requestId());
  }

  const headers = new Headers({ "Cache-Control": COUNTRY_PAGE_CACHE_CONTROL });
  if (load.datasetRelease !== undefined) headers.set("X-Dataset-Release", load.datasetRelease);
  // Without the API's validator the page has none either: a guessed one could
  // revalidate a page across datasets.
  if (load.apiEtag !== undefined) {
    const etag = await pageEtag(load.apiEtag, url);
    headers.set("ETag", etag);
    if (ifNoneMatchMatches(request.headers.get("If-None-Match"), etag)) {
      return { kind: "response", response: new Response(null, { status: 304, headers }) };
    }
  }
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("X-Request-Id", requestId());
  return {
    kind: "render",
    countryCode: route.countryCode,
    lang: pageLanguage(url),
    origin: url.origin,
    summary: load.summary,
    headers,
  };
}

function errorPage(status: number, message: string, requestId: string): CountryPageOutcome {
  return { kind: "response", response: errorPageResponse({ status, message, requestId }) };
}
