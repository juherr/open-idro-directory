import { ApiError, type CountrySummary, type DirectoryApi } from "@open-idro-directory/api-client";

/** Why a country page cannot be rendered, as the error page shows it. */
export interface PageFailure {
  status: 404 | 502 | 503;
  message: string;
  /** The API's request id, when its answer carried one. */
  requestId: string | undefined;
}

export type CountryLoad =
  | {
      kind: "loaded";
      summary: CountrySummary;
      /** `undefined` when the API sent none: the page then has no validator. */
      apiEtag: string | undefined;
      datasetRelease: string | undefined;
    }
  | { kind: "failed"; failure: PageFailure };

export const UNAVAILABLE_MESSAGE = "The directory API is unavailable.";
export const UNEXPECTED_MESSAGE = "The directory API answered unexpectedly.";

/**
 * Reads `GET /api/v1/countries/{countryCode}`. The API answers the legacy
 * page's own rules (same `activeRelease` and `loadCountrySummary` in
 * `apps/api/src/http/app.ts`): 404 `COUNTRY_NOT_FOUND` when no source, no
 * authority and no party covers the country, 503 `NO_ACTIVE_DATASET` without a
 * dataset. Both keep their status and message. An API that cannot be reached
 * is unavailable (503); an answer the page cannot use is a bad gateway (502).
 *
 * The browser's `If-None-Match` is never forwarded: the page ETag is not the
 * API's, and the page needs the summary to tell a 404 from a 304.
 */
export async function loadCountry(api: DirectoryApi, countryCode: string): Promise<CountryLoad> {
  try {
    const result = await api.country(countryCode);
    if (result.notModified) return failed(502, UNEXPECTED_MESSAGE, result.headers.requestId);
    if (!isSummaryOf(result.data, countryCode)) {
      return failed(502, UNEXPECTED_MESSAGE, result.headers.requestId);
    }
    return {
      kind: "loaded",
      summary: result.data,
      apiEtag: result.headers.etag,
      datasetRelease: result.headers.datasetRelease,
    };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return failureOf(error);
  }
}

function failureOf(error: ApiError): CountryLoad {
  const { kind, status, requestId, envelope } = error;
  if (kind === "http" && (status === 404 || status === 503)) {
    return failed(status, envelope?.message ?? error.message, requestId);
  }
  if (kind === "network" || kind === "timeout" || (kind === "http" && (status ?? 0) >= 500)) {
    return failed(503, UNAVAILABLE_MESSAGE, requestId);
  }
  return failed(502, UNEXPECTED_MESSAGE, requestId);
}

function failed(
  status: PageFailure["status"],
  message: string,
  requestId: string | undefined,
): CountryLoad {
  return { kind: "failed", failure: { status, message, requestId } };
}

/** The envelope is checked by the client; the page only needs the summary of the asked country. */
function isSummaryOf(data: unknown, countryCode: string): data is CountrySummary {
  return (
    typeof data === "object" &&
    data !== null &&
    !Array.isArray(data) &&
    (data as { countryCode?: unknown }).countryCode === countryCode
  );
}
