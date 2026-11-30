// TEMPORARY until #144 removes the legacy frontend of apps/api: the country
// page must keep the legacy wording, so src/country/copy.ts is compared with
// COUNTRY_PAGE_COPY. Like tests/i18n/legacy-parity.test.ts, this is a place
// of apps/web allowed to read apps/api; delete it with the legacy pages.
import { describe, expect, it } from "vitest";

import {
  COUNTRY_PAGE_COPY,
  type EmptyState,
} from "../../../api/src/http/pages/country-page-copy.ts";
import { countrySummaryPayload } from "../../../api/src/application/mappers.ts";
import * as legacyFixtures from "../../../api/tests/support/country-fixtures.ts";
import { COUNTRY_COPY } from "../../src/country/copy.ts";
import { SHARED_COPY } from "../../src/i18n/shared.ts";
import * as fixtures from "./fixtures.ts";

const languages = ["en", "fr"] as const;

/** Every leaf key path of a dictionary with its value, nested objects included. */
function leaves(value: object, prefix = ""): [string, unknown][] {
  return Object.entries(value).flatMap(([key, entry]) =>
    entry && typeof entry === "object"
      ? leaves(entry as object, `${prefix}${key}.`)
      : [[`${prefix}${key}`, entry] as [string, unknown]],
  );
}

const EMPTY_STATES: EmptyState[] = (["unlisted", "unretrieved", "partial", "retrieved"] as const)
  .flatMap((kind) => [1, 2].map((lists) => ({ kind, lists })))
  .flatMap(({ kind, lists }) =>
    [false, true].map((several) => ({ holder: "Holder", several, name: "Ireland", kind, lists })),
  );

/** The arguments every function of the dictionaries is compared on. */
const SAMPLE_ARGUMENTS: Record<string, unknown[][]> = {
  "empty.explanation": EMPTY_STATES.map((state) => [state]),
  "empty.ask": [[false], [true]],
  "sources.observationsIn": [["IE"]],
  "links.explorer": [["Ireland"]],
  "links.generated": [["2026-11-16 06:00 UTC"]],
  "meta.description": [["Ireland"]],
  "meta.authorities": [["EV Roam and TII"]],
};

/** What a leaf says: its text, or what a function says on every sample. */
function wording(path: string, value: unknown): unknown {
  if (typeof value !== "function") return value;
  const samples = SAMPLE_ARGUMENTS[path];
  if (!samples) throw new Error(`No sample arguments for ${path}`);
  return samples.map((args) => (value as (...args: unknown[]) => unknown)(...args));
}

// The search strings, deliberately not ported: they belong to the explorer
// component (src/explorer/copy.ts).
const NOT_PORTED = [
  "title",
  "scope",
  "placeholder",
  "searchBtn",
  "request",
  "copy",
  "openJson",
  "showApiLabel",
  "resolved",
  "viewProvenance",
  "colId",
  "colName",
  "colCountry",
  "colStatus",
  "colRoles",
  "loading",
  "emptyTitle",
  "emptyBody",
  "more",
  "close",
  "detailLabel",
  "conflict",
  "legalName",
  "authority",
  "roles",
  "lastSeen",
  "website",
  "provenance",
  "provenanceSub",
].map((key) => `search.${key}`);

describe.each(languages)("src/country/copy.ts against COUNTRY_PAGE_COPY (%s)", (lang) => {
  const shared = SHARED_COPY[lang];
  // Legacy keys the web app takes from src/i18n/shared.ts.
  const sharedKeys: Record<string, unknown> = {
    "meta.home": shared.nav.home,
    "nav.countries": shared.nav.countries,
    "nav.trust": shared.nav.trust,
    ...Object.fromEntries(
      (["status", "authorityLevel", "observationType"] as const).flatMap((group) =>
        Object.entries(shared[group]).map(([key, text]) => [`${group}.${key}`, text]),
      ),
    ),
  };
  const notPorted = (path: string) => NOT_PORTED.includes(path);

  const legacy = leaves(COUNTRY_PAGE_COPY[lang]);
  const copy = new Map(leaves(COUNTRY_COPY[lang]));

  it("words every legacy key like the country or the shared dictionary", () => {
    expect(legacy.length).toBeGreaterThan(50);
    for (const [path, value] of legacy) {
      if (notPorted(path)) continue;
      const actual = path in sharedKeys ? sharedKeys[path] : copy.get(path);
      expect({ path, text: wording(path, actual) }).toEqual({ path, text: wording(path, value) });
    }
  });

  it("ports only the search strings out of the country dictionary", () => {
    const legacyPaths = new Set(legacy.map(([path]) => path));
    expect([...copy.keys()].filter((path) => !legacyPaths.has(path))).toEqual([]);
    expect([...copy.keys()].filter((path) => path in sharedKeys)).toEqual([]);
    expect(
      legacy
        .map(([path]) => path)
        .filter((path) => !copy.has(path) && !(path in sharedKeys) && !notPorted(path)),
    ).toEqual([]);
    expect(legacy.map(([path]) => path).filter((path) => path.startsWith("search."))).toEqual(
      NOT_PORTED,
    );
  });
});

describe("tests/country/fixtures.ts against the legacy country fixtures", () => {
  const nlNap = { id: "nl-nap", name: "NL NAP", jurisdictions: ["NL"] };
  const hostile = { javascript: "javascript:alert(1)", name: '<script>alert("x")</script>' };
  const overrides = {
    authority_homepage_url: hostile.javascript,
    registry_url: hostile.javascript,
    last_successful_at: null,
    freshness_status: "",
    name: hostile.name,
  };

  it.each([
    ["CY", "noStats"],
    ["NL", "noStats"],
    ["IE", "noStats"],
    ["IE", "irishStats"],
  ] as const)("summarizes %s with %s like countrySummaryPayload", (code, stats) => {
    const legacy = countrySummaryPayload(
      code,
      legacyFixtures.sources,
      legacyFixtures[stats],
      legacyFixtures.release,
    );
    expect(fixtures.summaryOf(code, fixtures.sources, fixtures[stats])).toEqual(legacy);
  });

  it("applies the source overrides like sourceRow", () => {
    const legacy = countrySummaryPayload(
      "NL",
      [...legacyFixtures.sources, legacyFixtures.sourceRow("nl-nap", nlNap, overrides)],
      legacyFixtures.noStats,
      legacyFixtures.release,
    );
    const web = fixtures.summaryOf("NL", [
      ...fixtures.sources,
      fixtures.source("nl-nap", nlNap, overrides),
    ]);
    expect(web).toEqual(legacy);
  });
});
