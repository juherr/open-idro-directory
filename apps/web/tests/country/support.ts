import {
  createApiClient,
  createDirectoryApi,
  type ApiFetcher,
  type CountrySummary,
  type DirectoryApi,
} from "@open-idro-directory/api-client";

/** A summary as `GET /api/v1/countries/FR` answers it; only the code matters here. */
export function countrySummary(countryCode = "FR"): CountrySummary {
  return {
    countryCode,
    authorities: [],
    sources: [],
    coverage: { status: "PUBLISHED", declaredRoles: null, publishedRoles: {} },
    statistics: { parties: 0, partyRoles: 0, observations: 0, conflicts: 0, countsByStatus: {} },
    freshness: { latestSuccessfulRetrievalAt: null, staleSourceIds: [] },
    datasetTimestamp: "2026-11-01T00:00:00.000Z",
    links: { self: "", parties: "", conflicts: "" },
  };
}

export const META = {
  datasetReleaseId: "release-1",
  generatedAt: "2026-11-01T00:00:00.000Z",
  schemaVersion: "1.4.0",
};

/** The API's 200 for a country summary, with its cache headers. */
export function summaryResponse(
  summary: CountrySummary = countrySummary(),
  headers: Record<string, string> = { ETag: '"api-1"', "X-Dataset-Release": "release-1" },
): Response {
  return Response.json({ data: summary, meta: META }, { headers });
}

/** The API's JSON error envelope. */
export function errorResponse(status: number, code: string, message: string, requestId: string) {
  return Response.json(
    { error: { code, message, requestId } },
    { status, headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
  );
}

/** A directory API whose every request is answered by `respond`; records the requested URLs. */
export function fakeApi(
  respond: (request: Request) => Response | Promise<Response>,
  timeoutMs?: number,
): { api: DirectoryApi; requests: Request[] } {
  const requests: Request[] = [];
  const fetch: ApiFetcher = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requests.push(request);
    return respond(request);
  };
  const client = createApiClient({
    fetch,
    baseUrl: "https://api.internal",
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { api: createDirectoryApi(client), requests };
}
