import { describe, expect, it } from "vitest";

import { buildHead, jsonLdText } from "../src/seo.ts";

const base = { title: "France (FR) - Open IDRO Directory", description: "Identifiers in France." };

describe("buildHead", () => {
  it("emits only the title and description when nothing else is given", () => {
    expect(buildHead(base)).toEqual({ ...base, links: [], meta: [] });
  });

  it("adds the canonical link and the hreflang alternates", () => {
    const head = buildHead({
      ...base,
      canonical: "https://example.org/countries/fr/?lang=fr",
      alternates: {
        en: "https://example.org/countries/fr/",
        fr: "https://example.org/countries/fr/?lang=fr",
        xDefault: "https://example.org/countries/fr/",
      },
    });

    expect(head.links).toEqual([
      { rel: "canonical", href: "https://example.org/countries/fr/?lang=fr" },
      { rel: "alternate", hreflang: "en", href: "https://example.org/countries/fr/" },
      { rel: "alternate", hreflang: "fr", href: "https://example.org/countries/fr/?lang=fr" },
      { rel: "alternate", hreflang: "x-default", href: "https://example.org/countries/fr/" },
    ]);
    expect(head.meta).toEqual([]);
    expect(head).not.toHaveProperty("jsonLd");
  });

  it("adds the Open Graph tags of a French page", () => {
    const head = buildHead({
      ...base,
      openGraph: { url: "https://example.org/countries/fr/?lang=fr", locale: "fr" },
    });

    expect(head.meta).toEqual([
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Open IDRO Directory" },
      { property: "og:title", content: base.title },
      { property: "og:description", content: base.description },
      { property: "og:url", content: "https://example.org/countries/fr/?lang=fr" },
      { property: "og:locale", content: "fr_FR" },
      { property: "og:locale:alternate", content: "en_GB" },
    ]);
    expect(head.links).toEqual([]);
  });

  it("names en_GB as the locale of an English page", () => {
    const head = buildHead({ ...base, openGraph: { url: "https://example.org/", locale: "en" } });

    expect(head.meta).toContainEqual({ property: "og:locale", content: "en_GB" });
    expect(head.meta).toContainEqual({ property: "og:locale:alternate", content: "fr_FR" });
  });

  it("adds the JSON-LD text when data is given", () => {
    const head = buildHead({ ...base, jsonLd: { "@type": "BreadcrumbList" } });

    expect(head.jsonLd).toBe('{"@type":"BreadcrumbList"}');
    expect(head.links).toEqual([]);
    expect(head.meta).toEqual([]);
  });
});

describe("jsonLdText", () => {
  it("escapes every < so no value can close the script tag", () => {
    const text = jsonLdText({ name: "</script><!-- <b>" });

    expect(text).not.toContain("<");
    expect(text).toBe('{"name":"\\u003c/script>\\u003c!-- \\u003cb>"}');
    expect(JSON.parse(text)).toEqual({ name: "</script><!-- <b>" });
  });
});
