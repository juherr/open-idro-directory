// Port of the legacy explorer-core tests of apps/api (removed in #144): same
// cases and assertions, adapted to the TypeScript signatures, plus the cases
// the types make explicit (the explorer scope, the typed party query).
import {
  createApiClient,
  createDirectoryApi,
  type ApiFetcher,
} from "@open-idro-directory/api-client";
import { describe, expect, it } from "vitest";

import { explorerScopeAttributes, type ExplorerScope } from "../../src/explorer/contract.ts";
import {
  authorityLevelLabel,
  countryPagePath,
  createExplorerSearchScope,
  createSearchScope,
  existingCountryPagePath,
  explorerLanguage,
  formatEnum,
  formatIdentifier,
  normalizeIdentifierInput,
  observationTypeLabel,
  readExplorerScope,
  statusLabel,
  type SearchState,
} from "../../src/explorer/core.ts";
import type { Lang } from "../../src/i18n/lang.ts";
import { SHARED_COPY } from "../../src/i18n/shared.ts";

const emptyState: SearchState = { q: "", country: "", role: "", status: "" };

/** The scope a page's markup carries, read back as the browser script does. */
function scopeOf(attributes: Record<string, string>): ExplorerScope {
  return readExplorerScope((name) => attributes[name] ?? null);
}

describe("explorerLanguage (pageLanguage of the legacy core)", () => {
  it("takes the country page language from its scope, not the stored one", () => {
    expect(explorerLanguage({ kind: "country", countryCode: "FR", lang: "en" }, "fr")).toBe("en");
  });

  it("keeps a French country page in French", () => {
    expect(explorerLanguage({ kind: "country", countryCode: "FR", lang: "fr" }, "en")).toBe("fr");
  });

  it.each(["de", "", undefined])("falls back to English on a country page for %j", (lang) => {
    const attributes: Record<string, string> = {
      "data-explorer-scope": "country",
      "data-explorer-country": "FR",
    };
    if (lang !== undefined) attributes["data-explorer-lang"] = lang;
    expect(explorerLanguage(scopeOf(attributes), "fr")).toBe("en");
  });

  it("keeps the stored language outside a country page", () => {
    expect(explorerLanguage({ kind: "global" }, "fr")).toBe("fr");
  });
});

describe("readExplorerScope", () => {
  it.each<ExplorerScope>([
    { kind: "global" },
    { kind: "country", countryCode: "FR", lang: "fr" },
    { kind: "country", countryCode: "DE", lang: "en" },
  ])("reads back the attributes of %j", (scope) => {
    expect(scopeOf(explorerScopeAttributes(scope))).toEqual(scope);
  });

  it("reads markup without a scope, or a country scope without a country, as global", () => {
    expect(scopeOf({})).toEqual({ kind: "global" });
    expect(scopeOf({ "data-explorer-scope": "country", "data-explorer-lang": "fr" })).toEqual({
      kind: "global",
    });
    expect(scopeOf({ "data-explorer-scope": "global", "data-explorer-country": "FR" })).toEqual({
      kind: "global",
    });
  });
});

describe("normalizeIdentifierInput", () => {
  it.each([
    ["FR-AB1", { countryCode: "FR", partyId: "AB1", emobilityId: "FRAB1" }],
    ["FR*AB1", { countryCode: "FR", partyId: "AB1", emobilityId: "FRAB1" }],
    ["frab1", { countryCode: "FR", partyId: "AB1", emobilityId: "FRAB1" }],
    ["  fr-ab1  ", { countryCode: "FR", partyId: "AB1", emobilityId: "FRAB1" }],
    ["FRA*B", { countryCode: "FR", partyId: "A*B", emobilityId: "FRA*B" }],
  ])("normalizes %j", (input, expected) => {
    expect(normalizeIdentifierInput(input)).toEqual(expected);
  });

  it.each(["fr ab1", "FR-AB", "FR-AB12", "F1-AB1", "IONITY", "", "FR--AB1", "FR-A*B"])(
    "rejects %j",
    (input) => {
      expect(normalizeIdentifierInput(input)).toBeNull();
    },
  );
});

describe("explorer scope (characterization of /explore/)", () => {
  const scope = createSearchScope({ basePath: "/explore/" });

  it("defaults to the explorer base path", () => {
    expect(createSearchScope().buildPageUrl({ ...emptyState, q: "x" })).toBe("/explore/?q=x");
  });

  it("reads q, country, role and status verbatim from the search string", () => {
    expect(scope.readState("?q=%20ionity%20&country=DE&role=CPO&status=ACTIVE&x=1")).toEqual({
      q: " ionity ",
      country: "DE",
      role: "CPO",
      status: "ACTIVE",
    });
    expect(scope.readState("")).toEqual(emptyState);
  });

  it("builds the default parties path", () => {
    expect(scope.buildApiPath(emptyState)).toBe("/api/v1/parties?limit=25");
  });

  it("orders params country, role, status, q, limit and trims q", () => {
    expect(
      scope.buildApiPath({ q: "  ionity ", country: "DE", role: "CPO", status: "ACTIVE" }),
    ).toBe("/api/v1/parties?country=DE&role=CPO&status=ACTIVE&q=ionity&limit=25");
  });

  it("searches an identifier-looking query by emobilityId", () => {
    expect(scope.buildApiPath({ ...emptyState, q: "fr-ab1", role: "EMSP" })).toBe(
      "/api/v1/parties?role=EMSP&emobilityId=FRAB1&limit=25",
    );
  });

  it("appends the cursor last, only when given", () => {
    const state = { ...emptyState, q: "a b" };
    expect(scope.buildApiPath(state, "c1")).toBe("/api/v1/parties?q=a+b&limit=25&cursor=c1");
    expect(scope.buildApiPath(state, null)).toBe("/api/v1/parties?q=a+b&limit=25");
    expect(scope.buildApiPath(state, "")).toBe("/api/v1/parties?q=a+b&limit=25");
  });

  it("builds the page URL with q untrimmed and no question mark when empty", () => {
    expect(scope.buildPageUrl(emptyState)).toBe("/explore/");
    expect(
      scope.buildPageUrl({ q: " fr-ab1 ", country: "FR", role: "CPO", status: "ACTIVE" }),
    ).toBe("/explore/?q=+fr-ab1+&country=FR&role=CPO&status=ACTIVE");
    expect(scope.buildPageUrl({ ...emptyState, status: "RESERVED" })).toBe(
      "/explore/?status=RESERVED",
    );
  });

  it("resolves identifier-looking queries only", () => {
    expect(scope.resolvePath("FR*AB1")).toBe("/api/v1/resolve/FRAB1");
    expect(scope.resolvePath("FRA*B")).toBe("/api/v1/resolve/FRA*B");
    expect(scope.resolvePath("ionity")).toBeNull();
    expect(scope.resolvePath("")).toBeNull();
  });

  it("plans a search plus resolve for any identifier, whatever its country", () => {
    expect(scope.planQuery({ ...emptyState, q: "DE*ABC", country: "FR" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?country=FR&emobilityId=DEABC&limit=25",
      resolvePath: "/api/v1/resolve/DEABC",
    });
    expect(scope.planQuery({ ...emptyState, q: "ionity" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?q=ionity&limit=25",
      resolvePath: null,
    });
  });
});

describe("fixed-country scope", () => {
  const scope = createSearchScope({ fixedCountry: "fr", basePath: "/countries/fr/" });

  it("derives the country page as base path when none is given", () => {
    const derived = createSearchScope({ fixedCountry: "fr" });
    expect(derived.basePath).toBe("/countries/fr/");
    expect(derived.buildPageUrl(emptyState)).toBe("/countries/fr/");
    expect(derived.buildPageUrl({ ...emptyState, q: "x", role: "CPO" })).toBe(
      "/countries/fr/?q=x&role=CPO",
    );
  });

  it("falls back to the explorer path for an invalid fixed country", () => {
    const invalid = createSearchScope({ fixedCountry: "f1" });
    expect(invalid.basePath).toBe("/explore/");
    expect(invalid.buildPageUrl({ ...emptyState, q: "x" })).toBe("/explore/?q=x");
  });

  it("normalizes the fixed country to upper case", () => {
    expect(scope.fixedCountry).toBe("FR");
    expect(createSearchScope().fixedCountry).toBeNull();
  });

  it("ignores the country of the search string", () => {
    expect(scope.readState("?country=DE&q=x&role=CPO")).toEqual({
      q: "x",
      country: "FR",
      role: "CPO",
      status: "",
    });
  });

  it("always forces the fixed country into API paths", () => {
    expect(scope.buildApiPath(emptyState)).toBe("/api/v1/parties?country=FR&limit=25");
    expect(scope.buildApiPath({ ...emptyState, country: "DE", q: "x" }, "c2")).toBe(
      "/api/v1/parties?country=FR&q=x&limit=25&cursor=c2",
    );
  });

  it("never writes the country to the page URL", () => {
    expect(scope.buildPageUrl({ q: "x", country: "DE", role: "CPO", status: "ACTIVE" })).toBe(
      "/countries/fr/?q=x&role=CPO&status=ACTIVE",
    );
    expect(scope.buildPageUrl({ ...emptyState, country: "FR" })).toBe("/countries/fr/");
  });

  it("searches and resolves a same-country identifier as the explorer does", () => {
    expect(scope.planQuery({ ...emptyState, q: "fr*ab1", status: "ACTIVE" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?country=FR&status=ACTIVE&emobilityId=FRAB1&limit=25",
      resolvePath: "/api/v1/resolve/FRAB1",
    });
    expect(scope.resolvePath("FR-AB1")).toBe("/api/v1/resolve/FRAB1");
  });

  it("reports a foreign identifier instead of searching or resolving it", () => {
    expect(scope.planQuery({ ...emptyState, q: "de*abc" })).toEqual({
      kind: "foreign-identifier",
      countryCode: "DE",
      emobilityId: "DEABC",
    });
    expect(scope.resolvePath("DE*ABC")).toBeNull();
  });

  it("searches a plain text query within the fixed country", () => {
    expect(scope.planQuery({ ...emptyState, q: "ionity" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?country=FR&q=ionity&limit=25",
      resolvePath: null,
    });
  });

  it("never builds an API or resolve path for a foreign identifier", () => {
    expect(scope.buildApiPath({ ...emptyState, q: "DE*ABC" }, "c1")).toBeNull();
    expect(scope.buildApiPath({ ...emptyState, q: "DE-ABC" })).toBeNull();
    expect(scope.resolvePath("DE-ABC")).toBeNull();
  });
});

describe("fixed-country scope in a page language", () => {
  const french = createSearchScope({ fixedCountry: "fr", lang: "fr" });

  it("keeps lang=fr in the page URL of a French country page", () => {
    expect(french.buildPageUrl(emptyState)).toBe("/countries/fr/?lang=fr");
    expect(french.buildPageUrl({ q: "x", country: "DE", role: "CPO", status: "ACTIVE" })).toBe(
      "/countries/fr/?lang=fr&q=x&role=CPO&status=ACTIVE",
    );
  });

  it("keeps lang=fr after reading the page URL back", () => {
    const url = french.buildPageUrl({ ...emptyState, q: "ionity", status: "ACTIVE" });
    const state = french.readState(new URL(url, "https://example.test").search);
    expect(state).toEqual({ q: "ionity", country: "FR", role: "", status: "ACTIVE" });
    expect(french.buildPageUrl(state)).toBe(url);
  });

  it.each([["en"], [undefined], ["xx"]])(
    "adds no lang to the page URL for the language %j",
    (lang) => {
      const scope = createSearchScope({ fixedCountry: "fr", lang });
      expect(scope.buildPageUrl(emptyState)).toBe("/countries/fr/");
      expect(scope.buildPageUrl({ ...emptyState, q: "x", role: "CPO" })).toBe(
        "/countries/fr/?q=x&role=CPO",
      );
    },
  );

  it("leaves API paths and the explorer URL without lang", () => {
    expect(french.buildApiPath({ ...emptyState, q: "x" })).toBe(
      "/api/v1/parties?country=FR&q=x&limit=25",
    );
    const explorer = createSearchScope({ lang: "fr" });
    expect(explorer.buildPageUrl({ ...emptyState, q: "x" })).toBe("/explore/?q=x");
  });
});

describe("fixed-country scope with known countries", () => {
  const scope = createSearchScope({
    fixedCountry: "FR",
    basePath: "/countries/fr/",
    knownCountries: ["FR", "DE", "NL"],
  });

  it("searches a compact name with an unknown prefix as text in the fixed country", () => {
    expect(scope.planQuery({ ...emptyState, q: "TESLA" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?country=FR&q=TESLA&limit=25",
      resolvePath: null,
    });
    expect(scope.resolvePath("tesla")).toBeNull();
  });

  it("reports a compact identifier with a known foreign prefix", () => {
    expect(scope.planQuery({ ...emptyState, q: "deabc" })).toEqual({
      kind: "foreign-identifier",
      countryCode: "DE",
      emobilityId: "DEABC",
    });
    const path = scope.buildApiPath({ ...emptyState, q: "DEABC" }, "c1");
    expect(path ?? "").not.toContain("emobilityId=DE");
  });

  it.each(["XY*ABC", "XY-ABC", "DE*ABC"])(
    "reports %j, whose separator makes it an identifier, as foreign",
    (q) => {
      expect(scope.planQuery({ ...emptyState, q })).toMatchObject({
        kind: "foreign-identifier",
      });
      expect(scope.buildApiPath({ ...emptyState, q }, "c1")).toBeNull();
      expect(scope.resolvePath(q)).toBeNull();
    },
  );

  it("still searches and resolves a compact identifier of the fixed country", () => {
    expect(scope.planQuery({ ...emptyState, q: "frab1" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?country=FR&emobilityId=FRAB1&limit=25",
      resolvePath: "/api/v1/resolve/FRAB1",
    });
  });

  it("leaves the explorer unaffected by known countries", () => {
    const explorer = createSearchScope({ knownCountries: ["FR"] });
    expect(explorer.planQuery({ ...emptyState, q: "TESLA" })).toEqual({
      kind: "search",
      searchPath: "/api/v1/parties?emobilityId=TESLA&limit=25",
      resolvePath: "/api/v1/resolve/TESLA",
    });
  });
});

describe("createExplorerSearchScope", () => {
  it("searches every country from /explore/ in the global scope", () => {
    const scope = createExplorerSearchScope({ kind: "global" });
    expect(scope.fixedCountry).toBeNull();
    expect(scope.basePath).toBe("/explore/");
    expect(scope.buildPageUrl({ ...emptyState, q: "x", country: "DE" })).toBe(
      "/explore/?q=x&country=DE",
    );
  });

  it("pins a country scope to its country page, in its language", () => {
    const scope = createExplorerSearchScope({ kind: "country", countryCode: "fr", lang: "fr" });
    expect(scope.fixedCountry).toBe("FR");
    expect(scope.basePath).toBe("/countries/fr/");
    expect(scope.buildPageUrl({ ...emptyState, q: "x", country: "DE" })).toBe(
      "/countries/fr/?lang=fr&q=x",
    );
    expect(scope.buildApiPath({ ...emptyState, q: "x" })).toBe(
      "/api/v1/parties?country=FR&q=x&limit=25",
    );
  });

  it("keeps an English country page without lang", () => {
    const scope = createExplorerSearchScope({ kind: "country", countryCode: "DE", lang: "en" });
    expect(scope.buildPageUrl({ ...emptyState, q: "x" })).toBe("/countries/de/?q=x");
  });

  it("passes the known countries to a country scope", () => {
    const scope = createExplorerSearchScope(
      { kind: "country", countryCode: "FR", lang: "en" },
      { knownCountries: ["FR", "DE"] },
    );
    expect(scope.planQuery({ ...emptyState, q: "deabc" })).toMatchObject({
      kind: "foreign-identifier",
    });
    expect(scope.planQuery({ ...emptyState, q: "TESLA" })).toMatchObject({
      kind: "search",
      resolvePath: null,
    });
  });
});

describe("buildPartyQuery and resolveIdentifier (the typed client calls)", () => {
  const explorer = createSearchScope();
  const france = createSearchScope({ fixedCountry: "fr", knownCountries: ["FR", "DE"] });

  /** The path and sorted params the typed client requests for `query`. */
  async function requested(query: Parameters<ReturnType<typeof createDirectoryApi>["parties"]>[0]) {
    const urls: URL[] = [];
    const fetcher: ApiFetcher = async (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input.toString()));
      return Response.json({
        data: [],
        pagination: { nextCursor: null },
        meta: {
          datasetReleaseId: "r1",
          generatedAt: "2026-11-01T00:00:00.000Z",
          schemaVersion: "1.4.0",
        },
      });
    };
    const api = createDirectoryApi(createApiClient({ fetch: fetcher, baseUrl: "https://x.test" }));
    await api.parties(query);
    const [url] = urls;
    return url ? sortedParams(url.pathname, url.searchParams) : null;
  }

  function sortedParams(pathname: string, params: URLSearchParams) {
    return { pathname, params: [...params.entries()].sort(([a], [b]) => a.localeCompare(b)) };
  }

  function pathParams(path: string | null) {
    const url = new URL(path ?? "", "https://x.test");
    return sortedParams(url.pathname, url.searchParams);
  }

  it.each<[string, SearchState, ReturnType<typeof createSearchScope>, string | null]>([
    ["explorer", emptyState, explorer, null],
    ["explorer", { q: "  ionity ", country: "DE", role: "CPO", status: "ACTIVE" }, explorer, "c1"],
    ["explorer", { ...emptyState, q: "fr-ab1", role: "EMSP" }, explorer, null],
    ["fixed-country", { ...emptyState, country: "DE", q: "a b" }, france, "c2"],
    ["fixed-country", { ...emptyState, q: "TESLA", status: "REVOKED" }, france, ""],
  ])("requests what buildApiPath shows (%s scope, %j)", async (_label, state, scope, cursor) => {
    const query = scope.buildPartyQuery(state, cursor);
    expect(query).not.toBeNull();
    if (!query) return;
    expect(await requested(query)).toEqual(pathParams(scope.buildApiPath(state, cursor)));
  });

  it("sets only the params that have a value", () => {
    expect(explorer.buildPartyQuery(emptyState)).toEqual({ limit: 25 });
  });

  it("builds no query for a foreign identifier", () => {
    expect(france.buildPartyQuery({ ...emptyState, q: "DE*ABC" }, "c1")).toBeNull();
  });

  it("resolves the identifier of resolvePath, unencoded", () => {
    expect(explorer.resolveIdentifier("fra*b")).toBe("FRA*B");
    expect(explorer.resolveIdentifier("ionity")).toBeNull();
    expect(france.resolveIdentifier("DE-ABC")).toBeNull();
    expect(france.resolveIdentifier("fr-ab1")).toBe("FRAB1");
  });
});

describe("countryPagePath", () => {
  it.each([
    ["FR", "/countries/fr/"],
    ["de", "/countries/de/"],
  ])("links %j to its country page", (code, expected) => {
    expect(countryPagePath(code)).toBe(expected);
  });

  it.each(["", "F", "FRA", "F1", "../", '"x', null, undefined])(
    "returns null for %j, which is not a country code",
    (code) => {
      expect(countryPagePath(code as string)).toBeNull();
    },
  );

  it.each([
    ["fr", "/countries/de/?lang=fr"],
    ["en", "/countries/de/"],
    [undefined, "/countries/de/"],
    ["xx", "/countries/de/"],
  ])("links in the language %j as %j", (lang, expected) => {
    expect(countryPagePath("DE", lang)).toBe(expected);
  });

  it("returns null for an invalid code whatever the language", () => {
    expect(countryPagePath("F1", "fr")).toBeNull();
  });
});

describe("existingCountryPagePath", () => {
  const counts = { DE: 3349, FR: 769, BG: 0 };

  it.each([
    ["DE", "/countries/de/"],
    ["de", "/countries/de/"],
    ["Fr", "/countries/fr/"],
  ])("links %j, counted in the stats, to its country page", (code, expected) => {
    expect(existingCountryPagePath(code, counts)).toBe(expected);
  });

  it.each(["IT", "it", "BG", "bg"])(
    "returns null for %j, which has no identifier and so no country page",
    (code) => {
      expect(existingCountryPagePath(code, counts)).toBeNull();
    },
  );

  it("returns null when the counts are unknown", () => {
    expect(existingCountryPagePath("DE", null)).toBeNull();
    expect(existingCountryPagePath("DE", {})).toBeNull();
  });

  it("returns null for a value that is not a country code", () => {
    expect(existingCountryPagePath("../", { "../": 1 })).toBeNull();
  });

  it("links in the page language", () => {
    expect(existingCountryPagePath("DE", counts, "fr")).toBe("/countries/de/?lang=fr");
    expect(existingCountryPagePath("DE", counts, "en")).toBe("/countries/de/");
    expect(existingCountryPagePath("IT", counts, "fr")).toBeNull();
  });
});

describe("planQuery search path", () => {
  // The explorer runs `searchPath` for a new search and `buildApiPath` with
  // a cursor for "load more": both must describe the same first page.
  const explorer = createSearchScope({ basePath: "/explore/" });
  const france = createSearchScope({ fixedCountry: "fr", basePath: "/countries/fr/" });

  it.each([
    ["explorer", { ...emptyState, q: "ionity" }, explorer],
    ["explorer", { ...emptyState, q: "DE*ABC" }, explorer],
    ["fixed-country", { ...emptyState, role: "CPO" }, france],
    ["fixed-country", { ...emptyState, q: "fr-ab1", status: "ACTIVE" }, france],
  ])("equals the first-page API path (%s scope, %j)", (_label, state, scope) => {
    const plan = scope.planQuery(state);
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.searchPath).toBe(scope.buildApiPath(state, null));
  });
});

describe("enum labels of the detail panel", () => {
  // The legacy test compared with COUNTRY_PAGE_COPY; these labels now come
  // from SHARED_COPY, which tests/i18n/legacy-parity.test.ts compares with it.
  const { en, fr } = SHARED_COPY;

  it.each(Object.entries(en.authorityLevel))(
    "words the English authority level %s as the country page does",
    (value, label) => {
      expect(authorityLevelLabel(value, "en")).toBe(label);
    },
  );

  it.each(Object.entries(fr.authorityLevel))(
    "words the French authority level %s as the country page does",
    (value, label) => {
      expect(authorityLevelLabel(value, "fr")).toBe(label);
    },
  );

  it.each(Object.entries(en.observationType))(
    "words the English observation type %s as the country page does",
    (value, label) => {
      expect(observationTypeLabel(value, "en")).toBe(label);
    },
  );

  it.each(Object.entries(fr.observationType))(
    "words the French observation type %s as the country page does",
    (value, label) => {
      expect(observationTypeLabel(value, "fr")).toBe(label);
    },
  );

  it("translates the same values in both languages", () => {
    expect(Object.keys(en.authorityLevel).sort()).toEqual(Object.keys(fr.authorityLevel).sort());
    expect(Object.keys(en.observationType).sort()).toEqual(Object.keys(fr.observationType).sort());
  });

  it.each<Lang>(["en", "fr"])("falls back to formatEnum for an unknown value in %s", (lang) => {
    expect(authorityLevelLabel("NEW_LEVEL", lang)).toBe("New level");
    expect(observationTypeLabel("NEW_TYPE", lang)).toBe("New type");
  });

  it.each<Lang>(["en", "fr"])("falls back to formatEnum for an inherited key in %s", (lang) => {
    expect(authorityLevelLabel("toString", lang)).toBe("Tostring");
    expect(observationTypeLabel("constructor", lang)).toBe("Constructor");
  });

  it.each<Lang>(["en", "fr"])("shows a dash for a missing value in %s", (lang) => {
    expect(authorityLevelLabel(null, lang)).toBe("—");
    expect(observationTypeLabel(undefined, lang)).toBe("—");
  });

  it("formats a scheme as before", () => {
    expect(formatEnum("EMI3_PARTY_ID")).toBe("Emi3 party id");
    expect(formatEnum("")).toBe("—");
  });
});

describe("statusLabel (statusLabel of shared.js)", () => {
  it("words a known status from the shared dictionary", () => {
    expect(statusLabel("ACTIVE", "en")).toBe("Active");
    expect(statusLabel("RESERVED", "fr")).toBe("Réservé");
  });

  it.each<Lang>(["en", "fr"])("shows a dash for a missing status in %s", (lang) => {
    expect(statusLabel("", lang)).toBe("—");
    expect(statusLabel(null, lang)).toBe("—");
  });

  it("falls back to formatEnum for an unknown status", () => {
    expect(statusLabel("ON_HOLD", "fr")).toBe("On hold");
  });
});

describe("formatIdentifier (formatIdentifier of shared.js)", () => {
  it("joins the country code and the party id", () => {
    expect(formatIdentifier("FR", "SHR")).toBe("FR-SHR");
  });

  it("keeps the country code alone without a party id", () => {
    expect(formatIdentifier("FR", null)).toBe("FR");
    expect(formatIdentifier("", "SHR")).toBe("");
  });
});
