import { describe, expect, it } from "vitest";

import { COUNTRY_CODES, SHARED_COPY, countryName } from "../../src/i18n/shared.ts";

/** Every leaf of a nested dictionary as `path.to.key` → string. */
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

describe("SHARED_COPY", () => {
  it("has the same keys in English and French", () => {
    const en = [...leaves(SHARED_COPY.en).keys()].sort();
    const fr = [...leaves(SHARED_COPY.fr).keys()].sort();
    expect(en.length).toBeGreaterThan(0);
    expect(fr).toEqual(en);
  });

  it.each(["en", "fr"] as const)("holds a non-empty string at every key (%s)", (lang) => {
    for (const [path, text] of leaves(SHARED_COPY[lang])) {
      expect({ path, type: typeof text }).toEqual({ path, type: "string" });
      expect({ path, empty: text === "" }).toEqual({ path, empty: false });
    }
  });

  it("names the 29 countries of the legacy list in both languages", () => {
    expect(COUNTRY_CODES).toHaveLength(29);
    expect(Object.keys(SHARED_COPY.en.countryNames).sort()).toEqual([...COUNTRY_CODES].sort());
    expect(Object.keys(SHARED_COPY.fr.countryNames).sort()).toEqual([...COUNTRY_CODES].sort());
  });
});

describe("countryName", () => {
  it("names a known country in the language asked", () => {
    expect(countryName("DE", "en")).toBe("Germany");
    expect(countryName("DE", "fr")).toBe("Allemagne");
  });

  it("returns the code itself for a country it does not name", () => {
    expect(countryName("US", "en")).toBe("US");
    expect(countryName("", "fr")).toBe("");
  });
});
