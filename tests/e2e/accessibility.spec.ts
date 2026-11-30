import { expect, test, type Locator, type Page } from "@playwright/test";
import { resultRows } from "./support/results.js";
import { ASTRO_ONLY } from "./support/tags.js";

// A light structural audit of every page, read through roles as assistive
// technology reads them: one language, one h1, the page landmarks, images
// with a text alternative and named form controls. No axe: it is not a
// dependency of the project.
//
// Gaps both targets share are left out rather than pinned: the top bar is a
// `nav` with no `banner` landmark outside the landing, the explorer's footer
// sits inside its `main` and so is no `contentinfo` landmark, and the search
// box of the explorer and of a country page has a placeholder but no label.

const PAGES = [
  { path: "/", lang: "en", footer: true },
  { path: "/explore/", lang: "en", footer: false },
  { path: "/countries/fr/", lang: "en", footer: true },
  { path: "/countries/cy/?lang=fr", lang: "fr", footer: true },
];

/** Opens `path` once its scripts have rendered, explorer rows included. */
async function openSettled(page: Page, path: string) {
  await page.goto(path);
  if (path === "/explore/" || path === "/countries/fr/") {
    await expect(resultRows(page).first()).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
}

async function expectNamed(controls: Locator) {
  const count = await controls.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    await expect(controls.nth(index)).toHaveAccessibleName(/\S/);
  }
}

for (const { path, lang, footer } of PAGES) {
  test(`${path} has a language, one h1, its landmarks and image alternatives`, async ({ page }) => {
    await openSettled(page, path);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("main")).toHaveCount(1);
    if (footer) await expect(page.getByRole("contentinfo")).toHaveCount(1);
    expect(await page.getByRole("navigation").count()).toBeGreaterThan(0);
    await expect(page.locator("img:not([alt])")).toHaveCount(0);
  });
}

test("the landing names its search box and its buttons", async ({ page }) => {
  await openSettled(page, "/");
  await expect(page.getByRole("banner")).toHaveCount(1);
  await expectNamed(page.getByRole("textbox"));
  await expectNamed(page.getByRole("button"));
});

test("a country page names its filters and its buttons", async ({ page }) => {
  await openSettled(page, "/countries/fr/");
  await expect(page.getByRole("combobox")).toHaveCount(2);
  await expectNamed(page.getByRole("combobox"));
  await expectNamed(page.getByRole("button"));
});

test("the explorer names its buttons", async ({ page }) => {
  await openSettled(page, "/explore/");
  await expectNamed(page.getByRole("button"));
});

// Astro only: the frozen legacy explorer leaves its three filters unnamed.
test("the explorer names its filters", { tag: ASTRO_ONLY }, async ({ page }) => {
  await openSettled(page, "/explore/");
  await expect(page.getByRole("combobox")).toHaveCount(3);
  await expectNamed(page.getByRole("combobox"));
});
