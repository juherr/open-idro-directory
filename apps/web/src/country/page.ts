import type { DirectoryApi } from "@open-idro-directory/api-client";

import { pageLanguage } from "../i18n/lang.ts";
import { COUNTRY_PAGE_CACHE_CONTROL, ifNoneMatchMatches, pageEtag } from "./cache.ts";
import { errorPageResponse } from "./error-page.ts";
import { loadCountry } from "./load.ts";
import { resolveCountryPage } from "./route.ts";
import { countryPageView, type CountryPageView } from "./view-model.ts";

export type CountryPageOutcome =
  /** A complete answer (301, 304 or an error page) the page returns as is. */
  | { kind: "response"; response: Response }
  /** A 200 to render, with the headers to set on it. */
  | { kind: "render"; view: CountryPageView; headers: Headers };

export interface CountryPageDependencies {
  api: DirectoryApi;
  /** The request id of an answer the API did not give one to. */
  requestId?: () => string;
  /** The web Worker version id (`CF_VERSION_METADATA.id`), part of the page ETag. */
  deploymentId?: string;
}

const CONFLICT_MESSAGE = "The country query parameter names another country than the page path.";
const ROUTE_NOT_FOUND_MESSAGE = "Route not found.";
/** The legacy `onError` message for any failure that is not an `ApiError`. */
const INTERNAL_ERROR_MESSAGE = "Unexpected server failure.";

/**
 * Everything `/countries/*` answers, in the legacy order: the route first (301,
 * 400 before any redirect, 404), then the API summary and its view model, and
 * only once both are built the cache headers and the 304. An error therefore
 * never carries an ETag, a dataset release or a 304, even after the API
 * answered; an unexpected failure is the legacy 500 page.
 */
export async function countryPage(
  request: Request,
  dependencies: CountryPageDependencies,
): Promise<CountryPageOutcome> {
  const requestId = dependencies.requestId ?? newRequestId;
  try {
    return await answer(request, dependencies, requestId);
  } catch (error) {
    return { kind: "response", response: internalErrorResponse(request, error, requestId()) };
  }
}

function newRequestId(): string {
  return crypto.randomUUID();
}

/**
 * The legacy 500 page for an unexpected failure, logged as the legacy
 * `onError` does, since the page shows only a fixed message.
 */
export function internalErrorResponse(
  request: Request,
  error: unknown,
  requestId: string = newRequestId(),
): Response {
  console.error(
    JSON.stringify({
      requestId,
      route: new URL(request.url).pathname,
      status: 500,
      errorCode: "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  return errorPageResponse({ status: 500, message: INTERNAL_ERROR_MESSAGE, requestId });
}

async function answer(
  request: Request,
  { api, deploymentId }: CountryPageDependencies,
  requestId: () => string,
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
  // Built before any cache header, so a summary the page cannot render is a
  // 500 rather than a 304.
  const view = countryPageView(load.summary, pageLanguage(url), url.origin);

  const headers = new Headers({ "Cache-Control": COUNTRY_PAGE_CACHE_CONTROL });
  if (load.datasetRelease !== undefined) headers.set("X-Dataset-Release", load.datasetRelease);
  // Without the API's validator the page has none either: a guessed one could
  // revalidate a page across datasets.
  if (load.apiEtag !== undefined) {
    const etag = await pageEtag(load.apiEtag, url, { deploymentId });
    headers.set("ETag", etag);
    if (ifNoneMatchMatches(request.headers.get("If-None-Match"), etag)) {
      return { kind: "response", response: new Response(null, { status: 304, headers }) };
    }
  }
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("X-Request-Id", requestId());
  return { kind: "render", view, headers };
}

function errorPage(status: number, message: string, requestId: string): CountryPageOutcome {
  return { kind: "response", response: errorPageResponse({ status, message, requestId }) };
}
