import { expect, test, type APIResponse } from "@playwright/test";

// The HTTP contract of the country pages, asserted identically on both
// targets: statuses, redirects and cache headers, read without a browser.
// Only the cache policy differs: the Astro pages are revalidated on every use
// (ADR 0001, Cache), the legacy ones keep their hour of freshness.

const PAGE_CACHE_CONTROL: Record<string, string> = {
  legacy: "public, max-age=3600, stale-while-revalidate=86400",
  astro: "public, max-age=0, must-revalidate",
};

// The entity tag of a 200, which the page must carry to be revalidated.
function entityTag(response: APIResponse): string {
  const etag = response.headers()["etag"];
  expect(etag).toMatch(/^(?:W\/)?"[^"]+"$/);
  return etag ?? "";
}

function expectErrorPage(response: APIResponse, status: number) {
  expect(response.status()).toBe(status);
  const headers = response.headers();
  expect(headers["content-type"]).toContain("text/html");
  expect(headers["cache-control"]).toBe("no-store");
  expect(headers["etag"]).toBeUndefined();
}

test("a country page is cacheable and revalidates with a 304", async ({ request }, testInfo) => {
  const page = await request.get("/countries/fr/");
  expect(page.status()).toBe(200);
  expect(page.headers()["content-type"]).toContain("text/html");
  expect(page.headers()["cache-control"]).toBe(PAGE_CACHE_CONTROL[testInfo.project.name]);
  const etag = entityTag(page);

  const revalidated = await request.get("/countries/fr/", {
    headers: { "If-None-Match": etag },
  });
  expect(revalidated.status()).toBe(304);
  expect(await revalidated.body()).toHaveLength(0);
});

test("the English and French country pages have distinct ETags", async ({ request }) => {
  const english = await request.get("/countries/fr/");
  const french = await request.get("/countries/fr/?lang=fr");
  expect(english.status()).toBe(200);
  expect(french.status()).toBe(200);
  const englishEtag = entityTag(english);
  expect(entityTag(french)).not.toBe(englishEtag);

  // The English ETag does not revalidate the French page.
  const crossed = await request.get("/countries/fr/?lang=fr", {
    headers: { "If-None-Match": englishEtag },
  });
  expect(crossed.status()).toBe(200);
});

for (const path of ["/countries/FR", "/countries/fr"]) {
  test(`${path} redirects permanently to the canonical page`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    expect(response.headers()["location"]).toBe("/countries/fr/");
  });
}

test("a country parameter that contradicts the path is a 400 page", async ({ request }) => {
  expectErrorPage(await request.get("/countries/fr/?country=de", { maxRedirects: 0 }), 400);
});

for (const path of ["/countries/zz/", "/countries/fr/extra", "/countries/", "/countries"]) {
  test(`${path} is a 404 page that is never stored`, async ({ request }) => {
    expectErrorPage(await request.get(path, { maxRedirects: 0 }), 404);
  });
}

test("an error page never answers a 304, even to If-None-Match: *", async ({ request }) => {
  const response = await request.get("/countries/zz/", {
    headers: { "If-None-Match": "*" },
    maxRedirects: 0,
  });
  expectErrorPage(response, 404);
});
