import { describe, expect, it } from "vitest";

import { countryPageView } from "../../src/country/view-model.ts";
import { countrySummary } from "./support.ts";

describe("countryPageView", () => {
  it.each([
    ["en", "France (FR) - Open IDRO Directory", "France"],
    ["fr", "France (FR) - Open IDRO Directory", "France"],
  ] as const)("names the country in %s", (lang, title, name) => {
    const view = countryPageView(countrySummary("FR"), lang);

    expect(view.lang).toBe(lang);
    expect(view.name).toBe(name);
    expect(view.countryCode).toBe("FR");
    expect(view.head.title).toBe(title);
  });

  it("uses the localized name", () => {
    expect(countryPageView(countrySummary("DE"), "fr").name).toBe("Allemagne");
    expect(countryPageView(countrySummary("DE"), "en").name).toBe("Germany");
  });

  it("falls back to the code when Intl rejects it", () => {
    expect(countryPageView(countrySummary("A1"), "en").name).toBe("A1");
  });
});
