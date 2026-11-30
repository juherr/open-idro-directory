import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { productionFrontend, readWebRoutes } from "../../scripts/ci/production-frontend.js";

const ROOT = resolve(import.meta.dirname, "../..");

describe("productionFrontend", () => {
  it("is legacy while the web configuration lacks idro.juherr.dev/*", () => {
    expect(productionFrontend(readWebRoutes(ROOT))).toBe("legacy");
    expect(productionFrontend(undefined)).toBe("legacy");
    expect(productionFrontend([])).toBe("legacy");
  });

  it("is astro once the cutover adds idro.juherr.dev/* to the web configuration", () => {
    expect(productionFrontend([{ pattern: "idro.juherr.dev/*", zone_name: "juherr.dev" }])).toBe(
      "astro",
    );
    expect(productionFrontend(["idro.juherr.dev/*"])).toBe("astro");
  });

  it("is legacy while the web configuration holds /_astro/* alone", () => {
    expect(
      productionFrontend([{ pattern: "idro.juherr.dev/_astro/*", zone_name: "juherr.dev" }]),
    ).toBe("legacy");
  });

  it("ignores any other route", () => {
    expect(productionFrontend([{ pattern: "idro.juherr.dev/docs", zone_name: "juherr.dev" }])).toBe(
      "legacy",
    );
  });
});
