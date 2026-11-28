import type { ApiFetcher } from "../../src/index.js";

export const BASE_URL = "https://api.internal";

export const META = {
  datasetReleaseId: "release-1",
  generatedAt: "2026-11-01T00:00:00.000Z",
  schemaVersion: "1.4.0",
};

export interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

export function recordingFetcher(respond: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetcher: ApiFetcher = async (input, init) => {
    const call = { url: input instanceof Request ? input.url : input.toString(), init };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetcher };
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}
