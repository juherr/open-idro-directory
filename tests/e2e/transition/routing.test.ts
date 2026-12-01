import { describe, expect, it } from "vitest";
import { LEGACY_TRANSITION_SCRIPTS } from "../../operations/route-table.js";
import { transitionPorts, upstreamFor } from "./routing.js";

describe("upstreamFor", () => {
  it.each([
    ["/", "astro-a"],
    ["/explore/", "astro-a"],
    ["/countries/fr/?lang=en", "astro-a"],
    ["/_astro/page.js", "astro-a"],
    ["/styles.css", "astro-a"],
    ["/api/v1/parties?q=x", "api"],
    ["/docs", "api"],
    ["/openapi.json", "api"],
  ])("sends %s to %s", (path, upstream) => {
    expect(upstreamFor(path, { build: "a" })).toBe(upstream);
  });

  it.each(LEGACY_TRANSITION_SCRIPTS)("keeps %s on the API", (path) => {
    expect(upstreamFor(path, { build: "b" })).toBe("api");
  });

  it("sends the website to the deployed build", () => {
    expect(upstreamFor("/countries/fr/", { build: "b" })).toBe("astro-b");
    expect(upstreamFor("/_astro/page.js", { build: "b" })).toBe("astro-b");
  });
});

describe("transitionPorts", () => {
  it.each([undefined, ""])("uses 8790-8793 when E2E_TRANSITION_PORT is %j", (value) => {
    expect(transitionPorts({ E2E_TRANSITION_PORT: value })).toEqual({
      proxy: 8790,
      api: 8791,
      "astro-a": 8792,
      "astro-b": 8793,
    });
  });

  it("starts from E2E_TRANSITION_PORT", () => {
    expect(transitionPorts({ E2E_TRANSITION_PORT: "9100" })).toMatchObject({
      proxy: 9100,
      "astro-b": 9103,
    });
  });

  it.each(["abc", "0", "64533"])("refuses E2E_TRANSITION_PORT=%j", (value) => {
    expect(() => transitionPorts({ E2E_TRANSITION_PORT: value })).toThrow(/E2E_TRANSITION_PORT/);
  });
});
