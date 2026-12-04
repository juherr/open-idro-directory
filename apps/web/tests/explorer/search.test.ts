import {
  ApiError,
  type ApiResult,
  type Page,
  type Party,
  type PartyDetail,
  type PartyListQuery,
  type Resolution,
  type ResponseHeaders,
} from "@open-idro-directory/api-client";
import { describe, expect, it } from "vitest";

import { createExplorerSearchScope, type SearchState } from "../../src/explorer/core.ts";
import {
  createSearchController,
  type SearchApi,
  type SearchView,
} from "../../src/explorer/search.ts";
import { createUrlState } from "../../src/explorer/state.ts";

const headers = {} as ResponseHeaders;
const meta = {
  datasetReleaseId: "release-1",
  generatedAt: "2026-11-30T10:00:00.000Z",
  schemaVersion: "1.4.0",
};
const fresh = <T>(data: T): ApiResult<T> => ({ notModified: false, data, meta, headers });

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every settled promise run its continuations. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function party(
  countryCode: string,
  partyId: string,
  name = `${countryCode}${partyId} name`,
): Party {
  return {
    key: `${countryCode}:${partyId}`,
    countryCode,
    issuingCountry: countryCode,
    partyId,
    eMobilityId: `${countryCode}${partyId}`,
    preferredName: name,
    legalName: null,
    website: null,
    status: "ACTIVE",
    highestAuthorityLevel: "AUTHORITATIVE",
    roleCount: 1,
    observationCount: 1,
  } as Party;
}

const page = (items: Party[], nextCursor: string | null = null) =>
  fresh<Page<Party>>({ items, pagination: { nextCursor } });

/**
 * An API whose every call waits for the test to settle it by hand. It
 * ignores the abort signal on purpose: an aborted fetch may already have
 * resolved, so only the controller's generation check can drop it.
 */
function fakeApi() {
  const parties: {
    query: PartyListQuery;
    signal: AbortSignal;
    answer: Deferred<ApiResult<Page<Party>>>;
  }[] = [];
  const resolves: { id: string; signal: AbortSignal; answer: Deferred<ApiResult<Resolution>> }[] =
    [];
  const api: SearchApi = {
    parties: (query = {}, options) => {
      const answer = deferred<ApiResult<Page<Party>>>();
      parties.push({ query, signal: options?.signal as AbortSignal, answer });
      return answer.promise;
    },
    resolve: (id, options) => {
      const answer = deferred<ApiResult<Resolution>>();
      resolves.push({ id, signal: options?.signal as AbortSignal, answer });
      return answer.promise;
    },
  };
  return { api, parties, resolves };
}

function setup(search = "", scope = createExplorerSearchScope({ kind: "global" })) {
  const location = { pathname: scope.basePath, search };
  const urls: string[] = [];
  const history = {
    replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => {
      urls.push(String(url));
    },
  };
  const fake = fakeApi();
  const views: SearchView[] = [];
  const controller = createSearchController({
    api: fake.api,
    scope,
    url: createUrlState(scope, { location, history }),
    onView: (view) => views.push(view),
  });
  return { ...fake, controller, views, urls, last: () => views.at(-1) as SearchView };
}

const state = (patch: Partial<SearchState>): SearchState => ({
  q: "",
  country: "",
  role: "",
  status: "",
  ...patch,
});

describe("createSearchController", () => {
  it("starts with the idle view before anything runs", () => {
    const { controller } = setup();

    expect(controller.view().results).toEqual({ kind: "idle" });
  });

  it("searches the state of the URL on start, then shows the results", async () => {
    const t = setup("?q=Alpha+Laden&country=DE&role=CPO&status=ACTIVE");

    t.controller.start();

    expect(t.parties.map((call) => call.query)).toEqual([
      { country: "DE", role: "CPO", status: "ACTIVE", q: "Alpha Laden", limit: 25 },
    ]);
    expect(t.last()).toMatchObject({
      state: { q: "Alpha Laden", country: "DE", role: "CPO", status: "ACTIVE" },
      apiPath: "/api/v1/parties?country=DE&role=CPO&status=ACTIVE&q=Alpha+Laden&limit=25",
      results: { kind: "loading" },
      resolved: null,
    });

    const items = [party("DE", "ALP", "Alpha Laden")];
    t.parties[0]?.answer.resolve(page(items, "c2"));
    await flush();

    expect(t.last().results).toEqual({
      kind: "results",
      items,
      page: items,
      nextCursor: "c2",
      appending: false,
    });
    expect(t.urls).toEqual([]);
  });

  it("shows the empty state when the search finds nothing", async () => {
    const t = setup();
    t.controller.start();

    t.parties[0]?.answer.resolve(page([]));
    await flush();

    expect(t.last().results).toEqual({ kind: "empty" });
  });

  it("shows the error state when the API fails", async () => {
    const t = setup();
    t.controller.start();

    t.parties[0]?.answer.reject(new ApiError({ kind: "http", message: "500", status: 500 }));
    await flush();

    expect(t.last().results).toEqual({ kind: "error", error: "http", items: [] });
  });

  it("shows the error state when the request times out", async () => {
    const t = setup();
    t.controller.start();

    t.parties[0]?.answer.reject(new ApiError({ kind: "timeout", message: "timed out" }));
    await flush();

    expect(t.last().results).toEqual({ kind: "error", error: "timeout", items: [] });
  });

  it("shows the error state for a failure that is not an ApiError", async () => {
    const t = setup();
    t.controller.start();

    t.parties[0]?.answer.reject(new TypeError("boom"));
    await flush();

    expect(t.last().results).toEqual({ kind: "error", error: "unknown", items: [] });
  });

  it("writes exactly the legacy params on submit, with a trimmed query", () => {
    const t = setup("?utm_source=mail");

    t.controller.submit(
      state({ q: "  Alpha Laden ", country: "FR", role: "EMSP", status: "RESERVED" }),
    );

    expect(t.urls).toEqual(["/explore/?q=Alpha+Laden&country=FR&role=EMSP&status=RESERVED"]);
    expect(t.parties[0]?.query).toEqual({
      country: "FR",
      role: "EMSP",
      status: "RESERVED",
      q: "Alpha Laden",
      limit: 25,
    });
  });

  it("never lets a late response for an old query overwrite a newer one", async () => {
    const t = setup();
    t.controller.submit(state({ q: "old" }));
    t.controller.submit(state({ q: "new" }));
    const [old, current] = t.parties;

    expect(old?.signal.aborted).toBe(true);
    expect(current?.signal.aborted).toBe(false);

    const fresher = [party("FR", "NEW")];
    current?.answer.resolve(page(fresher));
    await flush();
    old?.answer.resolve(page([party("FR", "OLD")], "stale-cursor"));
    await flush();

    expect(t.last().state.q).toBe("new");
    expect(t.last().results).toEqual({
      kind: "results",
      items: fresher,
      page: fresher,
      nextCursor: null,
      appending: false,
    });
  });

  it("drops the late failure of an old query", async () => {
    const t = setup();
    t.controller.submit(state({ q: "old" }));
    t.controller.submit(state({ q: "new" }));
    const [old, current] = t.parties;

    current?.answer.resolve(page([party("FR", "NEW")]));
    await flush();
    old?.answer.reject(new ApiError({ kind: "aborted", message: "aborted" }));
    await flush();

    expect(t.last().results.kind).toBe("results");
  });

  it("appends the next page on load more, with the cursor", async () => {
    const t = setup("?q=Alpha+Laden");
    t.controller.start();
    const first = [party("FR", "AAA")];
    t.parties[0]?.answer.resolve(page(first, "c2"));
    await flush();

    t.controller.loadMore();

    expect(t.parties[1]?.query).toEqual({ q: "Alpha Laden", limit: 25, cursor: "c2" });
    expect(t.last().apiPath).toBe("/api/v1/parties?q=Alpha+Laden&limit=25&cursor=c2");
    expect(t.last().results).toEqual({
      kind: "results",
      items: first,
      page: first,
      nextCursor: "c2",
      appending: true,
    });

    const second = [party("FR", "BBB")];
    t.parties[1]?.answer.resolve(page(second));
    await flush();

    expect(t.last().results).toEqual({
      kind: "results",
      items: [...first, ...second],
      page: second,
      nextCursor: null,
      appending: false,
    });
  });

  it("ignores load more without a cursor or while a page is loading", async () => {
    const t = setup();
    t.controller.start();
    t.controller.loadMore();
    expect(t.parties).toHaveLength(1);

    t.parties[0]?.answer.resolve(page([party("FR", "AAA")], "c2"));
    await flush();
    t.controller.loadMore();
    t.controller.loadMore();

    expect(t.parties).toHaveLength(2);
  });

  it("keeps the shown rows when load more fails", async () => {
    const t = setup();
    t.controller.start();
    const first = [party("FR", "AAA")];
    t.parties[0]?.answer.resolve(page(first, "c2"));
    await flush();

    t.controller.loadMore();
    t.parties[1]?.answer.reject(new ApiError({ kind: "network", message: "offline" }));
    await flush();

    expect(t.last().results).toEqual({ kind: "error", error: "network", items: first });
  });

  it("re-runs the same query on retry after a failed first page", async () => {
    const t = setup("?q=Alpha+Laden&country=DE");
    t.controller.start();
    t.parties[0]?.answer.reject(new ApiError({ kind: "http", message: "500", status: 500 }));
    await flush();

    t.controller.retry();

    expect(t.parties.map((call) => call.query)).toEqual([
      { country: "DE", q: "Alpha Laden", limit: 25 },
      { country: "DE", q: "Alpha Laden", limit: 25 },
    ]);
    expect(t.last().results).toEqual({ kind: "loading" });
    const items = [party("DE", "ALP")];
    t.parties[1]?.answer.resolve(page(items));
    await flush();
    expect(t.last().results).toMatchObject({ kind: "results", items });
    expect(t.urls).toEqual([]);
  });

  it("retries the failed page of a load more and keeps the rows shown", async () => {
    const t = setup();
    t.controller.start();
    const first = [party("FR", "AAA")];
    t.parties[0]?.answer.resolve(page(first, "c2"));
    await flush();
    t.controller.loadMore();
    t.parties[1]?.answer.reject(new ApiError({ kind: "network", message: "offline" }));
    await flush();

    t.controller.retry();

    expect(t.parties[2]?.query).toEqual({ cursor: "c2", limit: 25 });
    expect(t.last()).toMatchObject({
      apiPath: "/api/v1/parties?limit=25&cursor=c2",
      results: { kind: "results", items: first, nextCursor: "c2", appending: true },
    });
    const second = [party("FR", "BBB")];
    t.parties[2]?.answer.resolve(page(second));
    await flush();
    expect(t.last().results).toEqual({
      kind: "results",
      items: [...first, ...second],
      page: second,
      nextCursor: null,
      appending: false,
    });
  });

  it("ignores retry when nothing failed", async () => {
    const t = setup();
    t.controller.retry();
    t.controller.start();
    t.parties[0]?.answer.resolve(page([party("FR", "AAA")], "c2"));
    await flush();

    t.controller.retry();

    expect(t.parties).toHaveLength(1);
  });

  it("drops a load more of a superseded query and aborts it", async () => {
    const t = setup("?q=old");
    t.controller.start();
    t.parties[0]?.answer.resolve(page([party("FR", "OLD")], "c2"));
    await flush();

    t.controller.loadMore();
    t.controller.submit(state({ q: "new" }));
    const [, more, current] = t.parties;

    expect(more?.signal.aborted).toBe(true);

    const fresher = [party("FR", "NEW")];
    current?.answer.resolve(page(fresher));
    await flush();
    more?.answer.resolve(page([party("FR", "OLD2")]));
    await flush();

    expect(t.last().results).toEqual({
      kind: "results",
      items: fresher,
      page: fresher,
      nextCursor: null,
      appending: false,
    });
  });

  it("resolves a direct identifier next to the search", async () => {
    const t = setup("?q=FR*SHR");
    t.controller.start();

    expect(t.resolves.map((call) => call.id)).toEqual(["FRSHR"]);
    expect(t.parties[0]?.query).toEqual({ emobilityId: "FRSHR", limit: 25 });

    const shr = party("FR", "SHR");
    t.resolves[0]?.answer.resolve(
      fresh<Resolution>({ input: "FR*SHR", warnings: [], ambiguous: false, party: shr }),
    );
    await flush();

    expect(t.last().resolved).toEqual({ input: "FR*SHR", party: shr });
  });

  it("shows no resolved party and no notice when the resolve finds none", async () => {
    const t = setup("?q=FR*SHR");
    t.controller.start();
    t.resolves[0]?.answer.resolve(
      fresh<Resolution>({ input: "FR*SHR", warnings: [], ambiguous: false, party: null }),
    );
    await flush();

    expect(t.last()).toMatchObject({ resolved: null, resolveFailed: false });
  });

  it("flags a failed resolve and keeps the results of the search", async () => {
    const t = setup("?q=FR*SHR");
    t.controller.start();
    const items = [party("FR", "SHR")];
    t.parties[0]?.answer.resolve(page(items));
    t.resolves[0]?.answer.reject(new ApiError({ kind: "http", message: "500", status: 500 }));
    await flush();

    expect(t.last()).toMatchObject({
      resolved: null,
      resolveFailed: true,
      results: { kind: "results", items },
    });

    t.controller.submit(state({ q: "FR*XYZ" }));
    expect(t.last().resolveFailed).toBe(false);
  });

  it("stays silent on the aborted resolve of a superseded identifier", async () => {
    const t = setup("?q=FR*OLD");
    t.controller.start();
    t.controller.submit(state({ q: "Alpha Laden" }));
    t.resolves[0]?.answer.reject(new ApiError({ kind: "aborted", message: "aborted" }));
    await flush();

    expect(t.views.some((view) => view.resolveFailed)).toBe(false);
  });

  it("drops the late resolve of a superseded identifier and aborts it", async () => {
    const t = setup("?q=FR*OLD");
    t.controller.start();
    t.controller.submit(state({ q: "Alpha Laden" }));
    const [old] = t.resolves;

    expect(old?.signal.aborted).toBe(true);
    expect(t.resolves).toHaveLength(1);

    old?.answer.resolve(
      fresh<Resolution>({
        input: "FR*OLD",
        warnings: [],
        ambiguous: false,
        party: party("FR", "OLD"),
      }),
    );
    await flush();

    expect(t.last().resolved).toBeNull();
  });

  it("shows the foreign notice for another country's identifier on a country page", () => {
    const scope = createExplorerSearchScope({ kind: "country", countryCode: "FR", lang: "fr" });
    const t = setup("?lang=fr", scope);
    t.controller.start();
    t.parties[0]?.answer.resolve(page([party("FR", "AAA")]));

    t.controller.submit(state({ q: "DE*ABC" }));

    expect(t.parties).toHaveLength(1);
    expect(t.resolves).toHaveLength(0);
    expect(t.parties[0]?.signal.aborted).toBe(true);
    expect(t.urls).toEqual(["/countries/fr/?lang=fr&q=DE*ABC"]);
    expect(t.last()).toEqual({
      state: { q: "DE*ABC", country: "FR", role: "", status: "" },
      apiPath: "",
      results: { kind: "foreign-notice", countryCode: "DE", emobilityId: "DEABC" },
      resolved: null,
      resolveFailed: false,
    });
  });

  it("pins a country page's searches to its country", () => {
    const scope = createExplorerSearchScope({ kind: "country", countryCode: "FR", lang: "en" });
    const t = setup("", scope);

    t.controller.submit(state({ q: "Alpha Laden", country: "DE" }));

    expect(t.parties[0]?.query).toEqual({ country: "FR", q: "Alpha Laden", limit: 25 });
    expect(t.last().state.country).toBe("FR");
  });
});

describe("role enrichment", () => {
  type PartyAnswer = Deferred<ApiResult<PartyDetail>>;

  function enrichedSetup(search = "?q=alpha") {
    const t = setup(search);
    const calls: { key: string; signal: AbortSignal; answer: PartyAnswer }[] = [];
    const rolesSeen: Map<string, readonly string[]>[] = [];
    const controller = createSearchController({
      api: t.api,
      scope: createExplorerSearchScope({ kind: "global" }),
      url: createUrlState(createExplorerSearchScope({ kind: "global" }), {
        location: { pathname: "/explore/", search },
        history: { replaceState: () => undefined },
      }),
      onView: (view) => t.views.push(view),
      enrichment: {
        // Ignores the signal on purpose, as fakeApi does.
        api: {
          party: (countryCode, partyId, options) => {
            const answer = deferred<ApiResult<PartyDetail>>();
            calls.push({
              key: `${countryCode}:${partyId}`,
              signal: options?.signal as AbortSignal,
              answer,
            });
            return answer.promise;
          },
        },
        onRoles: (roles) => rolesSeen.push(new Map(roles)),
      },
    });
    return { ...t, controller, calls, rolesSeen };
  }

  const detailWith = (item: Party, roles: string[]) =>
    fresh<PartyDetail>({
      ...item,
      roles: roles.map((role) => ({ role, status: "ACTIVE" })),
    } as PartyDetail);

  it("fills the role cache from each row's party, once the whole page is in", async () => {
    const t = enrichedSetup();
    t.controller.start();
    const a = party("DE", "AAA");
    const b = party("DE", "BBB");
    t.parties[0]?.answer.resolve(page([a, b]));
    await flush();

    expect(t.calls.map((call) => call.key)).toEqual(["DE:AAA", "DE:BBB"]);
    t.calls[0]?.answer.resolve(detailWith(a, ["CPO", "CPO", "EMSP"]));
    await flush();
    expect(t.rolesSeen).toEqual([]);

    t.calls[1]?.answer.reject(new ApiError({ kind: "http", message: "boom" }));
    await flush();

    expect(t.rolesSeen).toHaveLength(1);
    expect(t.controller.roles()).toEqual(
      new Map([
        ["DE:AAA", ["CPO", "EMSP"]],
        ["DE:BBB", []],
      ]),
    );
  });

  it("enriches the page of a load more, and skips rows already cached", async () => {
    const t = enrichedSetup();
    t.controller.start();
    const a = party("DE", "AAA");
    t.parties[0]?.answer.resolve(page([a], "c2"));
    await flush();
    t.calls[0]?.answer.resolve(detailWith(a, ["CPO"]));
    await flush();

    t.controller.loadMore();
    const b = party("DE", "BBB");
    t.parties[1]?.answer.resolve(page([a, b]));
    await flush();

    expect(t.calls.map((call) => call.key)).toEqual(["DE:AAA", "DE:BBB"]);
    t.calls[1]?.answer.resolve(detailWith(b, ["EMSP"]));
    await flush();
    expect(t.controller.roles().get("DE:BBB")).toEqual(["EMSP"]);
  });

  it("drops the late enrichment of a superseded query and aborts it", async () => {
    const t = enrichedSetup();
    t.controller.start();
    const old = party("DE", "OLD");
    t.parties[0]?.answer.resolve(page([old]));
    await flush();

    t.controller.submit(state({ q: "new" }));
    const [stale] = t.calls;
    expect(stale?.signal.aborted).toBe(true);

    stale?.answer.resolve(detailWith(old, ["CPO"]));
    await flush();

    expect(t.rolesSeen).toEqual([]);
    expect(t.controller.roles().has("DE:OLD")).toBe(false);
  });

  it("fetches again in a later query a row whose enrichment was aborted", async () => {
    const t = enrichedSetup();
    t.controller.start();
    const a = party("DE", "AAA");
    t.parties[0]?.answer.resolve(page([a]));
    await flush();

    t.controller.submit(state({ q: "again" }));
    t.calls[0]?.answer.reject(new ApiError({ kind: "aborted", message: "aborted" }));
    await flush();
    t.parties[1]?.answer.resolve(page([a]));
    await flush();

    expect(t.calls.map((call) => call.key)).toEqual(["DE:AAA", "DE:AAA"]);
    t.calls[1]?.answer.resolve(detailWith(a, ["EMSP"]));
    await flush();
    expect(t.controller.roles().get("DE:AAA")).toEqual(["EMSP"]);
  });

  it("caches a row whose party has no roles, and does not fetch it again", async () => {
    const t = enrichedSetup();
    t.controller.start();
    const a = party("DE", "AAA");
    t.parties[0]?.answer.resolve(page([a]));
    await flush();
    t.calls[0]?.answer.resolve(detailWith(a, []));
    await flush();
    expect(t.controller.roles().get("DE:AAA")).toEqual([]);

    t.controller.submit(state({ q: "alpha" }));
    t.parties[1]?.answer.resolve(page([a]));
    await flush();

    expect(t.calls.map((call) => call.key)).toEqual(["DE:AAA"]);
  });

  it("fetches again in a later search a row whose enrichment failed", async () => {
    const t = enrichedSetup();
    t.controller.start();
    const a = party("DE", "AAA");
    t.parties[0]?.answer.resolve(page([a]));
    await flush();
    t.calls[0]?.answer.reject(new ApiError({ kind: "http", message: "boom" }));
    await flush();
    // Shown as no roles (the "—" of the legacy explorer), not as loading.
    expect(t.controller.roles().get("DE:AAA")).toEqual([]);

    t.controller.submit(state({ q: "alpha" }));
    t.parties[1]?.answer.resolve(page([a]));
    await flush();

    expect(t.calls.map((call) => call.key)).toEqual(["DE:AAA", "DE:AAA"]);
    t.calls[1]?.answer.resolve(detailWith(a, ["CPO"]));
    await flush();
    expect(t.controller.roles().get("DE:AAA")).toEqual(["CPO"]);
    expect(t.rolesSeen.at(-1)?.get("DE:AAA")).toEqual(["CPO"]);
  });
});
