import { describe, expect, it } from "vitest";

import { pageEtag } from "../../src/country/cache.ts";
import { countryPage, type CountryPageOutcome } from "../../src/country/page.ts";
import { countryPageView } from "../../src/country/view-model.ts";
import type { DirectoryApi } from "@open-idro-directory/api-client";
import { countrySummary, errorResponse, fakeApi, summaryResponse } from "./support.ts";

const ORIGIN = "https://web.example.test";
// Spelled out rather than imported, so a change of the published origin fails here.
const SITE_ORIGIN = "https://idro.juherr.dev";
const requestId = () => "req-page";
const deploymentId = "deploy-1";
// Spelled out rather than imported, so a change of the policy constant fails here.
const HTML_CACHE_CONTROL_VALUE = "public, max-age=0, must-revalidate";

function get(pathAndQuery: string, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${pathAndQuery}`, { headers });
}

function response(outcome: CountryPageOutcome): Response {
  if (outcome.kind !== "response") throw new Error(`expected a response, got ${outcome.kind}`);
  return outcome.response;
}

function expectRender(
  outcome: CountryPageOutcome,
): asserts outcome is Extract<CountryPageOutcome, { kind: "render" }> {
  if (outcome.kind !== "render") throw new Error(`expected a render, got ${outcome.kind}`);
}

function expectErrorPage(res: Response, status: number) {
  expect(res.status).toBe(status);
  expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.has("ETag")).toBe(false);
  expect(res.headers.has("X-Dataset-Release")).toBe(false);
}

describe("countryPage", () => {
  it("renders the canonical page with its cache headers", async () => {
    const { api } = fakeApi(() => summaryResponse());

    const outcome = await countryPage(get("/countries/fr/"), { api, requestId, deploymentId });

    expectRender(outcome);
    expect(outcome.view).toEqual(countryPageView(countrySummary(), "en", SITE_ORIGIN));
    expect(Object.fromEntries(outcome.headers)).toEqual({
      "cache-control": HTML_CACHE_CONTROL_VALUE,
      etag: await pageEtag('"api-1"', new URL(`${ORIGIN}/countries/fr/`), { deploymentId }),
      "x-dataset-release": "release-1",
      "x-request-id": "req-page",
      "content-type": "text/html; charset=utf-8",
    });
  });

  it("builds every self URL on the site origin, whatever origin the request came on", async () => {
    const { api } = fakeApi(() => summaryResponse());
    const request = new Request("https://preview.example.workers.dev/countries/fr/?lang=fr");

    const outcome = await countryPage(request, { api, requestId, deploymentId });

    expectRender(outcome);
    const { head, otherLanguage } = outcome.view;
    const english = `${SITE_ORIGIN}/countries/fr/`;
    const french = `${SITE_ORIGIN}/countries/fr/?lang=fr`;
    expect(head.links).toEqual([
      { rel: "canonical", href: french },
      { rel: "alternate", hreflang: "en", href: english },
      { rel: "alternate", hreflang: "fr", href: french },
      { rel: "alternate", hreflang: "x-default", href: english },
    ]);
    expect(head.meta).toContainEqual({ property: "og:url", content: french });
    expect(
      JSON.parse(head.jsonLd ?? "").itemListElement.map((c: { item: string }) => c.item),
    ).toEqual([`${SITE_ORIGIN}/`, `${SITE_ORIGIN}/#pays`, french]);
    expect(otherLanguage.href).toBe(english);
    expect(JSON.stringify(outcome.view)).not.toContain("workers.dev");
  });

  it("renders the French page under its own ETag", async () => {
    const { api } = fakeApi(() => summaryResponse());

    const en = await countryPage(get("/countries/fr/"), { api, requestId, deploymentId });
    const fr = await countryPage(get("/countries/fr/?lang=fr"), { api, requestId, deploymentId });

    expectRender(en);
    expectRender(fr);
    expect(fr.view.lang).toBe("fr");
    expect(fr.headers.get("ETag")).not.toBe(en.headers.get("ETag"));
  });

  it("answers an empty 304 with the cache headers when the page ETag matches", async () => {
    const { api } = fakeApi(() => summaryResponse());
    const etag = await pageEtag('"api-1"', new URL(`${ORIGIN}/countries/fr/`), { deploymentId });

    const res = response(
      await countryPage(get("/countries/fr/", { "If-None-Match": etag }), {
        api,
        requestId,
        deploymentId,
      }),
    );

    expect(res.status).toBe(304);
    expect(res.body).toBeNull();
    expect(res.headers.get("ETag")).toBe(etag);
    expect(res.headers.get("Cache-Control")).toBe(HTML_CACHE_CONTROL_VALUE);
    expect(res.headers.get("X-Dataset-Release")).toBe("release-1");
  });

  it("never forwards the browser's If-None-Match to the API", async () => {
    const { api, requests } = fakeApi(() => summaryResponse());

    await countryPage(get("/countries/fr/", { "If-None-Match": '"api-1"' }), {
      api,
      requestId,
      deploymentId,
    });

    expect(requests[0]?.headers.get("If-None-Match")).toBeNull();
  });

  it("renders a 200 for the old ETag once the dataset changed", async () => {
    const old = await pageEtag('"api-1"', new URL(`${ORIGIN}/countries/fr/`), { deploymentId });
    const { api } = fakeApi(() =>
      summaryResponse(countrySummary(), { ETag: '"api-2"', "X-Dataset-Release": "release-2" }),
    );

    const outcome = await countryPage(get("/countries/fr/", { "If-None-Match": old }), {
      api,
      requestId,
      deploymentId,
    });

    expectRender(outcome);
    expect(outcome.headers.get("ETag")).not.toBe(old);
    expect(outcome.headers.get("X-Dataset-Release")).toBe("release-2");
  });

  it("renders a 200 for the old ETag once the web Worker was deployed again", async () => {
    const { api } = fakeApi(() => summaryResponse());
    const before = await countryPage(get("/countries/fr/"), {
      api,
      requestId,
      deploymentId: "version-a",
    });
    expectRender(before);
    const old = before.headers.get("ETag") ?? "";

    const outcome = await countryPage(get("/countries/fr/", { "If-None-Match": old }), {
      api,
      requestId,
      deploymentId: "version-b",
    });

    expectRender(outcome);
    expect(outcome.headers.get("ETag")).not.toBe(old);
    expect(outcome.headers.get("Cache-Control")).toBe(HTML_CACHE_CONTROL_VALUE);
  });

  it("renders a 200 under the revalidation policy when If-None-Match does not match", async () => {
    const { api } = fakeApi(() => summaryResponse());

    const outcome = await countryPage(get("/countries/fr/", { "If-None-Match": '"other"' }), {
      api,
      requestId,
      deploymentId,
    });

    expectRender(outcome);
    expect(outcome.headers.get("ETag")).toBe(
      await pageEtag('"api-1"', new URL(`${ORIGIN}/countries/fr/`), { deploymentId }),
    );
    expect(outcome.headers.get("Cache-Control")).toBe(HTML_CACHE_CONTROL_VALUE);
  });

  it("renders without a validator, and never a 304, when the API sent no ETag", async () => {
    const { api } = fakeApi(() => summaryResponse(countrySummary(), {}));

    const outcome = await countryPage(get("/countries/fr/", { "If-None-Match": "*" }), {
      api,
      requestId,
      deploymentId,
    });

    expectRender(outcome);
    expect(outcome.headers.has("ETag")).toBe(false);
    expect(outcome.headers.get("Cache-Control")).toBe(HTML_CACHE_CONTROL_VALUE);
  });

  it.each([
    ["/countries/FR", "/countries/fr/"],
    ["/countries/fr", "/countries/fr/"],
    ["/countries/FR?lang=fr&country=fr", "/countries/fr/?lang=fr"],
  ])("redirects %s to %s without calling the API", async (path, location) => {
    const { api, requests } = fakeApi(() => summaryResponse());

    const res = response(await countryPage(get(path), { api, requestId, deploymentId }));

    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe(location);
    expect(res.headers.has("ETag")).toBe(false);
    expect(res.headers.has("Cache-Control")).toBe(false);
    expect(requests).toHaveLength(0);
  });

  it("rejects a conflicting country before any redirect or API call", async () => {
    const { api, requests } = fakeApi(() => summaryResponse());

    const res = response(
      await countryPage(get("/countries/FR?country=de"), { api, requestId, deploymentId }),
    );

    expectErrorPage(res, 400);
    expect(res.headers.get("X-Request-Id")).toBe("req-page");
    await expect(res.text()).resolves.toContain(
      "The country query parameter names another country than the page path.",
    );
    expect(requests).toHaveLength(0);
  });

  it.each(["/countries", "/countries/", "/countries/fr/extra", "/countries/fra/"])(
    "answers the 404 page for %s without calling the API",
    async (path) => {
      const { api, requests } = fakeApi(() => summaryResponse());

      const res = response(await countryPage(get(path), { api, requestId, deploymentId }));

      expectErrorPage(res, 404);
      await expect(res.text()).resolves.toContain("Route not found.");
      expect(requests).toHaveLength(0);
    },
  );

  it("answers the API's unknown country as a 404 page with the API request id", async () => {
    const message = "No source covers this country and no identifier carries it.";
    const { api } = fakeApi(() => errorResponse(404, "COUNTRY_NOT_FOUND", message, "req-api"));

    const res = response(
      await countryPage(get("/countries/zz/"), { api, requestId, deploymentId }),
    );

    expectErrorPage(res, 404);
    expect(res.headers.get("X-Request-Id")).toBe("req-api");
    const html = await res.text();
    expect(html).toContain(message);
    expect(html).toContain("Request id: req-api");
  });

  it("never answers 304 on an error, even for a matching If-None-Match", async () => {
    const { api } = fakeApi(() =>
      errorResponse(503, "NO_ACTIVE_DATASET", "No active dataset is available.", "req-api"),
    );

    const res = response(
      await countryPage(get("/countries/fr/", { "If-None-Match": "*" }), {
        api,
        requestId,
        deploymentId,
      }),
    );

    expectErrorPage(res, 503);
  });

  it("drops every success header when the API answered 200 with an invalid payload", async () => {
    const { api } = fakeApi(() => summaryResponse(countrySummary("DE")));

    const res = response(
      await countryPage(get("/countries/fr/", { "If-None-Match": "*" }), {
        api,
        requestId,
        deploymentId,
      }),
    );

    expectErrorPage(res, 502);
    expect(res.headers.get("X-Request-Id")).toBe("req-page");
  });

  it("answers the legacy 500 page, never a 304, when the summary cannot be rendered", async () => {
    // The page checks only the country code; a summary without coverage
    // passes it and breaks the view model.
    const { coverage: _dropped, ...broken } = countrySummary();
    const { api } = fakeApi(() => summaryResponse(broken as never));
    const etag = await pageEtag('"api-1"', new URL(`${ORIGIN}/countries/fr/`), { deploymentId });

    const res = response(
      await countryPage(get("/countries/fr/", { "If-None-Match": etag }), {
        api,
        requestId,
        deploymentId,
      }),
    );

    expectErrorPage(res, 500);
    expect(res.headers.get("X-Request-Id")).toBe("req-page");
    const html = await res.text();
    expect(html).toContain("<title>Something went wrong - Open IDRO Directory</title>");
    expect(html).toContain("Unexpected server failure.");
  });

  it("answers the legacy 500 page when the API client fails unexpectedly", async () => {
    const api = {
      country: () => Promise.reject(new Error("bug")),
    } as unknown as DirectoryApi;

    const res = response(
      await countryPage(get("/countries/fr/"), { api, requestId, deploymentId }),
    );

    expectErrorPage(res, 500);
    await expect(res.text()).resolves.toContain("Unexpected server failure.");
  });

  it("answers the unavailable API with a 503 page", async () => {
    const { api } = fakeApi(() => {
      throw new TypeError("binding failed");
    });

    const res = response(
      await countryPage(get("/countries/fr/"), { api, requestId, deploymentId }),
    );

    expectErrorPage(res, 503);
    await expect(res.text()).resolves.toContain("The directory API is unavailable.");
  });
});
