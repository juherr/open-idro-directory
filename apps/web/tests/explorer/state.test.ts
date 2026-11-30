import { describe, expect, it } from "vitest";

import { createExplorerSearchScope } from "../../src/explorer/core.ts";
import { createUrlState, type HistorySeam } from "../../src/explorer/state.ts";

/** A history that records every `replaceState` URL and moves the location. */
function fakeBrowser(pathname: string, search: string) {
  const location = { pathname, search };
  const urls: string[] = [];
  const history: HistorySeam = {
    replaceState: (_data, _unused, url) => {
      const next = new URL(String(url), "https://example.test");
      location.pathname = next.pathname;
      location.search = next.search;
      urls.push(String(url));
    },
  };
  return { location, history, urls };
}

describe("createUrlState on the global explorer", () => {
  const scope = createExplorerSearchScope({ kind: "global" });

  it("reads q, country, role and status from the URL", () => {
    const browser = fakeBrowser("/explore/", "?q=Alpha&country=FR&role=CPO&status=ACTIVE");
    const url = createUrlState(scope, browser);

    expect(url.read()).toEqual({ q: "Alpha", country: "FR", role: "CPO", status: "ACTIVE" });
  });

  it("leaves the URL as it is on read, stray parameters included", () => {
    const browser = fakeBrowser("/explore/", "?q=Alpha&utm_source=mail");

    createUrlState(scope, browser).read();

    expect(browser.urls).toEqual([]);
  });

  it("writes exactly the legacy params with replaceState", () => {
    const browser = fakeBrowser("/explore/", "?utm_source=mail");
    const url = createUrlState(scope, browser);

    url.write({ q: "Alpha Laden", country: "DE", role: "EMSP", status: "INACTIVE" });

    expect(browser.urls).toEqual(["/explore/?q=Alpha+Laden&country=DE&role=EMSP&status=INACTIVE"]);
  });

  it("writes the bare path for an empty state", () => {
    const browser = fakeBrowser("/explore/", "?q=old");

    createUrlState(scope, browser).write({ q: "", country: "", role: "", status: "" });

    expect(browser.urls).toEqual(["/explore/"]);
  });
});

describe("createUrlState on a country page", () => {
  const french = createExplorerSearchScope({ kind: "country", countryCode: "FR", lang: "fr" });
  const english = createExplorerSearchScope({ kind: "country", countryCode: "FR", lang: "en" });

  it("drops stray params at once and keeps lang=fr, q, role and status", () => {
    const browser = fakeBrowser(
      "/countries/fr/",
      "?country=DE&utm_source=mail&q=Alpha&lang=fr&status=ACTIVE&role=CPO",
    );

    const state = createUrlState(french, browser).read();

    expect(state).toEqual({ q: "Alpha", country: "FR", role: "CPO", status: "ACTIVE" });
    expect(browser.urls).toEqual(["/countries/fr/?lang=fr&q=Alpha&role=CPO&status=ACTIVE"]);
  });

  it("drops a lang other than fr on an English page", () => {
    const browser = fakeBrowser("/countries/fr/", "?lang=de&q=Alpha");

    createUrlState(english, browser).read();

    expect(browser.urls).toEqual(["/countries/fr/?q=Alpha"]);
  });

  it("leaves a canonical URL untouched", () => {
    const browser = fakeBrowser("/countries/fr/", "?lang=fr&q=Alpha");

    createUrlState(french, browser).read();

    expect(browser.urls).toEqual([]);
  });

  it("never writes a country param", () => {
    const browser = fakeBrowser("/countries/fr/", "?lang=fr");

    createUrlState(french, browser).write({ q: "x", country: "DE", role: "", status: "" });

    expect(browser.urls).toEqual(["/countries/fr/?lang=fr&q=x"]);
  });
});
