import { describe, expect, it } from "vitest";

import { explorerCopy } from "../../src/explorer/copy.ts";
import {
  availableCountryCodes,
  countryOptionsHtml,
  EXPLORER_FALLBACK_COUNTRIES,
  roleOptionsHtml,
  statusOptionsHtml,
} from "../../src/explorer/filters.ts";

const en = explorerCopy("global", "en");
const fr = explorerCopy("global", "fr");

describe("availableCountryCodes", () => {
  it("lists the counted countries", () => {
    expect(availableCountryCodes({ FR: 3, DE: 1 })).toEqual(["FR", "DE"]);
  });

  it("falls back to the legacy list without counts", () => {
    expect(availableCountryCodes({})).toEqual([...EXPLORER_FALLBACK_COUNTRIES]);
    expect(availableCountryCodes(null)).toEqual([...EXPLORER_FALLBACK_COUNTRIES]);
  });

  it("keeps the fallback list of shared.js", () => {
    expect(EXPLORER_FALLBACK_COUNTRIES).toEqual([
      "DE",
      "ES",
      "AT",
      "PL",
      "FR",
      "NL",
      "BE",
      "LU",
      "GR",
      "CH",
      "PT",
      "DK",
      "SE",
      "SI",
      "FI",
      "IE",
      "LV",
      "LT",
      "HU",
    ]);
  });
});

describe("countryOptionsHtml", () => {
  it("sorts the countries by their name in the language and marks the selected one", () => {
    expect(countryOptionsHtml(["DE", "AT", "FR"], "FR", en, "en")).toBe(
      '<option value="">All countries</option>' +
        '<option value="AT">Austria</option>' +
        '<option value="FR" selected>France</option>' +
        '<option value="DE">Germany</option>',
    );
  });

  it("sorts with the French collation in French", () => {
    expect(countryOptionsHtml(["DE", "AT"], "", fr, "fr")).toBe(
      '<option value="">Tous les pays</option>' +
        '<option value="DE">Allemagne</option>' +
        '<option value="AT">Autriche</option>',
    );
  });

  it("escapes a hostile code", () => {
    expect(countryOptionsHtml(['"><x'], "", en, "en")).toContain(
      '<option value="&quot;&gt;&lt;x">',
    );
  });
});

describe("roleOptionsHtml", () => {
  it("lists CPO and EMSP after the empty choice", () => {
    expect(roleOptionsHtml("EMSP", en)).toBe(
      '<option value="">All roles</option>' +
        '<option value="CPO">CPO</option>' +
        '<option value="EMSP" selected>EMSP</option>',
    );
  });
});

describe("statusOptionsHtml", () => {
  it("lists the legacy statuses with their labels", () => {
    expect(statusOptionsHtml("ACTIVE", fr, "fr")).toBe(
      '<option value="">Tous les statuts</option>' +
        '<option value="ACTIVE" selected>Actif</option>' +
        '<option value="INACTIVE">Inactif</option>' +
        '<option value="RESERVED">Réservé</option>' +
        '<option value="UNKNOWN">Inconnu</option>',
    );
  });
});
