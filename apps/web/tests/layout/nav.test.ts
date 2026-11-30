import { describe, expect, it } from "vitest";

import { SHARED_COPY } from "../../src/i18n/shared.ts";
import { layoutDictionary, navI18nKey, navModel } from "../../src/layout/nav.ts";

describe("navModel", () => {
  it("links the landing to the explorer and to its own sections", () => {
    const nav = navModel("landing");

    expect(nav.wide).toBe(false);
    expect(nav.footerInLayout).toBe(true);
    expect(nav.header).toEqual([
      { href: "/explore/", key: "explore" },
      { href: "#pays", key: "countries" },
      { href: "#sources", key: "trust" },
    ]);
    expect(nav.footer).toEqual(nav.header);
  });

  it("marks the explorer as the current page and links back to the landing sections", () => {
    const nav = navModel("explorer");

    expect(nav.wide).toBe(true);
    expect(nav.footerInLayout).toBe(false);
    expect(nav.header).toEqual([
      { href: "/", key: "home" },
      { key: "explore", current: true },
    ]);
    expect(nav.footer).toEqual([
      { href: "/", key: "home" },
      { href: "/#pays", key: "countries" },
      { href: "/#sources", key: "trust" },
    ]);
  });
});

describe("layoutDictionary", () => {
  it("maps every nav key and the disclaimer to the shared strings", () => {
    for (const lang of ["en", "fr"] as const) {
      const dictionary = layoutDictionary(lang);
      const copy = SHARED_COPY[lang];

      expect(dictionary).toEqual({
        "nav.home": copy.nav.home,
        "nav.explore": copy.nav.explore,
        "nav.countries": copy.nav.countries,
        "nav.trust": copy.nav.trust,
        "nav.byAuthor": copy.nav.byAuthor,
        disclaimer: copy.disclaimer,
      });
    }
  });

  it("uses the i18n key the components put on each nav element", () => {
    const dictionary = layoutDictionary("fr");

    for (const item of navModel("explorer").footer) {
      expect(dictionary[navI18nKey(item.key)]).toBe(SHARED_COPY.fr.nav[item.key]);
    }
  });
});
