import { describe, expect, it } from "vitest";

import { countryHead } from "../../src/country/head.ts";

// The <head> assertions of apps/api/tests/country-page.test.ts ("country page
// metadata"), on the head model the layout renders.

const origin = "https://directory.example";
const english = "https://directory.example/countries/ie/";
const french = "https://directory.example/countries/ie/?lang=fr";

const input = (lang: "en" | "fr", name: string) => ({
  origin,
  countryCode: "IE",
  name,
  lang,
  description: `Identifiers of ${name}.`,
});

const metaOf = (head: ReturnType<typeof countryHead>["head"], property: string) =>
  head.meta.find((meta) => meta.property === property)?.content;

describe("countryHead", () => {
  it.each([
    ["en" as const, english, "en_GB", "fr_FR", "Ireland"],
    ["fr" as const, french, "fr_FR", "en_GB", "Irlande"],
  ])(
    "gives the %s page its canonical, alternates and Open Graph tags",
    (lang, canonical, locale, alternateLocale, name) => {
      const { head } = countryHead(input(lang, name));

      expect(head.title).toBe(`${name} (IE) - Open IDRO Directory`);
      expect(head.description).toBe(`Identifiers of ${name}.`);
      expect(head.links).toEqual([
        { rel: "canonical", href: canonical },
        { rel: "alternate", hreflang: "en", href: english },
        { rel: "alternate", hreflang: "fr", href: french },
        { rel: "alternate", hreflang: "x-default", href: english },
      ]);
      expect(metaOf(head, "og:url")).toBe(canonical);
      expect(metaOf(head, "og:type")).toBe("website");
      expect(metaOf(head, "og:site_name")).toBe("Open IDRO Directory");
      expect(metaOf(head, "og:locale")).toBe(locale);
      expect(metaOf(head, "og:locale:alternate")).toBe(alternateLocale);
      expect(metaOf(head, "og:title")).toBe(head.title);
      expect(metaOf(head, "og:description")).toBe(head.description);
    },
  );

  it("builds every URL from the lowercase path country alone", () => {
    const { head } = countryHead({ ...input("en", "Ireland"), origin: "http://localhost:8819" });

    expect(head.links[0]).toEqual({
      rel: "canonical",
      href: "http://localhost:8819/countries/ie/",
    });
  });

  it.each([
    ["en" as const, french, "fr", "Lire en français"],
    ["fr" as const, english, "en", "Read in English"],
  ])("links the %s page to the other language", (lang, href, otherLang, text) => {
    expect(countryHead(input(lang, "Ireland")).otherLanguage).toEqual({
      text,
      href,
      lang: otherLang,
    });
  });

  it.each([
    ["en" as const, "Home", "Countries", "Ireland", english],
    ["fr" as const, "Accueil", "Pays", "Irlande", french],
  ])("describes the %s page breadcrumbs as JSON-LD", (lang, home, countries, name, url) => {
    const { head } = countryHead(input(lang, name));

    expect(JSON.parse(head.jsonLd ?? "")).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: home, item: "https://directory.example/" },
        {
          "@type": "ListItem",
          position: 2,
          name: countries,
          item: "https://directory.example/#pays",
        },
        { "@type": "ListItem", position: 3, name, item: url },
      ],
    });
  });

  it("escapes every < of the JSON-LD so no value closes its script", () => {
    const { head } = countryHead(input("en", "</script><script>alert(1)</script>"));

    expect(head.jsonLd).not.toContain("<");
    expect(JSON.parse(head.jsonLd ?? "").itemListElement[2].name).toBe(
      "</script><script>alert(1)</script>",
    );
  });
});
