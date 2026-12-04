import { expect, test, type Locator, type Page } from "@playwright/test";
import { resultRows } from "./support/results.js";

// A light structural audit of every page, read through roles as assistive
// technology reads them: one language, one h1, one banner, main and
// contentinfo landmark, images with a text alternative and named form
// controls. No axe: it is not a dependency of the project.

const PAGES = [
  { path: "/", lang: "en" },
  { path: "/explore/", lang: "en" },
  { path: "/countries/fr/", lang: "en" },
  { path: "/countries/cy/?lang=fr", lang: "fr" },
  { path: "/countries/zz/", lang: "en" },
];

const SEARCH_LABEL = {
  en: "Search operators and identifiers",
  fr: "Rechercher des opérateurs et des identifiants",
};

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

for (const { path, lang } of PAGES) {
  test(`${path} has a language, one h1, its landmarks and image alternatives`, async ({ page }) => {
    await openSettled(page, path);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("contentinfo")).toHaveCount(1);
    expect(await page.getByRole("navigation").count()).toBeGreaterThan(0);
    await expect(page.locator("img:not([alt])")).toHaveCount(0);
  });
}

test("the landing names its search box and its buttons", async ({ page }) => {
  await openSettled(page, "/");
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

test("the explorer names its filters", async ({ page }) => {
  await openSettled(page, "/explore/");
  await expect(page.getByRole("combobox")).toHaveCount(3);
  await expectNamed(page.getByRole("combobox"));
});

test("the explorer names its search box in English and in French", async ({ page }) => {
  await openSettled(page, "/explore/");
  await expect(page.getByRole("textbox", { name: SEARCH_LABEL.en, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "FR", exact: true }).click();
  await expect(page.getByRole("textbox", { name: SEARCH_LABEL.fr, exact: true })).toBeVisible();
});

for (const [path, lang] of [
  ["/countries/fr/", "en"],
  ["/countries/fr/?lang=fr", "fr"],
] as const) {
  test(`${path} names its search box in its language`, async ({ page }) => {
    await openSettled(page, path);
    await expect(
      page.getByRole("textbox", { name: SEARCH_LABEL[lang], exact: true }),
    ).toBeVisible();
  });
}
