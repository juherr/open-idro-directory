// The explorer's URL state: `q`, `country`, `role` and `status`, read from
// and written to the page URL with `replaceState`, as the legacy
// explorer.js did (`initFromUrl`, `syncUrl`). The rules live in core.ts;
// this module only wires them to the browser's location and history.
import type { SearchScope, SearchState } from "./core.ts";

/** The part of `window.location` the explorer reads. */
export interface LocationSeam {
  readonly pathname: string;
  readonly search: string;
}

/** The part of `window.history` the explorer writes. */
export interface HistorySeam {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

export interface UrlStateSeams {
  location: LocationSeam;
  history: HistorySeam;
}

export interface UrlState {
  /**
   * The state of the current URL. A country page keeps only `lang=fr`,
   * `q`, `role` and `status` in its URL: any other parameter (a country, an
   * unknown key) is dropped at once with `replaceState`. The global
   * explorer leaves the URL as it is.
   */
  read(): SearchState;
  /** Replaces the URL with the page URL of `state`. */
  write(state: SearchState): void;
}

export function createUrlState(scope: SearchScope, seams: UrlStateSeams): UrlState {
  const { location, history } = seams;
  return {
    read: () => {
      const state = scope.readState(location.search);
      if (scope.fixedCountry !== null) {
        const canonical = scope.buildPageUrl(state);
        if (canonical !== location.pathname + location.search) {
          history.replaceState(null, "", canonical);
        }
      }
      return state;
    },
    write: (state) => history.replaceState(null, "", scope.buildPageUrl(state)),
  };
}
