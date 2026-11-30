import type { DirectoryApi } from "@open-idro-directory/api-client";

import type { Lang } from "../i18n/lang.ts";
import { landingDictionary, type LandingDictionary } from "./copy.ts";
import { LANDING_FALLBACK, type LandingData } from "./data.ts";
import { searchTarget, statsView, updatedAt, type StatsView } from "./model.ts";
import { chipsHtml, countryGridHtml } from "./render.ts";

// The landing's behaviour, as `renderLanding`, `loadLandingData` and the
// search handler of the legacy landing.js, without the DOM: the page script
// hands it the API client, a view that writes the DOM, a clock and a timer.

/** How often the stats are rendered again, so the relative update time stays current. */
export const LANDING_REFRESH_MS = 60_000;

/** The two endpoints the landing reads. */
export type LandingApi = Pick<DirectoryApi, "stats" | "index">;

/** The DOM writes of the landing (`view.ts`). */
export interface LandingView {
  /** The `data-i18n` texts and the search placeholder. */
  showText(dictionary: LandingDictionary): void;
  showStats(stats: StatsView, updatedAt: string): void;
  /** The content of `#country-grid`. */
  showCountries(html: string): void;
  /** The content of `#popular-chips`. */
  showChips(html: string): void;
  navigate(href: string): void;
}

export interface LandingSeams {
  api: LandingApi;
  view: LandingView;
  now: () => number;
  /** Runs `task` every `ms` milliseconds (`setInterval` in the browser). */
  every: (ms: number, task: () => void) => void;
}

export interface LandingController {
  /**
   * Renders the fallback in `lang`, starts the stats refresh, then loads the
   * API data once; resolves when that load has settled.
   */
  start(lang: Lang): Promise<void>;
  /**
   * Reads the stats and the API index, and shows them unless a newer load
   * started meanwhile. On a failure, the timeout included, the page keeps
   * what it shows.
   */
  load(): Promise<void>;
  changeLanguage(lang: Lang): void;
  search(query: string): void;
}

export function createLandingController(seams: LandingSeams): LandingController {
  const { api, view, now, every } = seams;
  let data: LandingData = LANDING_FALLBACK;
  let lang: Lang = "fr";
  let generation = 0;

  const renderStats = () => view.showStats(statsView(data, lang), updatedAt(data, lang, now()));
  const renderAll = () => {
    view.showText(landingDictionary(lang));
    renderStats();
    view.showCountries(countryGridHtml(data.stats, lang));
    view.showChips(chipsHtml(lang));
  };

  const load = async () => {
    generation += 1;
    const current = generation;
    try {
      const [stats, root] = await Promise.all([api.stats(), api.index()]);
      // A 304 cannot happen without `If-None-Match`; it would mean "keep what you show".
      if (current !== generation || stats.notModified || root.notModified) return;
      // The client accepts `{ data: null }`; the legacy fell back on it, so keep what is shown.
      if (stats.data == null || root.data == null) return;
      data = { stats: stats.data, root: root.data };
    } catch {
      return;
    }
    renderAll();
  };

  return {
    start: (initial) => {
      lang = initial;
      renderAll();
      every(LANDING_REFRESH_MS, renderStats);
      return load();
    },
    load,
    changeLanguage: (next) => {
      lang = next;
      renderAll();
    },
    search: (query) => view.navigate(searchTarget(query)),
  };
}
