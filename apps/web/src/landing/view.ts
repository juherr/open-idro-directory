import { applyDictionary } from "../i18n/client.ts";
import type { LandingView } from "./controller.ts";

// The DOM writes of the landing, by id as the legacy landing.js does them. The
// behaviour lives in controller.ts; this module only touches the page.

export interface LandingPage extends LandingView {
  /** Calls `listener` with the typed query when the hero search is submitted. */
  onSearch(listener: (query: string) => void): void;
}

export function createLandingView(document: Document, location: Location): LandingPage {
  const byId = (id: string) => document.getElementById(id);
  const setText = (id: string, text: string) => {
    const element = byId(id);
    if (element) element.textContent = text;
  };
  const setHtml = (id: string, html: string) => {
    const element = byId(id);
    if (element) element.innerHTML = html;
  };
  const setWidth = (id: string, width: string) => {
    const element = byId(id);
    if (element) element.style.width = width;
  };

  return {
    showText: (dictionary) => applyDictionary(document, dictionary),
    showStats: (stats, updatedAt) => {
      setText("metric-identifiers", stats.identifiers);
      setText("metric-parties", stats.parties);
      setText("metric-countries", stats.countries);
      setText("metric-sources", stats.sources);
      setText("metric-cpo", stats.cpo);
      setText("metric-emsp", stats.emsp);
      setText("updated-at", updatedAt);
      setWidth("split-cpo", stats.cpoWidth);
      setWidth("split-emsp", stats.emspWidth);
    },
    showCountries: (html) => setHtml("country-grid", html),
    showChips: (html) => setHtml("popular-chips", html),
    navigate: (href) => location.assign(href),
    onSearch: (listener) => {
      const form = byId("landing-search");
      const input = byId("landing-query");
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        listener(input instanceof HTMLInputElement ? input.value : "");
      });
    },
  };
}
