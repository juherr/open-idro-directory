import { describe, expect, it } from "vitest";

import { siteDescription, siteTitle } from "../src/site.ts";

describe("web app bootstrap", () => {
  it("exposes the public site title", () => {
    expect(siteTitle).toBe("Open IDRO Directory");
  });

  it("keeps the landing description of the legacy index.html", () => {
    expect(siteDescription).toBe(
      "Open directory for European e-mobility identifiers aggregated from official IDRO registries.",
    );
  });
});
