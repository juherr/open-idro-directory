// TEMPORARY until #144 removes the legacy frontend of apps/api: the web app
// must show the legacy pages' wording, so every string of src/i18n/shared.ts
// and src/explorer/copy.ts is compared with its legacy counterpart. This test
// is the only place of apps/web allowed to import from apps/api; delete it
// with the legacy pages.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

import { authorityLevelLabel, observationTypeLabel } from "../../../api/public/explorer-core.js";
import { EXPLORER_COPY as LEGACY_EXPLORER_COPY } from "../../../api/public/explorer-copy.js";
import { COUNTRY_PAGE_COPY } from "../../../api/src/http/pages/country-page-copy.ts";
import { EXPLORER_CONSTANTS, EXPLORER_COPY, explorerCopy } from "../../src/explorer/copy.ts";
import type { Lang } from "../../src/i18n/lang.ts";
import { COUNTRY_CODES, SHARED_COPY } from "../../src/i18n/shared.ts";

// shared.js is a classic browser script: run it in a sandbox with the few
// globals it reads at load time, as apps/api/tests/shared-script.test.ts does.
const source = readFileSync(new URL("../../../api/public/shared.js", import.meta.url), "utf8");
const sandbox: Record<string, unknown> = {
  window: { location: { origin: "https://example.test" } },
  localStorage: { getItem: () => null, setItem: () => undefined },
  navigator: { languages: ["en"], language: "en" },
};
runInNewContext(`${source}\nthis.exports = { COUNTRY_NAMES, statusLabel, roleBadge };`, sandbox);
const legacy = sandbox.exports as {
  COUNTRY_NAMES: Record<Lang, Record<string, string>>;
  statusLabel: (status: string, lang: string) => string;
  roleBadge: (role: string) => string;
};

// landing.js touches the DOM at load time, so only its LANDING_COPY literal
// is evaluated; the literal holds plain strings and reads no other binding.
const landingSource = readFileSync(
  new URL("../../../api/public/landing.js", import.meta.url),
  "utf8",
);
const landingStart = landingSource.indexOf("const LANDING_COPY = {");
const landingEnd = landingSource.indexOf("\n};\n", landingStart);
const landingSlice =
  landingStart >= 0 && landingEnd > landingStart
    ? landingSource.slice(landingStart, landingEnd + "\n};".length)
    : "";
const landingSandbox: Record<string, unknown> = {};
if (landingSlice) runInNewContext(`${landingSlice}\nthis.copy = LANDING_COPY;`, landingSandbox);
const landingCopy = landingSandbox.copy as Record<Lang, Record<string, string>> | undefined;

const explorePage = readFileSync(
  new URL("../../../api/public/explore/index.html", import.meta.url),
  "utf8",
);

const languages = ["en", "fr"] as const;

/** Compares `actual[key]` with `expected[key]` for every key of `actual`. */
function expectSameEntries(actual: object, expected: (key: string) => unknown): void {
  const entries = Object.entries(actual);
  expect(entries.length).toBeGreaterThan(0);
  for (const [key, text] of entries) {
    expect({ key, text }).toEqual({ key, text: expected(key) });
  }
}

describe.each(languages)("src/i18n/shared.ts against the legacy pages (%s)", (lang) => {
  const copy = SHARED_COPY[lang];
  const explorer = Object.fromEntries(Object.entries(LEGACY_EXPLORER_COPY[lang]));
  const countryPage = COUNTRY_PAGE_COPY[lang];

  it("words the header and footer like the explorer page", () => {
    const legacyKey = {
      home: "home",
      explore: "explore",
      countries: "navCountries",
      trust: "navTrust",
      byAuthor: "byAuthor",
    } satisfies Record<keyof typeof copy.nav, string>;
    expectSameEntries(copy.nav, (key) => explorer[legacyKey[key as keyof typeof legacyKey]]);
    expect(copy.disclaimer).toBe(explorer.disclaimer);
  });

  it("words every string the landing page shows like LANDING_COPY", () => {
    expect(landingSlice).toMatch(/^const LANDING_COPY = \{[\s\S]+\};$/);
    const landing = landingCopy?.[lang] ?? {};
    // shared.ts strings with a LANDING_COPY counterpart, under its key;
    // `nav.home` has none, the landing page being home.
    const actual = {
      navExplore: copy.nav.explore,
      navCountries: copy.nav.countries,
      navSources: copy.nav.trust,
      byAuthor: copy.nav.byAuthor,
      disclaimer: copy.disclaimer,
      cpo: copy.roles.CPO,
      emsp: copy.roles.EMSP,
      searchBtn: copy.search.searchBtn,
    };
    for (const key of Object.keys(actual)) expect(landing).toHaveProperty(key);
    expectSameEntries(actual, (key) => landing[key]);
  });

  it("words the statuses like shared.js and the country page", () => {
    expectSameEntries(copy.status, (key) => legacy.statusLabel(key, lang));
    expectSameEntries(copy.status, (key) => (countryPage.status as Record<string, string>)[key]);
  });

  it("labels the roles with the text of the shared.js role badge", () => {
    expectSameEntries(
      copy.roles,
      (key) => /^<span [^>]*>([^<]*)<\/span>$/.exec(legacy.roleBadge(key))?.[1],
    );
  });

  it("words the enum labels like explorer-core.js and the country page", () => {
    expectSameEntries(copy.authorityLevel, (key) => authorityLevelLabel(key, lang));
    expectSameEntries(
      copy.authorityLevel,
      (key) => (countryPage.authorityLevel as Record<string, string>)[key],
    );
    expectSameEntries(copy.observationType, (key) => observationTypeLabel(key, lang));
    expectSameEntries(
      copy.observationType,
      (key) => (countryPage.observationType as Record<string, string>)[key],
    );
  });

  it("names the countries like shared.js", () => {
    const names = legacy.COUNTRY_NAMES[lang];
    expect(Object.keys(names).sort()).toEqual([...COUNTRY_CODES].sort());
    expectSameEntries(copy.countryNames, (key) => names[key]);
  });

  it("words the search like the explorer and the country page search", () => {
    const countrySearch: Record<string, string> = countryPage.search;
    // Every key both legacy dictionaries share, but `title`, which names two
    // different headings (apps/api/tests/search-copy-parity.test.ts). Only
    // `searchBtn`, which the landing shows too, stays in shared.ts; the
    // others moved to src/explorer/copy.ts, which both scopes read.
    const sharedKeys = Object.keys(countrySearch).filter(
      (key) => key in explorer && key !== "title",
    );
    const common: Record<string, string> = EXPLORER_COPY[lang].common;
    const moved = Object.keys(common).filter((key) => sharedKeys.includes(key));
    expect([...Object.keys(copy.search), ...moved].sort()).toEqual(sharedKeys.sort());
    const search = {
      ...copy.search,
      ...Object.fromEntries(moved.map((key) => [key, common[key]])),
    };
    expectSameEntries(search, (key) => explorer[key]);
    expectSameEntries(search, (key) => countrySearch[key]);
  });
});

describe.each(languages)("src/explorer/copy.ts against the legacy pages (%s)", (lang) => {
  const copy = EXPLORER_COPY[lang];
  const explorer = Object.fromEntries(Object.entries(LEGACY_EXPLORER_COPY[lang]));
  const countrySearch: Record<string, string> = COUNTRY_PAGE_COPY[lang].search;

  it("words every common string like explorer-copy.js", () => {
    const { countryFilterLabel, roleFilterLabel, statusFilterLabel, ...legacyKeys } = copy.common;
    expectSameEntries(legacyKeys, (key) => explorer[key]);
    // The legacy country page labels its filter selects with the column
    // headings (country-page.ts); the global page had no label.
    expect({ countryFilterLabel, roleFilterLabel, statusFilterLabel }).toEqual({
      countryFilterLabel: explorer.colCountry,
      roleFilterLabel: countrySearch.colRoles,
      statusFilterLabel: countrySearch.colStatus,
    });
  });

  it("words the global explorer like explorer-copy.js and explore/index.html", () => {
    const { placeholder, close, detailLabel, ...rest } = copy.global;
    // The count templates stand for an inline expression of explorer.js;
    // tests/explorer/copy.test.ts checks what they render.
    const same = Object.fromEntries(
      Object.entries(rest).filter(([key]) => !key.startsWith("countryCount")),
    );
    expectSameEntries(same, (key) => explorer[key]);
    expect(placeholder).toBe(explorer.searchPlaceholder);
    expect(explorePage).toContain(`id="close-detail" aria-label="${close}"`);
    expect(explorePage).toContain(`id="detail-panel" aria-label="${detailLabel}"`);
  });

  it("words the country explorer like the country page search", () => {
    expectSameEntries(copy.country, (key) => countrySearch[key]);
  });

  it("leaves no legacy string of either search without a counterpart", () => {
    const dictionaries = [explorerCopy("global", lang), explorerCopy("country", lang)];
    const known = new Set(dictionaries.flatMap((dictionary) => Object.keys(dictionary)));
    // Header and footer strings live in shared.ts (nav, disclaimer); the
    // global placeholder is `placeholder`, as on the country page.
    const elsewhere = [
      "home",
      "explore",
      "navCountries",
      "navTrust",
      "byAuthor",
      "disclaimer",
      "searchPlaceholder",
    ];
    const missing = [...Object.keys(explorer), ...Object.keys(countrySearch)].filter(
      (key) => !known.has(key) && !elsewhere.includes(key),
    );
    expect(missing).toEqual([]);
  });
});

describe("EXPLORER_CONSTANTS against explore/index.html", () => {
  it("keeps the page's untranslated labels and metadata", () => {
    expect(explorePage).toContain(
      `<section class="filter-panel" aria-label="${EXPLORER_CONSTANTS.filtersLabel}">`,
    );
    expect(explorePage).toContain(
      `<section class="table-shell" aria-label="${EXPLORER_CONSTANTS.resultsLabel}">`,
    );
    expect(explorePage).toContain(`aria-label="${EXPLORER_CONSTANTS.detailLabel}"`);
    expect(explorePage).toContain(`aria-label="${EXPLORER_CONSTANTS.close}"`);
    expect(explorePage).toContain(`<title>${EXPLORER_CONSTANTS.pageTitle}</title>`);
    expect(explorePage).toContain(`content="${EXPLORER_CONSTANTS.pageDescription}"`);
  });
});
