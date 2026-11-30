import { describe, expect, it } from "vitest";
import { LEGACY_TRANSITION_SCRIPTS } from "../../operations/route-table.js";
import { transitionPorts, upstreamFor } from "./routing.js";

describe("upstreamFor", () => {
  it.each(["/", "/explore/", "/countries/fr/", "/api/v1/health", "/shared.js"])(
    "sends %s to the legacy server before the cutover",
    (path) => {
      expect(upstreamFor(path, { phase: "legacy", build: "a" })).toBe("legacy");
    },
  );

  it("sends /_astro/* to the deployed build before the cutover too", () => {
    expect(upstreamFor("/_astro/page.js", { phase: "legacy", build: "b" })).toBe("astro-b");
  });

  it.each([
    ["/", "astro-a"],
    ["/explore/", "astro-a"],
    ["/countries/fr/?lang=en", "astro-a"],
    ["/_astro/page.js", "astro-a"],
    ["/styles.css", "astro-a"],
    ["/api/v1/parties?q=x", "legacy"],
    ["/docs", "legacy"],
    ["/openapi.json", "legacy"],
  ])("sends %s to %s after the cutover", (path, upstream) => {
    expect(upstreamFor(path, { phase: "astro", build: "a" })).toBe(upstream);
  });

  it.each(LEGACY_TRANSITION_SCRIPTS)("keeps %s on the API after the cutover", (path) => {
    expect(upstreamFor(path, { phase: "astro", build: "b" })).toBe("legacy");
  });

  it("sends the website to the deployed build", () => {
    expect(upstreamFor("/countries/fr/", { phase: "astro", build: "b" })).toBe("astro-b");
  });
});

describe("transitionPorts", () => {
  it.each([undefined, ""])("uses 8790-8793 when E2E_TRANSITION_PORT is %j", (value) => {
    expect(transitionPorts({ E2E_TRANSITION_PORT: value })).toEqual({
      proxy: 8790,
      legacy: 8791,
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
