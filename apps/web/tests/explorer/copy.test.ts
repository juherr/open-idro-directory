import { describe, expect, it } from "vitest";

import {
  EXPLORER_CONSTANTS,
  EXPLORER_COPY,
  explorerCopy,
  explorerCountryCount,
} from "../../src/explorer/copy.ts";
import { SHARED_COPY } from "../../src/i18n/shared.ts";

const languages = ["en", "fr"] as const;

/** Every leaf of a nested dictionary as `path.to.key` → value. */
function leaves(value: object, prefix = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === "object") {
      for (const [p, v] of leaves(child, path)) out.set(p, v);
    } else {
      out.set(path, child);
    }
  }
  return out;
}

describe("EXPLORER_COPY", () => {
  it("has the same keys in English and French", () => {
    const en = [...leaves(EXPLORER_COPY.en).keys()].sort();
    const fr = [...leaves(EXPLORER_COPY.fr).keys()].sort();
    expect(en.length).toBeGreaterThan(0);
    expect(fr).toEqual(en);
  });

  it.each(languages)("holds a non-empty string at every key (%s)", (lang) => {
    for (const [path, text] of leaves(EXPLORER_COPY[lang])) {
      expect({ path, type: typeof text }).toEqual({ path, type: "string" });
      expect({ path, empty: text === "" }).toEqual({ path, empty: false });
    }
  });

  // A record missing from the issuing register is not invalid (#51).
  it.each(languages)("never words anything as invalidity (%s)", (lang) => {
    const texts = [...leaves(EXPLORER_COPY[lang]).values()];
    expect(texts.length).toBeGreaterThan(50);
    for (const text of texts) {
      expect(text).not.toMatch(/invalid|invalide|non valide|not valid|ill[eé]gal/i);
    }
  });

  it("leaves the cross-page search button alone in src/i18n/shared.ts", () => {
    for (const lang of languages) {
      expect(Object.keys(SHARED_COPY[lang].search)).toEqual(["searchBtn"]);
      expect(Object.keys(EXPLORER_COPY[lang].common)).not.toContain("searchBtn");
    }
  });
});

describe("explorerCopy", () => {
  it.each(languages)("gives the global explorer its own heading and placeholder (%s)", (lang) => {
    const copy = explorerCopy("global", lang);
    expect(copy.title).toBe(EXPLORER_COPY[lang].global.title);
    expect(copy.subtitle).toBe(EXPLORER_COPY[lang].global.subtitle);
    expect(copy.placeholder).toBe(EXPLORER_COPY[lang].global.placeholder);
    expect(copy.title).not.toBe(EXPLORER_COPY[lang].country.title);
  });

  it.each(languages)("gives the country explorer its own heading and scope line (%s)", (lang) => {
    const copy = explorerCopy("country", lang);
    expect(copy.title).toBe(EXPLORER_COPY[lang].country.title);
    expect(copy.scope).toBe(EXPLORER_COPY[lang].country.scope);
    expect(copy.placeholder).toBe(EXPLORER_COPY[lang].country.placeholder);
  });

  it.each(["global", "country"] as const)(
    "adds the common strings and the search button (%s)",
    (kind) => {
      for (const lang of languages) {
        const copy = explorerCopy(kind, lang);
        expect(copy).toMatchObject(EXPLORER_COPY[lang].common);
        expect(copy.searchBtn).toBe(SHARED_COPY[lang].search.searchBtn);
      }
    },
  );

  it.each(["global", "country"] as const)(
    "names the search box in each language, apart from its placeholder (%s)",
    (kind) => {
      expect(explorerCopy(kind, "en").searchLabel).toBe("Search operators and identifiers");
      expect(explorerCopy(kind, "fr").searchLabel).toBe(
        "Rechercher des opérateurs et des identifiants",
      );
      for (const lang of languages) {
        expect(explorerCopy(kind, lang).searchLabel).not.toBe(explorerCopy(kind, lang).placeholder);
      }
    },
  );

  it("keeps the global panel labels untranslated, as the legacy page does", () => {
    for (const lang of languages) {
      expect(explorerCopy("global", lang).close).toBe(EXPLORER_CONSTANTS.close);
      expect(explorerCopy("global", lang).detailLabel).toBe(EXPLORER_CONSTANTS.detailLabel);
    }
    expect(explorerCopy("country", "fr").close).toBe("Fermer");
    expect(explorerCopy("country", "fr").detailLabel).toBe("Détails de l'opérateur");
  });
});

describe("explorerCountryCount", () => {
  it("words the country count like explorer.js renderContextLabel", () => {
    expect(explorerCountryCount(1, "en")).toBe("1 country");
    expect(explorerCountryCount(3, "en")).toBe("3 countries");
    expect(explorerCountryCount(0, "en")).toBe("0 countries");
    expect(explorerCountryCount(1, "fr")).toBe("1 pays");
    expect(explorerCountryCount(3, "fr")).toBe("3 pays");
  });
});
