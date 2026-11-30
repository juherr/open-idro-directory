import { describe, expect, it } from "vitest";

import {
  countryPageHref,
  LANG_STORAGE_KEY,
  pageLanguage,
  preferredLanguage,
} from "../../src/i18n/lang.ts";

describe("LANG_STORAGE_KEY", () => {
  it("is the localStorage key of the legacy pages", () => {
    expect(LANG_STORAGE_KEY).toBe("oid-lang");
  });
});

describe("pageLanguage", () => {
  it.each([
    ["https://example.test/countries/fr/?lang=fr", "fr"],
    ["https://example.test/countries/fr/?q=x&lang=fr", "fr"],
    ["https://example.test/countries/fr/", "en"],
    ["https://example.test/countries/fr/?lang=en", "en"],
    ["https://example.test/countries/fr/?lang=FR", "en"],
    ["https://example.test/countries/fr/?lang=de", "en"],
    ["https://example.test/countries/fr/?lang=", "en"],
  ])("reads %s as %s", (url, expected) => {
    expect(pageLanguage(new URL(url))).toBe(expected);
  });
});

describe("preferredLanguage", () => {
  it("keeps a stored language over the browser's", () => {
    expect(preferredLanguage("en", ["fr-FR"])).toBe("en");
    expect(preferredLanguage("fr", ["en-US"])).toBe("fr");
  });

  // The legacy getLanguage() returns any stored string, and the pages then
  // throw on the missing dictionary: an unknown value counts as unset here.
  it.each(["", "de", "FR", "fr-FR"])("ignores the stored value %j", (stored) => {
    expect(preferredLanguage(stored, ["fr-FR"])).toBe("fr");
    expect(preferredLanguage(stored, ["en-US"])).toBe("en");
  });

  it("falls back to the browser when nothing is stored", () => {
    expect(preferredLanguage(null, ["de-DE", "fr-CA"])).toBe("fr");
    expect(preferredLanguage(null, ["en-GB", "de-DE"])).toBe("en");
  });

  it.each([["fr"], ["fr-CA"], ["FR"], ["Fr-be"]])(
    "reads the browser language %s as French",
    (tag) => {
      expect(preferredLanguage(null, [tag])).toBe("fr");
    },
  );

  it("uses navigator.language when navigator.languages is empty or missing", () => {
    expect(preferredLanguage(null, [], "fr-CA")).toBe("fr");
    expect(preferredLanguage(null, undefined, "fr")).toBe("fr");
    expect(preferredLanguage(null, [], "en-US")).toBe("en");
  });

  it("ignores navigator.language when navigator.languages has entries", () => {
    expect(preferredLanguage(null, ["en-US"], "fr-FR")).toBe("en");
  });

  it("answers English when the browser gives no language", () => {
    expect(preferredLanguage(null, [])).toBe("en");
    expect(preferredLanguage(null, [], undefined)).toBe("en");
    expect(preferredLanguage(null, [undefined])).toBe("en");
    expect(preferredLanguage(null, undefined)).toBe("en");
  });
});

describe("countryPageHref", () => {
  it("adds ?lang=fr in French only, as landing.js does", () => {
    expect(countryPageHref("DE", "fr")).toBe("/countries/de/?lang=fr");
    expect(countryPageHref("DE", "en")).toBe("/countries/de/");
  });

  it("lower-cases and encodes the code", () => {
    expect(countryPageHref("a/B", "en")).toBe("/countries/a%2Fb/");
  });
});
