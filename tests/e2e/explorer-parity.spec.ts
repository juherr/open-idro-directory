import { expect, test, type Page } from "@playwright/test";
import { E2E_FIXTURE } from "./fixtures/dataset.js";
import { tabTo } from "./support/keyboard.js";
import { resultRow, resultRows, search } from "./support/results.js";

// Explorer behaviour first pinned on both the legacy and the Astro site
// before the cutover: URL state, identifier resolution,
// the loading, empty and failed states, the browser-language default and
// the keyboard path through a search.

function isPartyList(url: URL) {
  return url.pathname === "/api/v1/parties";
}

function detailPanel(page: Page) {
  return page.getByRole("complementary", { name: "Party details" });
}

test("the landing search opens the explorer on its query", async ({ page }) => {
  await page.goto("/");
  const box = page.getByRole("textbox");
  await box.fill("Revoked");
  await box.press("Enter");

  await expect(page).toHaveURL(/\/explore\/\?q=Revoked$/);
  await expect(resultRows(page)).toHaveCount(1);
  await expect(resultRow(page, "Revoked Charge France")).toBeVisible();
});

test("the explorer restores its query from the URL", async ({ page }) => {
  await page.goto(`/explore/?q=${encodeURIComponent(E2E_FIXTURE.secondQuery)}`);
  await expect(page.getByRole("textbox")).toHaveValue(E2E_FIXTURE.secondQuery);
  await expect(resultRows(page)).toHaveCount(1);
  await expect(resultRow(page, "Beta Recharge")).toBeVisible();
});

test("the explorer scoped to a country lists that country only", async ({ page }) => {
  await page.goto("/explore/?country=DE");
  await expect(resultRows(page)).toHaveCount(2);
  await expect(resultRows(page, "DE")).toHaveCount(2);
  await expect(page.getByRole("combobox").first()).toHaveValue("DE");
  await expect(page.getByText("2 operators shown")).toBeVisible();
});

test("an identifier query is resolved and opens its provenance", async ({ page }) => {
  await page.goto("/explore/?q=FR*RVK");
  await expect(page.getByText("Identifier resolved", { exact: true })).toBeVisible();
  await expect(page.getByText("FRRVK", { exact: true })).toBeVisible();
  await expect(resultRows(page)).toHaveCount(1);

  await page.getByRole("button", { name: /View provenance/ }).click();
  const panel = detailPanel(page);
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Revoked Charge France");
  await expect(panel).toContainText("Official assignment");
});

test("a search without match shows the empty state", async ({ page }) => {
  await page.goto("/explore/");
  await expect(resultRows(page)).toHaveCount(25);

  await search(page, "zzqqxx");
  await expect(page.getByText("No results", { exact: true })).toBeVisible();
  await expect(page.getByText("Adjust your search or filters.")).toBeVisible();
  await expect(page.getByText("0 operators shown")).toBeVisible();
  await expect(resultRows(page)).toHaveCount(0);
});

test("the explorer shows its loading state until the parties arrive", async ({ page }) => {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => isPartyList(url),
    (route) => released.then(() => route.continue()),
  );

  await page.goto("/explore/");
  // The detail panel has a loading line of its own, hidden with the panel.
  const loading = page.getByRole("region", { name: "Search results" }).getByText("Loading...");
  await expect(loading).toBeVisible();
  await expect(resultRows(page)).toHaveCount(0);

  release();
  await expect(resultRows(page)).toHaveCount(25);
  await expect(loading).toBeHidden();
});

// Neither target tells a failed request from an empty result: the scenario
// pins that the explorer survives the failure, not how it words it.
test("the explorer recovers from a failed search", async ({ page }) => {
  let failures = 1;
  await page.route(
    (url) => isPartyList(url),
    (route) => {
      if (failures-- > 0) {
        return route.fulfill({ status: 500, json: { error: { code: "INTERNAL_ERROR" } } });
      }
      return route.continue();
    },
  );

  await page.goto("/explore/");
  await expect(page.getByText("0 operators shown")).toBeVisible();
  await expect(resultRows(page)).toHaveCount(0);

  await search(page, "Revoked");
  await expect(resultRows(page)).toHaveCount(1);
});

test.describe("with a French browser", () => {
  test.use({ locale: "fr-FR" });

  test("the explorer and the landing start in French", async ({ page }) => {
    await page.goto("/explore/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Explorateur de données");
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await expect(page.getByText("25 opérateurs affichés")).toBeVisible();

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Tous les identifiants e-mobilité d'Europe, au même endroit.",
    );
  });
});

test("the keyboard alone searches, opens a detail and closes it", async ({ page }) => {
  await page.goto("/explore/");
  await expect(resultRows(page)).toHaveCount(25);

  const box = page.getByRole("textbox");
  await tabTo(page, box);
  await page.keyboard.type("Revoked");
  await page.keyboard.press("Enter");
  await expect(resultRows(page)).toHaveCount(1);
  await expect(box).toBeFocused();

  const row = resultRow(page, "Revoked Charge France");
  await tabTo(page, row);
  await page.keyboard.press("Enter");
  const panel = detailPanel(page);
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Revoked Charge France");

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});
