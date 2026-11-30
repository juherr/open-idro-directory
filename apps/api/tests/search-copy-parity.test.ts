import { describe, expect, it } from "vitest";
import { EXPLORER_COPY } from "../public/explorer-copy.js";
import { countrySummaryPayload } from "../src/application/mappers.js";
import { COUNTRY_PAGE_COPY } from "../src/http/pages/country-page-copy.js";
import { renderCountryPage } from "../src/http/pages/country-page.js";
import { irishStats, release, sources } from "./support/country-fixtures.js";

// The country page renders its search server-side from COUNTRY_PAGE_COPY.search,
// then public/explorer.js replaces every `data-i18n` text with the same key of
// EXPLORER_COPY. A key present on both sides must therefore carry the same
// string, or the text changes once the script runs. The keys on one side only
// are pinned below, so a new key has to be classified here.

/** Keys of COUNTRY_PAGE_COPY.search that EXPLORER_COPY does not have. */
const COUNTRY_SEARCH_ONLY = [
  // Close button of the detail panel, rendered by the server only.
  "close",
  // aria-label of the detail panel, rendered by the server only.
  "detailLabel",
  // Placeholder of the country search; the explorer uses `searchPlaceholder`
  // and leaves the country page's placeholder alone.
  "placeholder",
  // Sentence that pins the search to the page country.
  "scope",
];

/** Keys of EXPLORER_COPY that COUNTRY_PAGE_COPY.search does not have. */
const EXPLORER_ONLY = [
  "allCountries",
  "allRoles",
  "allStatus",
  "belongsTo",
  "byAuthor",
  "context",
  "copied",
  "disclaimer",
  "explore",
  "hideApiLabel",
  "home",
  "navCountries",
  "navTrust",
  "obType",
  "results",
  "retrieved",
  "scheme",
  "searchPlaceholder",
  "sourceValue",
  "subtitle",
  "viewSource",
];

/**
 * Keys on both sides with a different meaning: the country page renders them
 * without `data-i18n`, so the explorer never replaces them.
 */
const SAME_KEY_DIFFERENT_TEXT = [
  // The country page's section heading `<h2 id="search-title">` against the
  // explorer page's own title.
  "title",
];

const languages = ["en", "fr"] as const;

const sorted = (keys: Iterable<string>) => [...keys].sort();

describe("country page search copy and EXPLORER_COPY", () => {
  it("have the same keys in English and French", () => {
    expect(sorted(Object.keys(EXPLORER_COPY.fr))).toEqual(sorted(Object.keys(EXPLORER_COPY.en)));
    expect(sorted(Object.keys(COUNTRY_PAGE_COPY.fr.search))).toEqual(
      sorted(Object.keys(COUNTRY_PAGE_COPY.en.search)),
    );
  });

  it.each(languages)("list the keys present on one side only (%s)", (lang) => {
    const country = Object.keys(COUNTRY_PAGE_COPY[lang].search);
    const explorer = Object.keys(EXPLORER_COPY[lang]);
    expect(sorted(country.filter((key) => !explorer.includes(key)))).toEqual(COUNTRY_SEARCH_ONLY);
    expect(sorted(explorer.filter((key) => !country.includes(key)))).toEqual(EXPLORER_ONLY);
  });

  it.each(languages)("word every shared key the same way (%s)", (lang) => {
    const country: Record<string, string> = COUNTRY_PAGE_COPY[lang].search;
    const explorer = Object.fromEntries(Object.entries(EXPLORER_COPY[lang]));
    const shared = Object.keys(country).filter(
      (key) => key in explorer && !SAME_KEY_DIFFERENT_TEXT.includes(key),
    );
    expect(shared.length).toBeGreaterThan(20);
    for (const key of shared) {
      expect({ key, text: country[key] }).toEqual({ key, text: explorer[key] });
    }
  });

  it.each(languages)("let the explorer replace only same-worded keys (%s)", async (lang) => {
    // The exemption of SAME_KEY_DIFFERENT_TEXT holds only while the country
    // page renders those keys without `data-i18n`.
    const summary = countrySummaryPayload("IE", sources, irishStats, release);
    if (!summary) throw new Error("No summary for IE");
    const page = await renderCountryPage(summary, "https://directory.example", lang);
    expect(page).toContain('data-fixed-country="IE"');
    const rendered = new Set(
      [...page.matchAll(/data-i18n="([^"]*)"/g)].map(([, key]) => key ?? ""),
    );
    expect(rendered.size).toBeGreaterThan(0);

    const country: Record<string, string> = COUNTRY_PAGE_COPY[lang].search;
    const explorer = Object.fromEntries(Object.entries(EXPLORER_COPY[lang]));
    const sameWorded = Object.keys(country).filter(
      (key) => key in explorer && !SAME_KEY_DIFFERENT_TEXT.includes(key),
    );
    for (const key of rendered) {
      expect({ key, sameWorded: sameWorded.includes(key) }).toEqual({ key, sameWorded: true });
    }
    for (const key of SAME_KEY_DIFFERENT_TEXT) expect(rendered).not.toContain(key);
  });

  it.each(languages)("pin the shared keys worded differently on purpose (%s)", (lang) => {
    const country: Record<string, string> = COUNTRY_PAGE_COPY[lang].search;
    const explorer = Object.fromEntries(Object.entries(EXPLORER_COPY[lang]));
    const differing = Object.keys(country).filter(
      (key) => key in explorer && country[key] !== explorer[key],
    );
    expect(sorted(differing)).toEqual(SAME_KEY_DIFFERENT_TEXT);
  });
});
