import { describe, expect, it } from "vitest";

import { landingDictionary } from "../../src/landing/copy.ts";
import { LANDING_FALLBACK, type LandingData } from "../../src/landing/data.ts";
import {
  countryCaption,
  countryCards,
  popularChips,
  searchTarget,
  statsView,
  updatedAt,
} from "../../src/landing/model.ts";
import { chipsHtml, countryGridHtml } from "../../src/landing/render.ts";

const data = (stats: Partial<LandingData["stats"]>, sourceCount = 3): LandingData => ({
  stats: { ...LANDING_FALLBACK.stats, ...stats },
  root: { dataset: { ...LANDING_FALLBACK.root.dataset, sourceCount } },
});

describe("landingDictionary", () => {
  it("takes the role and search button labels from the shared strings", () => {
    expect(landingDictionary("fr")).toMatchObject({
      cpo: "CPO",
      emsp: "EMSP",
      searchBtn: "Rechercher",
    });
    expect(landingDictionary("en").searchBtn).toBe("Search");
  });
});

describe("statsView", () => {
  it("formats the metrics and splits the roles to one decimal", () => {
    const view = statsView(
      data({
        totalPartyRoles: 1500,
        totalParties: 1200,
        countsByIdentifierCountry: { FR: 1, DE: 2 },
        countsByRole: { CPO: 2, EMSP: 1 },
      }),
      "en",
    );
    expect(view).toEqual({
      identifiers: "1,500",
      parties: "1,200",
      countries: "2",
      sources: "3",
      cpo: "2",
      emsp: "1",
      cpoWidth: "66.7%",
      emspWidth: "33.3%",
    });
  });

  it("shows empty bars when no role is counted", () => {
    const view = statsView(data({ countsByRole: {} }), "en");
    expect([view.cpoWidth, view.emspWidth]).toEqual(["0.0%", "0.0%"]);
  });
});

describe("updatedAt", () => {
  it("reads the dataset timestamp, else the root's generation time", () => {
    const now = Date.parse("2026-06-16T07:34:16.059Z");
    expect(updatedAt(LANDING_FALLBACK, "en", now)).toBe("1 h ago");
    expect(updatedAt(data({ datasetTimestamp: "" }), "fr", now)).toBe("il y a 1 h");
  });
});

describe("countryCards", () => {
  it("lists counted countries by count, then the known unpublished, then the coming soon", () => {
    const cards = countryCards({ countsByIdentifierCountry: { FR: 5, DE: 9, IT: 2 } }, "fr");
    expect(cards.map(({ code, status, href }) => [code, status, href])).toEqual([
      ["DE", "supported", "/countries/de/?lang=fr"],
      ["FR", "supported", "/countries/fr/?lang=fr"],
      ["IT", "coming-soon", "/countries/it/?lang=fr"],
      ["CY", "known-unpublished", "/countries/cy/?lang=fr"],
      ...["BG", "CZ", "EE", "LU", "MT", "RO", "SK"].map((code) => [code, "coming-soon", null]),
    ]);
  });

  it("captions each status", () => {
    const caption = (status: "supported" | "known-unpublished" | "coming-soon", count: number) =>
      countryCaption({ code: "XX", count, href: null, status }, "en");
    expect(caption("supported", 3)).toBe("identifiers");
    expect(caption("known-unpublished", 0)).toBe("IDRO known, list unavailable");
    expect(caption("coming-soon", 2)).toBe("identifiers via another source");
    expect(caption("coming-soon", 0)).toBe("coming soon");
  });
});

describe("countryGridHtml", () => {
  it("links counted countries and renders the uncounted coming soon as articles", () => {
    const html = countryGridHtml({ countsByIdentifierCountry: { DE: 1234 } }, "en");
    expect(html).toContain('<a class="country-card country-card-supported" href="/countries/de/">');
    expect(html).toContain('<div class="country-count">1,234</div>');
    expect(html).toContain(
      '<article class="country-card country-card-coming-soon" aria-label="Bulgaria">',
    );
    expect(html).toContain('class="country-card country-card-cta"');
  });

  it("escapes a hostile country key from the API stats", () => {
    const hostile = '<img src=x onerror=1>"';
    const html = countryGridHtml({ countsByIdentifierCountry: { [hostile]: 3 } }, "en");

    expect(html).not.toMatch(/<img/i);
    expect(html).not.toContain(hostile);
    expect(html).toContain(
      '<a class="country-card country-card-supported" href="/countries/%3Cimg%20src%3Dx%20onerror%3D1%3E%22/">',
    );
    expect(html).toContain('<div class="country-name">&lt;img src=x onerror=1&gt;&quot;</div>');
  });
});

describe("popularChips", () => {
  it("links the country chips to the country pages in the page language", () => {
    expect(popularChips("fr")).toEqual([
      { label: "Allemagne", href: "/countries/de/?lang=fr" },
      { label: "AFIREV", href: "/explore/?q=AFIREV" },
      { label: "FR026", href: "/explore/?q=FR026" },
      { label: "CPO", href: "/explore/?role=CPO" },
      { label: "Belgique", href: "/countries/be/?lang=fr" },
    ]);
    expect(chipsHtml("en")).toContain('<a class="chip" href="/countries/de/">Germany</a>');
  });
});

describe("searchTarget", () => {
  it("searches the trimmed query in the explorer", () => {
    expect(searchTarget("  FR 026&x ")).toBe("/explore/?q=FR%20026%26x");
  });

  it("opens the explorer without a query when blank", () => {
    expect(searchTarget("   ")).toBe("/explore/");
  });
});
