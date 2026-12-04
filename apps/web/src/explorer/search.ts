// The explorer's search, as `startQuery`, `runQuery`, `resolveIdentifier`
// and the load-more handler of the legacy explorer.js, without the DOM: the
// page script hands it the API client, the URL state and a sink that
// renders each view. Every request of a query carries an `AbortSignal`,
// aborted when a newer query starts; a generation check still drops a
// response that settled before the abort reached it.
import {
  ApiError,
  type ApiErrorKind,
  type ApiResult,
  type DirectoryApi,
  type Party,
} from "@open-idro-directory/api-client";

import type { SearchScope, SearchState } from "./core.ts";
import type { RoleCache } from "./render.ts";
import type { UrlState } from "./state.ts";

/** The two endpoints the search reads. */
export type SearchApi = Pick<DirectoryApi, "parties" | "resolve">;

/** Why a search failed: the client's error kind, or `unknown` for anything else. */
export type SearchErrorKind = ApiErrorKind | "unknown";

/** The result list of the current query. */
export type ResultsView =
  /** Nothing has run yet. */
  | { kind: "idle" }
  /** The first page of a query is loading. */
  | { kind: "loading" }
  | {
      kind: "results";
      /** Every row shown, in order; rows are keyed by `Party.key`. */
      items: readonly Party[];
      /** The rows of the last page received, the ones still to enrich. */
      page: readonly Party[];
      /** The cursor of « load more », `null` on the last page. */
      nextCursor: string | null;
      /** A « load more » is in flight. */
      appending: boolean;
    }
  /** The first page of the query is empty. */
  | { kind: "empty" }
  /** A page failed; `items` keeps the rows shown before a failed « load more ». */
  | { kind: "error"; error: SearchErrorKind; items: readonly Party[] }
  /** The query is another country's identifier on a country page: nothing is fetched. */
  | { kind: "foreign-notice"; countryCode: string; emobilityId: string };

type ShownResults = Extract<ResultsView, { kind: "results" }>;

/** The party a direct identifier resolved to, for the resolve banner. */
export interface ResolvedParty {
  input: string;
  party: Party;
}

export interface SearchView {
  /** The state of the current query, as written to the URL. */
  state: SearchState;
  /** The `GET` path of the last page requested, `""` when nothing is fetched. */
  apiPath: string;
  results: ResultsView;
  resolved: ResolvedParty | null;
  /** The identifier lookup failed; `resolved` is then `null` though the party may exist. */
  resolveFailed: boolean;
}

/**
 * The roles of each row, fetched from its party as `enrichRoles` of
 * explorer.js does, under the guard of the query that listed the row.
 */
export interface RoleEnrichment {
  api: Pick<DirectoryApi, "party">;
  /** Called with the whole cache once every row of a page has its roles. */
  onRoles: (roles: RoleCache) => void;
}

export interface SearchSeams {
  api: SearchApi;
  scope: SearchScope;
  url: UrlState;
  /** Called with every new view. */
  onView: (view: SearchView) => void;
  /** Fills the role cache of the rows; without it, `roles()` stays empty. */
  enrichment?: RoleEnrichment;
}

export interface SearchController {
  /** Runs the query of the page URL. */
  start(): void;
  /** Writes `state` (query trimmed) to the URL and runs it. */
  submit(state: SearchState): void;
  /** Appends the next page; ignored without a cursor or while a page loads. */
  loadMore(): void;
  /**
   * After a failed page, requests it again: the whole query when the first
   * page failed, the failed « load more » page otherwise. Ignored when
   * nothing failed.
   */
  retry(): void;
  /** The last view emitted. */
  view(): SearchView;
  /** The roles fetched so far, keyed by `Party.key`. */
  roles(): RoleCache;
}

export function errorKind(error: unknown): SearchErrorKind {
  return error instanceof ApiError ? error.kind : "unknown";
}

// No request sends `If-None-Match`, so a 304 would be a broken server.
export function freshData<T>(result: ApiResult<T>): T {
  if (result.notModified) throw new Error("Unexpected 304 without If-None-Match");
  return result.data;
}

export function createSearchController(seams: SearchSeams): SearchController {
  const { api, scope, url, onView, enrichment } = seams;
  const roleCache = new Map<string, readonly string[]>();
  // The rows whose last role fetch failed, cached as `[]` until refetched.
  const failedRoles = new Set<string>();
  let view: SearchView = {
    state: { q: "", country: "", role: "", status: "" },
    apiPath: "",
    results: { kind: "idle" },
    resolved: null,
    resolveFailed: false,
  };
  // Bumped by every new query: a response of a superseded one is dropped.
  let generation = 0;
  let controller = new AbortController();
  // The cursor of the page that failed, `null` for a first page.
  let failedCursor: string | null = null;

  const emit = (patch: Partial<SearchView>) => {
    view = { ...view, ...patch };
    onView(view);
  };

  async function fetchPage(current: number, cursor: string | null, shown: readonly Party[]) {
    const query = scope.buildPartyQuery(view.state, cursor);
    if (!query) return;
    const { signal } = controller;
    try {
      const data = freshData(await api.parties(query, { signal }));
      if (current !== generation) return;
      const items = [...shown, ...data.items];
      emit({
        results: items.length
          ? {
              kind: "results",
              items,
              page: data.items,
              nextCursor: data.pagination.nextCursor,
              appending: false,
            }
          : { kind: "empty" },
      });
      void enrichRoles(current, data.items);
    } catch (error) {
      if (current !== generation) return;
      failedCursor = cursor;
      emit({ results: { kind: "error", error: errorKind(error), items: shown } });
    }
  }

  // A superseded lookup is aborted and then dropped by the generation
  // check, so only a failure of the current query raises the notice.
  async function resolve(current: number, emobilityId: string) {
    const { signal } = controller;
    let resolved: ResolvedParty | null = null;
    let resolveFailed = false;
    try {
      const data = freshData(await api.resolve(emobilityId, { signal }));
      resolved = data.party ? { input: data.input, party: data.party } : null;
    } catch {
      resolveFailed = true;
    }
    if (current !== generation) return;
    emit({ resolved, resolveFailed });
  }

  // Requests the page of `results.nextCursor` after the rows of `results`.
  function appendPage(results: ShownResults & { nextCursor: string }) {
    emit({
      apiPath: scope.buildApiPath(view.state, results.nextCursor) ?? "",
      results: { ...results, appending: true },
    });
    void fetchPage(generation, results.nextCursor, results.items);
  }

  // Commits nothing until every row is in, and nothing at all for a
  // superseded query: an aborted row stays uncached and is fetched again.
  // A failed row is cached as `[]`, shown as no roles rather than loading,
  // and kept in `failedRoles` so that a later search fetches it again.
  async function enrichRoles(current: number, items: readonly Party[]) {
    if (!enrichment) return;
    const missing = items.filter((item) => !roleCache.has(item.key) || failedRoles.has(item.key));
    if (!missing.length) return;
    const { signal } = controller;
    const found = await Promise.all(
      missing.map(async (item): Promise<[string, readonly string[] | null]> => {
        try {
          const data = freshData(
            await enrichment.api.party(item.countryCode, item.partyId, { signal }),
          );
          return [item.key, [...new Set(data.roles.map((role) => role.role))]];
        } catch {
          return [item.key, null];
        }
      }),
    );
    if (current !== generation) return;
    for (const [key, roles] of found) {
      if (roles) failedRoles.delete(key);
      else failedRoles.add(key);
      roleCache.set(key, roles ?? []);
    }
    enrichment.onRoles(roleCache);
  }

  function run(state: SearchState) {
    generation += 1;
    controller.abort();
    controller = new AbortController();
    failedCursor = null;
    const current = generation;
    const plan = scope.planQuery(state);
    if (plan.kind === "foreign-identifier") {
      const { countryCode, emobilityId } = plan;
      emit({
        state,
        apiPath: "",
        results: { kind: "foreign-notice", countryCode, emobilityId },
        resolved: null,
        resolveFailed: false,
      });
      return;
    }
    emit({
      state,
      apiPath: plan.searchPath,
      results: { kind: "loading" },
      resolved: null,
      resolveFailed: false,
    });
    const emobilityId = scope.resolveIdentifier(state.q);
    if (emobilityId) void resolve(current, emobilityId);
    void fetchPage(current, null, []);
  }

  return {
    start: () => run(url.read()),
    submit: (next) => {
      const state = { ...next, q: next.q.trim(), country: scope.fixedCountry ?? next.country };
      url.write(state);
      run(state);
    },
    loadMore: () => {
      const results = view.results;
      if (results.kind !== "results" || !results.nextCursor || results.appending) return;
      appendPage({ ...results, nextCursor: results.nextCursor });
    },
    retry: () => {
      const results = view.results;
      if (results.kind !== "error") return;
      if (failedCursor === null) {
        run(view.state);
        return;
      }
      appendPage({
        kind: "results",
        items: results.items,
        page: [],
        nextCursor: failedCursor,
        appending: false,
      });
    },
    view: () => view,
    roles: () => roleCache,
  };
}
