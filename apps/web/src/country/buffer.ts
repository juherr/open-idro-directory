import { internalErrorResponse } from "./page.ts";

/** Whether `pathname` is answered by the country page (`src/pages/countries/[...path].astro`). */
export function isCountryPagePath(pathname: string): boolean {
  return pathname === "/countries" || pathname.startsWith("/countries/");
}

/**
 * The country page read whole before it is sent. Astro streams an on-demand
 * page: its status and headers (ETag included) leave with the first chunk,
 * and a component that throws later only cuts the body short. Reading the
 * body first turns such a failure into the legacy 500 page, `no-store` and
 * without ETag, instead of a truncated 200 a cache could keep.
 */
export async function bufferCountryPage(
  request: Request,
  response: Response,
  requestId?: () => string,
): Promise<Response> {
  if (response.body === null) return response;
  let body: ArrayBuffer;
  try {
    body = await response.arrayBuffer();
  } catch (error) {
    return internalErrorResponse(request, error, requestId?.());
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
