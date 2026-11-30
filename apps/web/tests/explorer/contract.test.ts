import { describe, expect, it } from "vitest";
import { explorerScopeAttributes, type ExplorerScope } from "../../src/explorer/contract.ts";

describe("explorerScopeAttributes", () => {
  it("marks the global explorer with its scope only", () => {
    const scope: ExplorerScope = { kind: "global" };

    expect(explorerScopeAttributes(scope)).toEqual({ "data-explorer-scope": "global" });
  });

  it("marks a country explorer with its country, upper-cased, and its language", () => {
    const scope: ExplorerScope = { kind: "country", countryCode: "fr", lang: "fr" };

    expect(explorerScopeAttributes(scope)).toEqual({
      "data-explorer-scope": "country",
      "data-explorer-country": "FR",
      "data-explorer-lang": "fr",
    });
  });
});
