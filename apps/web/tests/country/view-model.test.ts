import { describe, expect, it } from "vitest";

import {
  countryPageView,
  type CountryPageView,
  type Fact,
  type Value,
} from "../../src/country/view-model.ts";
import { benelux, cyEms, irishStats, source, sources, summaryOf, tii } from "./fixtures.ts";
import { countrySummary } from "./support.ts";

// The assertions of apps/api/tests/country-page.test.ts that hold at the
// view-model level. The markup and <head> ones belong to the page render.

/** Every string the view holds, as the legacy tests read the page text. */
function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("\n");
  if (value && typeof value === "object") return Object.values(value).map(textOf).join("\n");
  return "";
}

/** Every link of the view, wherever it sits. */
function linksOf(value: unknown): { text: string; href: string }[] {
  if (Array.isArray(value)) return value.flatMap(linksOf);
  if (value && typeof value === "object") {
    const nested = Object.values(value).flatMap(linksOf);
    return "href" in value && typeof value.href === "string"
      ? [value as { text: string; href: string }, ...nested]
      : nested;
  }
  return [];
}

const valueText = (value: Value) => (typeof value === "string" ? value : value.text);

function factOf(facts: Fact[], label: string): Value | undefined {
  return facts.find((fact) => fact.label === label)?.value;
}

const origin = "https://directory.example";
const viewOf = (summary: Parameters<typeof countryPageView>[0], lang: CountryPageView["lang"]) =>
  countryPageView(summary, lang, origin);

const nlNap = { id: "nl-nap", name: "NL NAP", jurisdictions: ["NL"] };
const ireland = () => summaryOf("IE", sources, irishStats);
const emptyText = (view: CountryPageView) => textOf(view.emptyState);

describe("countryPageView", () => {
  it.each([
    ["en", "France (FR) - Open IDRO Directory", "France"],
    ["fr", "France (FR) - Open IDRO Directory", "France"],
  ] as const)("names the country in %s", (lang, title, name) => {
    const view = viewOf(countrySummary("FR"), lang);

    expect(view.lang).toBe(lang);
    expect(view.name).toBe(name);
    expect(view.countryCode).toBe("FR");
    expect(view.head.title).toBe(title);
  });

  it("uses the localized name", () => {
    expect(viewOf(countrySummary("DE"), "fr").name).toBe("Allemagne");
    expect(viewOf(countrySummary("DE"), "en").name).toBe("Germany");
  });

  it("falls back to the code when Intl rejects it", () => {
    expect(viewOf(countrySummary("A1"), "en").name).toBe("A1");
  });

  it("renders a known IDRO without published identifiers as an explained empty state", () => {
    const view = viewOf(summaryOf("CY"), "en");

    expect(view.published).toBe(false);
    expect(view.name).toBe("Cyprus");
    expect(view.emptyState?.title).toBe("No published identifiers");
    expect(view.authorities.cards.map((card) => card.title)).toEqual([
      { text: "Cyprus EMS", href: "https://cy-ems.example/" },
    ]);
    // Nothing to search, so no explorer link; the JSON summary stays reachable.
    expect(view.links.explorer).toBeNull();
    expect(view.links.json).toEqual({ text: "This summary as JSON", href: "/api/v1/countries/CY" });
  });

  it("does not deny a published list that has no identifiers for the country yet", () => {
    // Benelux declares NL and publishes a list, but no NL identifier is known.
    const view = viewOf(summaryOf("NL"), "en");

    expect(view.emptyState?.title).toBe("No published identifiers");
    expect(emptyText(view)).not.toContain("publishes no machine-readable list");
    expect(emptyText(view)).toContain("holds no identifiers for Netherlands yet");
  });

  it("makes no claim about a published list the directory has never retrieved", () => {
    const rows = sources.map((row) =>
      row.id === "benelux-idro"
        ? source("benelux-idro", benelux, { last_successful_at: null })
        : row,
    );
    const view = viewOf(summaryOf("NL", rows), "en");

    expect(emptyText(view)).toContain("this directory has not retrieved it yet");
    expect(emptyText(view)).not.toContain("holds no identifiers");
    expect(emptyText(view)).not.toContain("publishes no machine-readable list");
  });

  it("describes several retrieved lists in the plural", () => {
    const view = viewOf(summaryOf("NL", [...sources, source("nl-nap", nlNap)]), "en");

    expect(emptyText(view)).toContain(
      "Their published lists hold no identifiers for Netherlands yet",
    );
    expect(emptyText(view)).not.toContain("Its published list holds no identifiers");
  });

  it("agrees the empty-state verbs with several authorities", () => {
    // Without identifiers, Ireland has two authorities: EV Roam and TII.
    const view = viewOf(summaryOf("IE"), "en");

    expect(emptyText(view)).toContain(
      "EV Roam and Transport Infrastructure Ireland manage e-mobility identifiers for Ireland.",
    );
    expect(emptyText(view)).toContain("Their published lists hold no identifiers");
    expect(emptyText(view)).toContain("Ask the authorities below");
    expect(emptyText(view)).not.toContain(" manages ");
  });

  it("describes several unretrieved lists in the plural", () => {
    const rows = [...sources, source("nl-nap", nlNap)].map((row) =>
      row.id === "benelux-idro" || row.id === "nl-nap"
        ? source(row.id, row.id === "nl-nap" ? nlNap : benelux, { last_successful_at: null })
        : row,
    );
    const view = viewOf(summaryOf("NL", rows), "en");

    expect(emptyText(view)).toContain("publish machine-readable lists");
    expect(emptyText(view)).toContain("this directory has not retrieved them yet");
    expect(emptyText(view)).not.toContain("a machine-readable list");
    expect(emptyText(view)).not.toContain("holds no identifiers");
    expect(emptyText(view)).not.toContain("hold no identifiers");
  });

  it("does not call every list empty when only some have been retrieved", () => {
    const rows = [...sources, source("nl-nap", nlNap, { last_successful_at: null })];
    const view = viewOf(summaryOf("NL", rows), "en");

    expect(emptyText(view)).toContain(
      "The lists retrieved so far hold no identifiers for Netherlands",
    );
    expect(emptyText(view)).toContain("others have not been retrieved yet");
    expect(emptyText(view)).not.toContain("Its published list holds no identifiers");
  });

  it("explains a country whose authority publishes no list", () => {
    const view = viewOf(summaryOf("CY"), "en");

    expect(emptyText(view)).toBe(
      "No published identifiers\nCyprus EMS manages e-mobility identifiers for Cyprus, but publishes no " +
        "machine-readable list of them, so this directory holds none. Ask the authority below to " +
        "verify an identifier.",
    );
  });

  it("counts only the sources that publish identifiers for the country", () => {
    const stats = {
      ...irishStats,
      observations: irishStats.observations.filter((row) => row.source_id === "ie-tii"),
    };
    const view = viewOf(summaryOf("IE", sources, stats), "en");

    expect(view.coverageLine).toBe("80 identifiers published by 1 source.");
  });

  it("lists every authority and source covering a country", () => {
    const view = viewOf(ireland(), "en");
    const text = textOf(view);

    expect(view.published).toBe(true);
    expect(view.emptyState).toBeNull();
    for (const expected of [
      "Ireland",
      "Transport Infrastructure Ireland",
      "EV Roam",
      "gb-evroam",
      "ie-tii",
      "Secondary",
    ]) {
      expect(text).toContain(expected);
    }
    expect(view.links.explorer).toEqual({
      text: "Search Ireland identifiers in the explorer",
      href: "/explore/?country=IE",
    });
  });

  it("describes a source with its freshness, retrieval and observations", () => {
    const view = viewOf(ireland(), "en");
    const tiiCard = view.sources.cards.find((card) => card.title === "ie-tii");

    expect(tiiCard?.facts.map((fact) => [fact.label, valueText(fact.value)])).toEqual([
      ["Source id", "ie-tii"],
      ["Authority", "Transport Infrastructure Ireland"],
      ["Register", "https://ie-tii.example/register"],
      ["Observation type", "Official assignment"],
      ["Machine-readable list", "https://ie-tii.example/register.json"],
      ["Freshness", "Stale"],
      ["Last successful retrieval", "2026-11-16 05:00 UTC"],
      ["Observations in IE", "26 (Authoritative: 26)"],
    ]);
    expect(view.links.generated).toBe("Dataset generated 2026-11-16 06:00 UTC.");
  });

  it("keeps upstream text as data for the markup to escape", () => {
    const hostile = { ...tii, name: '<script>alert("x")</script>' };
    const rows = sources.map((row) => (row.id === "ie-tii" ? source("ie-tii", hostile) : row));
    const view = viewOf(summaryOf("IE", rows, irishStats), "en");

    expect(textOf(view)).toContain('<script>alert("x")</script>');
    expect(textOf(view)).not.toContain("&lt;");
  });

  it("does not link upstream URLs whose scheme is not http(s)", () => {
    const rows = [
      source("cy-ems", cyEms, {
        authority_homepage_url: "javascript:alert(1)",
        registry_url: "javascript:alert(2)",
      }),
    ];
    const view = viewOf(summaryOf("CY", rows), "en");

    expect(linksOf(view).filter((link) => !/^(https?:\/\/|\/)/i.test(link.href))).toEqual([]);
    expect(view.authorities.cards[0]?.title).toBe("Cyprus EMS");
    expect(factOf(view.sources.cards[0]?.facts ?? [], "Register")).toBe("javascript:alert(2)");
  });

  it("labels statuses, authority levels, observation types and freshness", () => {
    const stats = {
      ...irishStats,
      statuses: [...irishStats.statuses, { key: "REVOKED", count: 2 }],
    };
    const view = viewOf(summaryOf("IE", sources, stats), "en");

    expect(factOf(view.coverage.facts, "By status")).toBe("Active: 80, Revoked: 2");
    expect(textOf(view)).toContain("Secondary");
    expect(textOf(view)).toContain("Official assignment");
    expect(textOf(view)).toContain("Stale");
    expect(textOf(view)).not.toContain("OFFICIAL_ASSIGNMENT");
  });

  it("describes the country from its authorities and coverage", () => {
    const en = viewOf(ireland(), "en").description;
    const fr = viewOf(ireland(), "fr").description;

    expect(en).toContain("Ireland");
    expect(en).toContain("80 identifiers published by");
    expect(en).toContain("Transport Infrastructure Ireland");
    expect(fr).toContain("Irlande");
    expect(fr).toContain("publiés par");
    expect(fr).toContain("Transport Infrastructure Ireland");
  });

  it("gives the head the page description and the request origin", () => {
    const view = viewOf(ireland(), "fr");

    expect(view.head.description).toBe(view.description);
    expect(view.head.links[0]).toEqual({
      rel: "canonical",
      href: "https://directory.example/countries/ie/?lang=fr",
    });
    expect(view.otherLanguage).toEqual({
      text: "Read in English",
      href: "https://directory.example/countries/ie/",
      lang: "en",
    });
  });

  it("puts the eyebrow and the code on one line", () => {
    expect(viewOf(ireland(), "en").codeLine).toBe("IDRO country · IE");
  });
});

describe("countryPageView in French", () => {
  const fr = (value: number) => new Intl.NumberFormat("fr").format(value);

  it("renders a published country in French", () => {
    const view = viewOf(ireland(), "fr");
    const text = textOf(view);

    for (const expected of [
      "Irlande",
      "Autorités IDRO",
      "Couverture",
      "Type d'observation",
      "Attribution officielle",
      "Secondaire",
    ]) {
      expect(text).toContain(expected);
    }
    expect(view.coverageLine).toBe(`${fr(80)} identifiants publiés par 2 sources.`);
    for (const english of [
      "IDRO authorities",
      "Coverage",
      "Declared roles",
      "Freshness",
      "Observation type",
      "Last successful retrieval",
      "This summary as JSON",
      "Official assignment",
    ]) {
      expect(text).not.toContain(english);
    }
  });

  it("formats French counts with the French number format", () => {
    const stats = { ...irishStats, statuses: [{ key: "ACTIVE", count: 12345 }] };
    const view = viewOf(summaryOf("IE", sources, stats), "fr");

    expect(factOf(view.coverage.facts, "Par statut")).toBe(`Actif : ${fr(12345)}`);
  });

  it("agrees the unknown French freshness with its feminine label", () => {
    const rows = sources.map((row) =>
      row.id === "ie-tii" ? source("ie-tii", tii, { freshness_status: "" }) : row,
    );
    const view = viewOf(summaryOf("IE", rows, irishStats), "fr");
    const tiiCard = view.sources.cards.find((card) => card.title === "ie-tii");

    expect(factOf(tiiCard?.facts ?? [], "Fraîcheur")).toBe("Inconnue");
  });

  it("treats a single identifier and source as singular in French", () => {
    const stats = {
      ...irishStats,
      statuses: [{ key: "ACTIVE", count: 1 }],
      observations: irishStats.observations.filter((row) => row.source_id === "ie-tii"),
    };
    const view = viewOf(summaryOf("IE", sources, stats), "fr");

    expect(view.coverageLine).toBe("1 identifiant publié par 1 source.");
  });

  it("explains an empty country in French without naming it in a sentence", () => {
    const view = viewOf(summaryOf("IE"), "fr");

    expect(view.emptyState?.title).toBe("Aucun identifiant publié");
    expect(emptyText(view)).toContain(
      "EV Roam et Transport Infrastructure Ireland gèrent les identifiants de mobilité électrique de ce pays.",
    );
    expect(emptyText(view)).toContain(
      "Leurs listes publiées ne contiennent encore aucun identifiant de ce pays",
    );
    expect(emptyText(view)).toContain("adressez-vous aux autorités ci-dessous");
    expect(textOf(view)).not.toContain("No published identifiers");
  });

  it("explains a country without a published list in French", () => {
    const view = viewOf(summaryOf("CY"), "fr");

    expect(view.name).toBe("Chypre");
    expect(emptyText(view)).toContain("ne publie aucune liste lisible par machine");
    expect(emptyText(view)).toContain("adressez-vous à l'autorité ci-dessous");
  });
});
