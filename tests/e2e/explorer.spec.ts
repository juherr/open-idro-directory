import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { E2E_FIXTURE } from "./fixtures/dataset.js";
import { resultRow, resultRows, search } from "./support/results.js";
import { ASTRO_ONLY } from "./support/tags.js";

const totalParties = E2E_FIXTURE.voltlineCount + 5;

function isPartySearch(url: URL, query: string) {
  return url.pathname === "/api/v1/parties" && url.searchParams.get("q") === query;
}

/** The observations of a party: the detail panel reads them, the role enrichment does not. */
function isObservations(url: URL, countryCode: string, partyId: string) {
  return url.pathname === `/api/v1/parties/${countryCode}/${partyId}/observations`;
}

/** A party read on its own: the role enrichment of a row, or the detail panel. */
function isPartyRead(url: URL) {
  return /^\/api\/v1\/parties\/[A-Z]{2}\/[A-Z0-9]{3}$/.test(url.pathname);
}

function detailPanel(page: Page) {
  return page.getByRole("complementary", { name: "Party details" });
}

/** Presses Tab until `target` has the focus, as a keyboard user would. */
async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 20; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("explorer lists parties, loads the next page and opens the detail panel", async ({ page }) => {
  await page.goto("/explore/");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Data explorer");
  await expect(resultRows(page)).toHaveCount(25);
  await expect(page.getByText("25 operators shown")).toBeVisible();
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(resultRows(page)).toHaveCount(totalParties);
  await expect(page.getByText(`${totalParties} operators shown`)).toBeVisible();
  await expect(resultRow(page, "Voltline 01")).toContainText("Active");

  await search(page, "Revoked");
  await expect(resultRows(page)).toHaveCount(1);
  await resultRow(page, "Revoked Charge France").click();

  const panel = page.getByRole("complementary", { name: "Party details" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Revoked Charge France");
  await expect(panel).toContainText("FR-RVK");
  await expect(panel).toContainText("Revoked");
  await expect(panel).toContainText("Revoked Charge France SAS");
  await expect(panel.getByRole("link", { name: "France" })).toBeVisible();
  await expect(panel).toContainText("AFIREV");
  await expect(panel).toContainText("Official assignment");
  await expect(panel.getByRole("link", { name: /View official source/ })).toHaveAttribute(
    "href",
    "https://registry.example.org/fr-afirev",
  );

  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toBeHidden();
});

test("explorer keeps the latest query when an earlier response arrives late", async ({
  page,
}, testInfo) => {
  const { firstQuery, secondQuery } = E2E_FIXTURE;
  // The first query's response is held until the second query has rendered.
  let releaseFirst = () => {};
  const firstReleased = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  await page.route(
    (url) => isPartySearch(url, firstQuery),
    async (route) => {
      await firstReleased;
      const continued = route.continue();
      // The Astro explorer aborts a superseded request: it cannot be
      // continued. The legacy one reads it, so its error stays a failure.
      await (testInfo.project.name === "astro" ? continued.catch(() => {}) : continued);
    },
  );

  await page.goto("/explore/");
  await expect(resultRows(page)).toHaveCount(25);

  const firstRequest = page.waitForRequest((request: Request) =>
    isPartySearch(new URL(request.url()), firstQuery),
  );
  await search(page, firstQuery);
  await firstRequest;
  // The late response is read in full (legacy), or the request is aborted
  // by the second query (Astro): listened to before that query starts.
  const firstSettled = new Promise<void>((resolve) => {
    const settle = (request: Request) => {
      if (isPartySearch(new URL(request.url()), firstQuery)) resolve();
    };
    page.on("requestfinished", settle);
    page.on("requestfailed", settle);
  });
  await search(page, secondQuery);
  await expect(resultRow(page, "Beta Recharge")).toBeVisible();

  releaseFirst();
  await firstSettled;
  // Lets the page parse and handle the late response before asserting.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));

  await expect(resultRows(page)).toHaveCount(1);
  await expect(resultRow(page, "Beta Recharge")).toBeVisible();
  await expect(resultRow(page, "Alpha Laden")).toHaveCount(0);
  await expect(page.getByText("1 operators shown")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("q")).toBe(secondQuery);
});

test("explorer language switch persists across a reload", async ({ page }) => {
  const title = page.getByRole("heading", { level: 1 });
  await page.goto("/explore/");
  await expect(title).toHaveText("Data explorer");

  await page.getByRole("button", { name: "FR", exact: true }).click();
  await expect(title).toHaveText("Explorateur de données");
  await expect(page.getByRole("button", { name: "Rechercher" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await page.reload();
  await expect(title).toHaveText("Explorateur de données");
  await expect(page.getByText("25 opérateurs affichés")).toBeVisible();

  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(title).toHaveText("Data explorer");
  await page.reload();
  await expect(title).toHaveText("Data explorer");
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible();
});

// Astro only: the legacy openDetail has no stale guard, so a late response
// of a party closed since overwrites the panel of the party opened after it.
test(
  "explorer detail keeps the latest party when an earlier response arrives late",
  { tag: ASTRO_ONLY },
  async ({ page }) => {
    // The first party's observations are held until the second party has
    // rendered. Closing the panel aborts the request, so the held route may
    // no longer be continued: that error is the abort, not a failure.
    let releaseFirst = () => {};
    const firstReleased = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstHandled: Promise<void> = Promise.resolve();
    await page.route(
      (url) => isObservations(url, "FR", "RVK"),
      (route) => {
        firstHandled = firstReleased.then(() => route.continue()).catch(() => {});
        return firstHandled;
      },
    );
    const panel = detailPanel(page);
    const title = panel.getByRole("heading", { level: 2 });

    await page.goto("/explore/");
    await search(page, "Revoked");
    await expect(resultRows(page)).toHaveCount(1);
    const firstRequest = page.waitForRequest((request: Request) =>
      isObservations(new URL(request.url()), "FR", "RVK"),
    );
    await resultRow(page, "Revoked Charge France").click();
    await firstRequest;
    // Closing the panel aborts the held request: listened to before Escape.
    const firstAborted = page.waitForEvent("requestfailed", (request: Request) =>
      isObservations(new URL(request.url()), "FR", "RVK"),
    );
    await page.keyboard.press("Escape");
    await firstAborted;
    await expect(panel).toBeHidden();

    await search(page, "Beta Recharge");
    await expect(resultRows(page)).toHaveCount(1);
    await resultRow(page, "Beta Recharge").click();
    await expect(title).toHaveText("Beta Recharge");

    releaseFirst();
    await firstHandled;

    await expect(title).toHaveText("Beta Recharge");
    await expect(panel).toContainText("FR-BET");
  },
);

// Astro only: the legacy panel neither takes the focus nor gives it back.
test(
  "explorer detail returns the focus to its row after Escape",
  { tag: ASTRO_ONLY },
  async ({ page }) => {
    await page.goto("/explore/");
    await search(page, "Revoked");
    const row = resultRow(page, "Revoked Charge France");
    await row.click();

    const panel = detailPanel(page);
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Revoked Charge France");
    await expect(panel.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Escape");

    await expect(panel).toBeHidden();
    await expect(row).toBeFocused();
  },
);

// Astro only: the legacy rewrites the rows and drops the focus to the body.
test(
  "explorer keeps the focus on its row when the roles arrive",
  { tag: ASTRO_ONLY },
  async ({ page }) => {
    // The role enrichment is held until a row has the keyboard focus.
    let releaseRoles = () => {};
    const rolesReleased = new Promise<void>((resolve) => {
      releaseRoles = resolve;
    });
    await page.route(
      (url) => isPartyRead(url),
      (route) => rolesReleased.then(() => route.continue()).catch(() => {}),
    );

    await page.goto("/explore/");
    await expect(resultRows(page)).toHaveCount(25);
    const first = resultRows(page).first();
    const firstId = /^[A-Z]{2}-[A-Z0-9]{3}/.exec((await first.textContent())?.trim() ?? "")?.[0];
    expect(firstId).toBeTruthy();
    const row = resultRows(page).filter({ hasText: firstId! });
    const withoutRoles = (await row.textContent()) ?? "";
    await tabTo(page, row);

    releaseRoles();
    await expect(row).not.toHaveText(withoutRoles);

    await expect(row).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(resultRows(page).nth(1)).toBeFocused();
  },
);

// Astro only: it relies on the focus moves of the panel, which the legacy lacks.
test(
  "explorer searches, opens and closes a detail with the keyboard only",
  { tag: ASTRO_ONLY },
  async ({ page }) => {
    await page.goto("/explore/");
    await expect(resultRows(page)).toHaveCount(25);

    await tabTo(page, page.getByRole("textbox"));
    await page.keyboard.type("Revoked");
    await page.keyboard.press("Enter");
    await expect(resultRows(page)).toHaveCount(1);

    const row = resultRow(page, "Revoked Charge France");
    await tabTo(page, row);
    await page.keyboard.press("Enter");
    const panel = detailPanel(page);
    await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Revoked Charge France");
    const close = panel.getByRole("button", { name: "Close" });
    await expect(close).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(panel).toBeHidden();
    await expect(row).toBeFocused();
  },
);
