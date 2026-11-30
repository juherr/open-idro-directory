// TEMPORARY until #144 removes the legacy frontend of apps/api: the landing
// page must keep the legacy wording, data and markup, so src/landing is
// compared with landing.js. Like tests/i18n/legacy-parity.test.ts, this is a
// place of apps/web allowed to read apps/api; delete it with the legacy pages.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

import { formatNumber, relativeTime } from "../../src/i18n/format.ts";
import type { Lang } from "../../src/i18n/lang.ts";
import { SHARED_COPY } from "../../src/i18n/shared.ts";
import { landingDictionary } from "../../src/landing/copy.ts";
import {
  ADD_COUNTRY_ISSUE_URL,
  COMING_SOON_COUNTRIES,
  KNOWN_UNPUBLISHED_COUNTRIES,
  LANDING_FALLBACK,
} from "../../src/landing/data.ts";
import { statsView } from "../../src/landing/model.ts";
import { chipsHtml, countryGridHtml } from "../../src/landing/render.ts";

const read = (file: string) =>
  readFileSync(new URL(`../../../api/public/${file}`, import.meta.url), "utf8");
const scripts = `${read("shared.js")}\n${read("landing.js")}`;

interface FakeElement {
  textContent: string;
  innerHTML: string;
  style: { width?: string };
}

interface Legacy {
  LANDING_COPY: Record<Lang, Record<string, string>>;
  LANDING_FALLBACK_STATS: unknown;
  LANDING_FALLBACK_ROOT: unknown;
  ADD_COUNTRY_ISSUE_URL: string;
  KNOWN_UNPUBLISHED_COUNTRIES: { code: string }[];
  COMING_SOON_COUNTRIES: string[];
  formatNumber: (value: unknown, lang: Lang) => string;
  relativeTime: (iso: string, lang: Lang) => string;
  setNow: (ms: number) => void;
  element: (selector: string) => FakeElement;
}

/**
 * Runs shared.js then landing.js, as index.html loads them, on a stub DOM
 * that records what the scripts write. The API never answers, so the page
 * shows the fallback data in `lang`.
 */
function loadLegacy(lang: Lang): Legacy {
  const elements = new Map<string, FakeElement>();
  const element = (selector: string) => {
    let found = elements.get(selector);
    if (!found) {
      found = { textContent: "", innerHTML: "", style: {} };
      Object.assign(found, { addEventListener: () => undefined });
      elements.set(selector, found);
    }
    return found;
  };
  const sandbox: Record<string, unknown> = {
    window: { location: { origin: "https://example.test" } },
    localStorage: { getItem: () => lang, setItem: () => undefined },
    navigator: { languages: [lang], language: lang },
    document: { documentElement: { lang: "" }, querySelector: element, querySelectorAll: () => [] },
    fetch: () => new Promise(() => undefined),
    setInterval: () => 0,
  };
  runInNewContext(
    `${scripts}
    this.exports = {
      LANDING_COPY, LANDING_FALLBACK_STATS, LANDING_FALLBACK_ROOT, ADD_COUNTRY_ISSUE_URL,
      KNOWN_UNPUBLISHED_COUNTRIES, COMING_SOON_COUNTRIES, formatNumber, relativeTime,
      setNow: (ms) => { Date.now = () => ms; },
    };`,
    sandbox,
  );
  return { ...(sandbox.exports as Omit<Legacy, "element">), element };
}

/** Markup with the template indentation between tags removed. */
const compact = (html: string) => html.replace(/>\s+</g, "><").trim();

const languages = ["fr", "en"] as const;

describe.each(languages)("src/landing against landing.js (%s)", (lang) => {
  const legacy = loadLegacy(lang);

  it("words every LANDING_COPY key like the landing or the shared dictionary", () => {
    const layoutKeys: Record<string, string> = {
      navExplore: SHARED_COPY[lang].nav.explore,
      navCountries: SHARED_COPY[lang].nav.countries,
      navSources: SHARED_COPY[lang].nav.trust,
      byAuthor: SHARED_COPY[lang].nav.byAuthor,
      disclaimer: SHARED_COPY[lang].disclaimer,
    };
    const legacyCopy = legacy.LANDING_COPY[lang];
    const dictionary: Readonly<Record<string, string>> = landingDictionary(lang);
    expect(Object.keys(legacyCopy).length).toBeGreaterThan(0);
    for (const [key, text] of Object.entries(legacyCopy)) {
      const actual = key in layoutKeys ? layoutKeys[key] : dictionary[key];
      expect({ key, text: actual }).toEqual({ key, text });
    }
    expect(Object.keys(dictionary).filter((key) => !(key in legacyCopy))).toEqual([]);
  });

  it("falls back on the same stats, root and country lists", () => {
    expect(LANDING_FALLBACK.stats).toEqual(legacy.LANDING_FALLBACK_STATS);
    expect(LANDING_FALLBACK.root).toEqual(legacy.LANDING_FALLBACK_ROOT);
    expect(ADD_COUNTRY_ISSUE_URL).toBe(legacy.ADD_COUNTRY_ISSUE_URL);
    expect(KNOWN_UNPUBLISHED_COUNTRIES).toEqual(
      legacy.KNOWN_UNPUBLISHED_COUNTRIES.map(({ code }) => code),
    );
    expect(COMING_SOON_COUNTRIES).toEqual(legacy.COMING_SOON_COUNTRIES);
  });

  it("renders the fallback stats like renderStats", () => {
    const view = statsView(LANDING_FALLBACK, lang);
    const text = (id: string) => legacy.element(`#${id}`).textContent;
    expect(view).toEqual({
      identifiers: text("metric-identifiers"),
      parties: text("metric-parties"),
      countries: text("metric-countries"),
      sources: text("metric-sources"),
      cpo: text("metric-cpo"),
      emsp: text("metric-emsp"),
      cpoWidth: legacy.element("#split-cpo").style.width,
      emspWidth: legacy.element("#split-emsp").style.width,
    });
  });

  it("renders the country grid and the chips like landing.js", () => {
    expect(compact(countryGridHtml(LANDING_FALLBACK.stats, lang))).toBe(
      compact(legacy.element("#country-grid").innerHTML),
    );
    expect(chipsHtml(lang)).toBe(legacy.element("#popular-chips").innerHTML);
  });

  it("formats numbers and times like shared.js", () => {
    const now = Date.parse("2026-06-16T12:00:00.000Z");
    legacy.setNow(now);
    for (const value of [0, 7, 1234.5, 5_817_000]) {
      expect(formatNumber(value, lang)).toBe(legacy.formatNumber(value, lang));
    }
    for (const minutes of [0, 5, 180, 2 * 24 * 60, 40 * 24 * 60]) {
      const iso = new Date(now - minutes * 60_000).toISOString();
      expect(relativeTime(iso, lang, now)).toBe(legacy.relativeTime(iso, lang));
    }
  });
});
