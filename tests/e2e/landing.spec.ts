import { expect, test, type Page } from "@playwright/test";
import { E2E_DATASET_OPTIONS, e2eRegistryRecords } from "./fixtures/dataset.js";

const ENGLISH_TITLE = "Every e-mobility identifier in Europe, in one place.";
const FRENCH_TITLE = "Tous les identifiants e-mobilité d'Europe, au même endroit.";
/** The party count of the landing's built-in statistics, formatted in English. */
const FALLBACK_PARTIES = "5,817";
/**
 * The party count of the fixture, formatted in English: the parties are
 * the records grouped by country and party id, whatever their roles.
 */
const FIXTURE_PARTIES = new Set(
  e2eRegistryRecords(E2E_DATASET_OPTIONS).map(
    (record) => `${record.countryCode}*${record.partyId}`,
  ),
).size.toLocaleString("en-US");

function isStatsRequest(url: URL) {
  return url.pathname === "/api/v1/stats";
}

// The country grid: the links of the section under the "Browse by country"
// heading, in either language.
function countryLink(page: Page, name: string) {
  return page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: /^(Browse by country|Parcourir par pays)$/ }),
    })
    .getByRole("link", { name: new RegExp(`\\b${name}\\b`) });
}

test("landing language switch persists across a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ENGLISH_TITLE);

  await page.getByRole("button", { name: "FR", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(FRENCH_TITLE);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(FRENCH_TITLE);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
});

test("landing country cards link to the country pages in the page language", async ({ page }) => {
  await page.goto("/");
  await expect(countryLink(page, "France")).toHaveAttribute("href", "/countries/fr/");
  await expect(countryLink(page, "Germany")).toHaveAttribute("href", "/countries/de/");

  await page.getByRole("button", { name: "FR", exact: true }).click();
  await expect(countryLink(page, "France")).toHaveAttribute("href", "/countries/fr/?lang=fr");
  await expect(countryLink(page, "Allemagne")).toHaveAttribute("href", "/countries/de/?lang=fr");
});

test("landing replaces the built-in statistics with the live ones", async ({ page }) => {
  await page.goto("/");

  // The metric next to its label: the fixture's CPO count is the same number.
  const partiesMetric = page.getByText("Operators & organizations", { exact: true }).locator("..");
  await expect(partiesMetric.getByText(FIXTURE_PARTIES, { exact: true })).toBeVisible();
  await expect(page.getByText(FALLBACK_PARTIES, { exact: true })).toHaveCount(0);
});

// A line break between these inline elements renders as a space: the
// visible text keeps it.
test("landing keeps the spaces between inline elements", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByText(/· updated/)).toHaveText(/^· updated\s+\S/);
  await expect(page.getByText("available via the API /api/v1 →")).toBeVisible();
});

test("landing keeps the built-in statistics when the stats request fails", async ({ page }) => {
  await page.route(
    (url) => isStatsRequest(url),
    (route) => route.fulfill({ status: 500, json: { error: { code: "INTERNAL_ERROR" } } }),
  );
  const failed = page.waitForResponse((response) => isStatsRequest(new URL(response.url())));

  await page.goto("/");
  expect((await failed).status()).toBe(500);

  await expect(page.getByText(FALLBACK_PARTIES, { exact: true })).toBeVisible();
});
