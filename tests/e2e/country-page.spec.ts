import { expect, test, type Page } from "@playwright/test";
import { E2E_FIXTURE } from "./fixtures/dataset.js";
import { resultRow, resultRows, search } from "./support/results.js";
import { ASTRO_ONLY } from "./support/tags.js";

// The language link is absolute, on the canonical production origin: follow
// its path on the site under test instead of leaving it.
async function followLanguageLink(page: Page, name: string) {
  const href = await page.getByRole("link", { name }).getAttribute("href");
  const target = new URL(href ?? "", page.url());
  await page.goto(target.pathname + target.search);
}

// The value of one fact of a source card: the description that follows its
// term in the card's description list, whatever the markup classes.
function sourceFact(page: Page, sourceName: string, term: string) {
  return page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: sourceName, exact: true }) })
    .locator(`xpath=.//dt[normalize-space()="${term}"]/following-sibling::dd[1]`);
}

test("country search on /countries/fr/ stays in France", async ({ page }) => {
  await page.goto("/countries/fr/");
  await expect(page.getByRole("heading", { name: "Search identifiers" })).toBeVisible();
  await expect(sourceFact(page, "AFIREV", "Freshness")).toHaveText("Current");
  await expect(resultRows(page, "FR")).toHaveCount(25);

  await search(page, E2E_FIXTURE.sharedName);
  await expect(resultRow(page, "Shared Mobility France")).toBeVisible();
  await expect(resultRows(page)).toHaveCount(1);
  await expect(resultRow(page, "Shared Mobility Germany")).toHaveCount(0);
  await expect(page).toHaveURL(/\/countries\/fr\/\?q=Shared\+Mobility$/);

  // A German identifier is not searched: the page points to its country.
  await search(page, "DE*SHR");
  await expect(page.getByRole("status")).toHaveText("DESHR belongs to Germany.");
  await expect(resultRows(page)).toHaveCount(0);
});

test("country page language switch keeps French across a reload and a search", async ({ page }) => {
  await page.goto("/countries/fr/");
  await expect(page.getByRole("heading", { name: "Search identifiers" })).toBeVisible();

  await followLanguageLink(page, "Lire en français");
  await expect(page).toHaveURL(/\/countries\/fr\/\?lang=fr$/);
  const searchTitle = page.getByRole("heading", { name: "Rechercher des identifiants" });
  await expect(searchTitle).toBeVisible();
  await page.reload();
  await expect(searchTitle).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(sourceFact(page, "AFIREV", "Fraîcheur")).toHaveText("À jour");

  await search(page, E2E_FIXTURE.sharedName);
  await expect(resultRow(page, "Shared Mobility France")).toBeVisible();
  await expect(page).toHaveURL(/\/countries\/fr\/\?lang=fr&q=Shared\+Mobility$/);
  await page.reload();
  await expect(searchTitle).toBeVisible();
  await expect(resultRow(page, "Shared Mobility France")).toContainText("Actif");

  await followLanguageLink(page, "Read in English");
  await expect(page.getByRole("heading", { name: "Search identifiers" })).toBeVisible();
});

test("a country without published identifiers shows the empty state", async ({ page }) => {
  await page.goto("/countries/cy/");
  await expect(page.getByRole("heading", { name: "No published identifiers" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Search identifiers" })).toHaveCount(0);

  // The page keeps its own navigation wording and its long disclaimer.
  const nav = page.getByRole("navigation");
  for (const name of ["Explorer", "Countries", "Trust", "API"]) {
    await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("contentinfo")).toContainText(
    "Consumers must refer to the originating IDRO for legal, contractual, or operational verification.",
  );
});

// The raw markup of a country page, read as the legacy unit tests read it.
test("a country page carries its SEO head and loads no script but its JSON-LD", async ({
  page,
  request,
}) => {
  const response = await request.get("/countries/cy/?lang=fr");
  expect(response.status()).toBe(200);
  const html = await response.text();
  // Each URL starts with the request origin, which wrangler dev may rewrite
  // to the production host: read it from the canonical link.
  const canonical = attributeOf(html, "link", 'rel="canonical"', "href") ?? "";
  const origin = canonical.match(/^(https?:\/\/[^/]+)\/countries\/cy\/\?lang=fr$/)?.[1];
  expect(origin, canonical).toBeDefined();
  const french = `${origin}/countries/cy/?lang=fr`;
  const english = `${origin}/countries/cy/`;

  expect(html).toMatch(/<html\b[^>]*\blang="fr"/);
  expect(html.match(/<script\b[^>]*>/gi)).toEqual(['<script type="application/ld+json">']);
  expect(alternatesOf(html)).toEqual([
    ["en", english],
    ["fr", french],
    ["x-default", english],
  ]);
  const description = attributeOf(html, "meta", 'name="description"', "content");
  expect(description).toContain("Chypre dans Open IDRO Directory");
  for (const [property, content] of [
    ["og:type", "website"],
    ["og:site_name", "Open IDRO Directory"],
    ["og:title", "Chypre (CY) - Open IDRO Directory"],
    ["og:description", description],
    ["og:url", french],
    ["og:locale", "fr_FR"],
    ["og:locale:alternate", "en_GB"],
  ]) {
    expect(attributeOf(html, "meta", `property="${property}"`, "content")).toBe(content);
  }
  const jsonLd = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  expect(JSON.parse(jsonLd ?? "")).toEqual({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Accueil", item: `${origin}/` },
      { "@type": "ListItem", position: 2, name: "Pays", item: `${origin}/#pays` },
      { "@type": "ListItem", position: 3, name: "Chypre", item: french },
    ],
  });

  // Text is escaped once, lists are joined without separators.
  expect(html).toMatch(/class="trust-card country-empty"/);
  expect(html).not.toMatch(/&amp;(#|lt;|gt;|quot;|amp;)/);
  expect(html).not.toMatch(/<\/(li|article|section)>,/);

  await page.goto("/countries/cy/?lang=fr");
  await expect(page.getByRole("contentinfo")).toContainText("projet d'agrégation indépendant");
  const other = page.getByRole("link", { name: "Read in English" });
  await expect(other).toHaveAttribute("hreflang", "en");
  await expect(other).toHaveAttribute("lang", "en");
  await expect(other).toHaveAttribute("href", english);
});

// The search of a country page has no country filter: the scope is fixed.
test("a country page search offers no country filter", async ({ page }) => {
  await page.goto("/countries/fr/");
  const form = page.locator("#explore-form");
  await expect(form.getByRole("textbox")).toBeVisible();
  await expect(form.getByRole("combobox")).toHaveCount(2);
  await expect(page.locator("#country")).toHaveCount(0);
});

// The legacy country pages load no web font, unlike the landing page.
test("country pages and their error page load no web font", async ({ request }) => {
  for (const path of ["/countries/fr/", "/countries/cy/?lang=fr", "/countries/zz/"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain("/styles.css");
    expect(html, path).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  }
});

// The legacy page has its own hidden search section instead.
test(
  "only a country with published identifiers mounts the explorer, scoped to it",
  { tag: ASTRO_ONLY },
  async ({ request }) => {
    const published = await (await request.get("/countries/fr/?lang=fr")).text();
    expect(published).toMatch(
      /<section\b(?=[^>]*\bdata-explorer\b)(?=[^>]*data-explorer-scope="country")(?=[^>]*data-explorer-country="FR")(?=[^>]*data-explorer-lang="fr")[^>]*>/,
    );
    expect(await (await request.get("/countries/cy/")).text()).not.toContain("data-explorer");
  },
);

/** The `attribute` of the first `tag` element whose markup contains `marker`. */
function attributeOf(html: string, tag: string, marker: string, attribute: string) {
  const element = (html.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) ?? []).find((candidate) =>
    candidate.includes(marker),
  );
  return element?.match(new RegExp(`\\b${attribute}="([^"]*)"`))?.[1] ?? null;
}

/** The `hreflang` alternates of the page, as `[hreflang, href]` pairs, in document order. */
function alternatesOf(html: string) {
  return (html.match(/<link\b[^>]*rel="alternate"[^>]*>/gi) ?? []).map((link) => [
    link.match(/hreflang="([^"]*)"/)?.[1],
    link.match(/href="([^"]*)"/)?.[1],
  ]);
}
