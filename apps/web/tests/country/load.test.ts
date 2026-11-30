import { describe, expect, it } from "vitest";

import { loadCountry } from "../../src/country/load.ts";
import { countrySummary, errorResponse, fakeApi, META, summaryResponse } from "./support.ts";

describe("loadCountry", () => {
  it("reads the summary of the country with its API ETag and dataset release", async () => {
    const { api, requests } = fakeApi(() => summaryResponse());

    const load = await loadCountry(api, "FR");

    expect(requests.map((request) => request.url)).toEqual([
      "https://api.internal/api/v1/countries/FR",
    ]);
    expect(requests[0]?.headers.get("If-None-Match")).toBeNull();
    expect(load).toEqual({
      kind: "loaded",
      summary: countrySummary(),
      apiEtag: '"api-1"',
      datasetRelease: "release-1",
    });
  });

  it("keeps a missing API ETag missing", async () => {
    const { api } = fakeApi(() => summaryResponse(countrySummary(), {}));

    await expect(loadCountry(api, "FR")).resolves.toMatchObject({
      kind: "loaded",
      apiEtag: undefined,
      datasetRelease: undefined,
    });
  });

  it("maps the API's unknown country to a 404 with its message and request id", async () => {
    const message = "No source covers this country and no identifier carries it.";
    const { api } = fakeApi(() => errorResponse(404, "COUNTRY_NOT_FOUND", message, "req-404"));

    await expect(loadCountry(api, "ZZ")).resolves.toEqual({
      kind: "failed",
      failure: { status: 404, message, requestId: "req-404" },
    });
  });

  it("maps the API's missing dataset to a 503 with its message", async () => {
    const message = "No active dataset is available.";
    const { api } = fakeApi(() => errorResponse(503, "NO_ACTIVE_DATASET", message, "req-503"));

    await expect(loadCountry(api, "FR")).resolves.toEqual({
      kind: "failed",
      failure: { status: 503, message, requestId: "req-503" },
    });
  });

  it.each([
    ["a proxy 502", () => errorResponse(502, "API_UNAVAILABLE", "Unavailable.", "req-502")],
    ["an API 500", () => errorResponse(500, "INTERNAL_ERROR", "Unexpected.", "req-500")],
    [
      "a network failure",
      () => {
        throw new TypeError("binding failed");
      },
    ],
  ])("maps %s to an unavailable 503", async (_name, respond) => {
    const { api } = fakeApi(respond);

    await expect(loadCountry(api, "FR")).resolves.toMatchObject({
      kind: "failed",
      failure: { status: 503, message: "The directory API is unavailable." },
    });
  });

  it("maps a timeout to an unavailable 503", async () => {
    const { api } = fakeApi(() => new Promise<Response>(() => {}), 5);

    await expect(loadCountry(api, "FR")).resolves.toMatchObject({
      kind: "failed",
      failure: { status: 503, message: "The directory API is unavailable." },
    });
  });

  it.each([
    ["a body that is not JSON", () => new Response("<html>", { status: 200 })],
    ["a body that is not an envelope", () => Response.json({ data: countrySummary() })],
    ["a summary of another country", () => summaryResponse(countrySummary("DE"))],
    ["a summary that is not an object", () => Response.json({ data: [], meta: META })],
    ["an unexpected 304", () => new Response(null, { status: 304 })],
    ["an unexpected 422", () => errorResponse(422, "INVALID_COUNTRY_CODE", "Invalid.", "r")],
  ])("maps %s to a 502", async (_name, respond) => {
    const { api } = fakeApi(respond);

    await expect(loadCountry(api, "FR")).resolves.toMatchObject({
      kind: "failed",
      failure: { status: 502, message: "The directory API answered unexpectedly." },
    });
  });
});
