import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// The HTTP contract of the whole site, read without a browser and asserted
// identically on both targets: content types, redirects, the dataset
// release header and the 404 of an unknown path. The one exception is the
// origin of the canonical URL, exact on Astro only (see its test). Cache headers are left to
// country-http.spec.ts and to the caching decision of #143 (D1).

/** `/api/v1/*` and the country pages name the dataset they answer from. */
const DATASET_RELEASE = /^\d{14}-[0-9a-f]+$/;

async function expectContentType(request: APIRequestContext, path: string, type: RegExp) {
  const response = await request.get(path, { maxRedirects: 0 });
  expect(response.status(), path).toBe(200);
  expect(response.headers()["content-type"], path).toMatch(type);
}

test("every page and static asset answers 200 with its content type", async ({ request }) => {
  const html = /^text\/html; charset=utf-8$/i;
  for (const path of ["/", "/explore/", "/countries/fr/", "/countries/cy/?lang=fr", "/docs"]) {
    await expectContentType(request, path, html);
  }
  await expectContentType(request, "/styles.css", /^text\/css\b/i);
  await expectContentType(request, "/assets/logo.png", /^image\/png$/i);
  await expectContentType(request, "/assets/favicon.png", /^image\/png$/i);
  await expectContentType(request, "/openapi.json", /^application\/json\b/i);
  await expectContentType(request, "/api/v1/health", /^application\/json\b/i);
});

test("the country page and the API name the same dataset release", async ({ request }) => {
  const page = await request.get("/countries/fr/");
  const health = await request.get("/api/v1/health");
  const release = page.headers()["x-dataset-release"];
  expect(release).toMatch(DATASET_RELEASE);
  expect(health.headers()["x-dataset-release"]).toBe(release);
});

for (const [path, location] of [
  ["/explore", "/explore/"],
  ["/explore/index.html", "/explore/"],
  ["/index.html", "/"],
] as const) {
  test(`${path} redirects to ${location}`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers()["location"]).toBe(location);
  });
}

for (const [path, location] of [
  ["/countries/fr/?country=FR", "/countries/fr/"],
  ["/countries/fr?country=fr&lang=fr", "/countries/fr/?lang=fr"],
  ["/countries/FR/?lang=fr&q=x", "/countries/fr/?lang=fr&q=x"],
] as const) {
  test(`${path} redirects permanently to ${location}`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    expect(response.headers()["location"]).toBe(location);
  });
}

test("an unknown path is a 404", async ({ request }) => {
  for (const path of ["/no-such-page", "/no-such-page/", "/favicon.ico"]) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
  }
});

for (const [path, title, description] of [
  [
    "/",
    "Open IDRO Directory",
    "Open directory for European e-mobility identifiers aggregated from official IDRO registries.",
  ],
  [
    "/explore/",
    "Explorer - Open IDRO Directory",
    "Search, filter and trace e-mobility identifiers back to official IDRO sources.",
  ],
] as const) {
  test(`${path} carries its title, description and favicon`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", description);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/assets/favicon.png");
    await expect(page.locator('link[rel="stylesheet"][href="/styles.css"]')).toHaveCount(1);
  });
}

/** The `href` of the head link matching `selector`, parsed. */
async function headLinkUrl(page: Page, selector: string) {
  const href = await page.locator(selector).getAttribute("href");
  expect(href, selector).not.toBeNull();
  return new URL(href!);
}

// The canonical URL and its alternates name the production host on both
// targets, never the origin the test reaches. Astro builds them on the fixed
// published origin. Legacy builds them on the request origin, which wrangler
// dev rewrites to the route host over plain http (`http://idro.juherr.dev`):
// only the hostname is asserted there.
test("an English country page carries its canonical URL, alternates and Open Graph", async ({
  page,
}, testInfo) => {
  await page.goto("/countries/fr/");
  await expect(page).toHaveTitle("France (FR) - Open IDRO Directory");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const canonicalUrl = await headLinkUrl(page, 'link[rel="canonical"]');
  const canonical = canonicalUrl.href;
  expect(canonicalUrl.hostname).toBe("idro.juherr.dev");
  if (testInfo.project.name === "astro") {
    expect(canonicalUrl.origin).toBe("https://idro.juherr.dev");
  }
  expect(canonicalUrl.pathname + canonicalUrl.search).toBe("/countries/fr/");

  for (const [hreflang, lang] of [
    ["en", null],
    ["fr", "fr"],
    ["x-default", null],
  ] as const) {
    const alternate = await headLinkUrl(page, `link[rel="alternate"][hreflang="${hreflang}"]`);
    expect(alternate.origin, hreflang).toBe(canonicalUrl.origin);
    expect(alternate.pathname, hreflang).toBe(canonicalUrl.pathname);
    expect(alternate.searchParams.get("lang"), hreflang).toBe(lang);
    const withoutLang = new URL(alternate);
    withoutLang.searchParams.delete("lang");
    expect(withoutLang.href, hreflang).toBe(canonical);
  }
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", canonical);
  await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "en_GB");
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    "France (FR) - Open IDRO Directory",
  );
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
    "href",
    canonical,
  );
});

interface SourceList {
  data: { items: Array<{ registry: { jurisdictions: string[] } }> };
}

/** The internal links of `page`, as paths: production-origin links count as internal. */
async function internalPaths(page: Page, origin: string) {
  const hrefs = await page
    .locator("a[href]")
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
  return hrefs.flatMap((href) => {
    const url = new URL(href);
    const internal = url.origin === origin || url.hostname === "idro.juherr.dev";
    return internal ? [url.pathname + url.search] : [];
  });
}

// Every internal link of the pages resolves. Country pages exist for the
// countries the served dataset knows; the landing's popular chips are
// hard-coded and name Belgium, which the fixture has no source for: that
// one link, and only it, is checked against the fixture rather than fetched.
test("every internal link of the pages resolves", async ({ page, request, baseURL }) => {
  const origin = new URL(baseURL ?? "").origin;
  const sources = (await (await request.get("/api/v1/sources")).json()) as SourceList;
  const served = new Set(
    sources.data.items.flatMap((source) =>
      source.registry.jurisdictions.map((code) => code.toLowerCase()),
    ),
  );

  const paths = new Set<string>();
  for (const path of ["/", "/explore/", "/countries/fr/", "/countries/cy/?lang=fr"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    for (const link of await internalPaths(page, origin)) paths.add(link);
  }
  expect(paths.size).toBeGreaterThan(10);

  const unserved = new Set<string>();
  const failures: string[] = [];
  for (const path of paths) {
    const country = /^\/countries\/([a-z]{2})\/(?:\?|$)/.exec(path)?.[1];
    if (country && !served.has(country)) {
      unserved.add(country);
      continue;
    }
    const response = await request.get(path);
    if (response.status() !== 200) failures.push(`${response.status()} ${path}`);
  }
  expect(failures).toEqual([]);
  expect([...unserved]).toEqual(["be"]);
});
