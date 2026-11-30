import { internalErrorResponse } from "./error-page.ts";
import { COUNTRY_PAGE_PREFIX } from "./route.ts";

/** Whether `pathname` is answered by the country page (`src/pages/countries/[...path].astro`). */
export function isCountryPagePath(pathname: string): boolean {
  return pathname === COUNTRY_PAGE_PREFIX || pathname.startsWith(`${COUNTRY_PAGE_PREFIX}/`);
}

/**
 * The country page read whole before it is sent. Astro streams an on-demand
 * page: its status and headers (ETag included) leave with the first chunk,
 * and a component that throws later only cuts the body short. Reading the
 * body first turns such a failure into the legacy 500 page, `no-store` and
 * without ETag, instead of a truncated 200 a cache could keep.
 */
export async function bufferCountryPage(request: Request, response: Response): Promise<Response> {
  if (response.body === null) return response;
  let body: ArrayBuffer;
  try {
    body = await response.arrayBuffer();
  } catch (error) {
    return internalErrorResponse(request, error);
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** What {@link countryPageMiddleware} reads of Astro's `APIContext`. */
export interface CountryPageContext {
  readonly isPrerendered: boolean;
  readonly url: URL;
  readonly request: Request;
}

/**
 * The `onRequest` middleware of the web app. Only the country page is read
 * whole before it is sent: it is the one on-demand page with an ETag.
 * Prerendered pages, the API proxy and every other route stream as they did.
 * A country page that fails before its response exists gets the 500 page
 * too: Astro would otherwise answer an empty 500 without `no-store`.
 */
export async function countryPageMiddleware(
  context: CountryPageContext,
  next: () => Promise<Response>,
): Promise<Response> {
  if (context.isPrerendered || !isCountryPagePath(context.url.pathname)) return next();
  let response: Response;
  try {
    response = await next();
  } catch (error) {
    return internalErrorResponse(context.request, error);
  }
  return bufferCountryPage(context.request, response);
}
