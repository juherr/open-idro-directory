import {
  ApiError,
  type ApiResult,
  type Observation,
  type Page,
  type PartyDetail,
  type ResponseHeaders,
  type SourceList,
} from "@open-idro-directory/api-client";
import { describe, expect, it } from "vitest";

import { explorerCopy } from "../../src/explorer/copy.ts";
import {
  createDetailController,
  detailPanelView,
  type DetailApi,
  type DetailContext,
  type DetailState,
  type FocusOrigin,
  loadSourceNames,
  observationsHtml,
  safeExternalUrl,
} from "../../src/explorer/detail.ts";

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

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const NOW = Date.parse("2026-11-30T12:00:00Z");
const ORIGIN = "https://directory.test";

function detail(overrides: Partial<PartyDetail> = {}): PartyDetail {
  return {
    key: "FR:SHR",
    countryCode: "FR",
    issuingCountry: "FR",
    partyId: "SHR",
    eMobilityId: "FRSHR",
    preferredName: "Alpha Laden",
    legalName: "Alpha Laden SAS",
    website: "https://alpha.example/",
    status: "ACTIVE",
    highestAuthorityLevel: "AUTHORITATIVE",
    roleCount: 2,
    observationCount: 1,
    hasConflict: true,
    firstSeenAt: "2026-01-01T00:00:00Z",
    lastSeenAt: "2026-11-30T09:00:00Z",
    roles: [
      {
        role: "CPO",
        status: "ACTIVE",
        issuing: {
          confirmation: "CONFIRMED",
          confirmedBy: ["fr-afirev"],
          confirmedAt: "2026-11-28T10:00:00Z",
          confirmingHealth: "CURRENT",
        },
      },
      { role: "EMSP", status: "" },
    ],
    ...overrides,
  } as PartyDetail;
}

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    key: "o1",
    partyKey: "FR:SHR",
    sourceId: "fr-afirev",
    scheme: "EMI3",
    countryCode: "FR",
    partyId: "SHR",
    eMobilityId: "FRSHR",
    role: "CPO",
    status: "ACTIVE",
    organizationName: null,
    legalName: null,
    website: null,
    sourceRecordId: "rec-1",
    sourceValue: "FR*SHR",
    sourceUrl: "https://afirev.example/list",
    authorityLevel: "AUTHORITATIVE",
    observationType: "OFFICIAL_ASSIGNMENT",
    observationKind: null,
    observingJurisdiction: null,
    upstreamStatus: null,
    firstSeenAt: "2026-01-01T00:00:00Z",
    lastSeenAt: "2026-11-30T09:00:00Z",
    retrievedAt: "2026-11-30T11:00:00Z",
    metadata: { operator: "Alpha" },
    rawRecordChecksum: null,
    ...overrides,
  } as Observation;
}

function context(overrides: Partial<DetailContext> = {}): DetailContext {
  return {
    lang: "en",
    copy: explorerCopy("global", "en"),
    sourceNames: new Map([["fr-afirev", "AFIREV"]]),
    now: NOW,
    origin: ORIGIN,
    ...overrides,
  };
}

const loaded = (party: PartyDetail, observations: Observation[]): DetailState => ({
  kind: "loaded",
  path: "/api/v1/parties/FR/SHR",
  detail: party,
  observations,
});

describe("detailPanelView", () => {
  it("fills the panel as renderDetail of explorer.js does", () => {
    const view = detailPanelView(loaded(detail(), [observation()]), context());

    expect(view).toEqual({
      open: true,
      loadingHidden: true,
      bodyHidden: false,
      emid: "FR-SHR",
      name: "Alpha Laden",
      statusHtml:
        '<span class="status-badge" style="color:#1f7a45;background:#e7f6ee;">Active</span>',
      countryHtml: '<a class="text-link" href="/countries/fr/">France</a>',
      issuingCountryHtml: "France",
      confirmationHtml:
        '<li class="confirmation-item"><span class="role-badge cpo">CPO</span> ' +
        '<span class="confirmation-text">Confirmed by the issuing register: AFIREV</span>' +
        '<span class="confirmation-date">Confirmed on November 28, 2026</span></li>' +
        '<li class="confirmation-item"><span class="role-badge emsp">EMSP</span> ' +
        '<span class="confirmation-text">Not evaluated yet</span></li>',
      conflictHidden: false,
      legalName: "Alpha Laden SAS",
      authority: "Authoritative",
      roles: "CPO (Active), EMSP",
      lastSeen: "3 h ago",
      website: "https://alpha.example/",
      path: "GET /api/v1/parties/FR/SHR",
      jsonHref: "/api/v1/parties/FR/SHR",
      observationsHtml:
        '<article class="observation-card">' +
        '<div class="observation-head">' +
        '<span class="source-name">AFIREV</span>' +
        '<span class="source-id">fr-afirev</span>' +
        "</div>" +
        '<div class="source-level"><span class="status-dot" style="background:#1f9d55" aria-hidden="true"></span>Level of this observation: Authoritative</div>' +
        '<div class="observation-grid">' +
        "<div><span>Observation type</span><div>Official assignment</div></div>" +
        "<div><span>Published status</span><div>Active</div></div>" +
        "<div><span>Scheme</span><div>Emi3</div></div>" +
        "<div><span>Source value</span><div>FR*SHR</div></div>" +
        "<div><span>Retrieved</span><div>1 h ago</div></div>" +
        "</div>" +
        '<div class="meta-extra"><span>operator:</span> Alpha</div>' +
        '<a class="source-link" href="https://afirev.example/list" target="_blank" rel="noreferrer">View official source ↗</a>' +
        "</article>",
    });
  });

  it("leaves out the published status of a rewrite the dataset did not record", () => {
    const view = detailPanelView(
      loaded(detail(), [
        observation({
          status: "UNKNOWN",
          upstreamStatus: null,
          metadata: { statusPolicy: "unknown-non-official-country-with-official-idro" },
        }),
      ]),
      context(),
    );

    expect(view.observationsHtml).not.toContain("Published status");
    expect(view.observationsHtml).toContain("<div><span>Scheme</span><div>Emi3</div></div>");
  });

  it("falls back as the legacy does on missing names, roles and dates", () => {
    const view = detailPanelView(
      loaded(
        detail({
          preferredName: null,
          legalName: null,
          roles: [],
          roleCount: 0,
          website: null,
          hasConflict: false,
          lastSeenAt: "",
        }),
        [],
      ),
      context({ lang: "fr", copy: explorerCopy("global", "fr") }),
    );

    expect(view).toMatchObject({
      name: "FRSHR",
      legalName: "—",
      roles: "—",
      lastSeen: "—",
      website: "",
      conflictHidden: true,
      countryHtml: '<a class="text-link" href="/countries/fr/?lang=fr">France</a>',
      observationsHtml: "",
    });
    expect(
      detailPanelView(loaded(detail({ roles: [], roleCount: 3 }), []), context()),
    ).toMatchObject({ roles: "3" });
  });

  it("shows the loading box while the party loads, and nothing when closed", () => {
    expect(detailPanelView({ kind: "loading", path: "/p" }, context())).toMatchObject({
      open: true,
      loadingHidden: false,
      bodyHidden: true,
    });
    expect(detailPanelView({ kind: "closed" }, context())).toMatchObject({ open: false });
  });

  it("shows no party field on a failed load, where the legacy kept the previous party", () => {
    const view = detailPanelView(
      { kind: "error", path: "/api/v1/parties/FR/SHR", error: "http" },
      context(),
    );

    expect(view).toMatchObject({
      open: true,
      loadingHidden: true,
      bodyHidden: false,
      emid: "",
      name: "",
      statusHtml: "",
      countryHtml: "",
      issuingCountryHtml: "",
      confirmationHtml: "",
      conflictHidden: true,
      website: "",
      observationsHtml: "",
      path: "GET /api/v1/parties/FR/SHR",
    });
  });

  it("escapes every upstream string of the panel and its provenance", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    const view = detailPanelView(
      loaded(
        detail({
          status: hostile,
          countryCode: hostile,
          issuingCountry: hostile,
          roles: [
            {
              role: "CPO",
              status: "ACTIVE",
              issuing: {
                confirmation: hostile,
                confirmedBy: [],
                confirmedAt: null,
                confirmingHealth: null,
              },
            },
          ],
          // An unknown confirmation state, as a newer API could send.
        } as unknown as Partial<PartyDetail>),
        [
          observation({
            sourceId: hostile,
            scheme: hostile,
            sourceValue: hostile,
            observationType: hostile,
            observationKind: "CROSS_REGISTER_LISTING",
            observingJurisdiction: hostile,
            metadata: { [hostile]: hostile },
          }),
        ],
      ),
      context({ sourceNames: new Map() }),
    );

    for (const html of [
      view.statusHtml,
      view.countryHtml,
      view.issuingCountryHtml,
      view.confirmationHtml,
      view.observationsHtml,
    ]) {
      expect(html).not.toContain("<img");
    }
    const escaped = "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;";
    expect(view.observationsHtml).toContain(escaped);
    expect(view.issuingCountryHtml).toContain(escaped);
    // The unknown confirmation state and the observing jurisdiction come
    // out as text.
    expect(view.confirmationHtml).toContain(`<span class="confirmation-text">${escaped}</span>`);
    expect(view.observationsHtml).toContain(
      `<p class="observation-relation">Observed/listed in ${escaped}</p>`,
    );
  });

  it("reads a source name only from the map, never from the prototype", () => {
    const html = observationsHtml([observation({ sourceId: "constructor" })], context());

    expect(html).toContain(
      '"source-name">constructor</span><span class="source-id">constructor</span>',
    );
  });

  it("words DK*MON listed by the Swedish register as a listing, not an assignment", () => {
    const view = detailPanelView(
      loaded(detail({ countryCode: "DK", issuingCountry: "DK", partyId: "MON" }), [
        observation({
          sourceId: "se-energimyndigheten",
          countryCode: "DK",
          observationKind: "CROSS_REGISTER_LISTING",
          observingJurisdiction: "SE",
        }),
      ]),
      context(),
    );

    // The header already links the country: the issuing country is text.
    expect(view.issuingCountryHtml).toBe("Denmark");
    expect(view.observationsHtml).toContain(
      '<p class="observation-relation">Observed/listed in Sweden</p>',
    );
    expect(view.observationsHtml).toContain(
      "<div><span>Observation type</span><div>Listing from another register</div></div>",
    );
    expect(view.observationsHtml).not.toContain("Official assignment");
  });
});

describe("safe URLs", () => {
  it.each([
    ["javascript:alert(1)"],
    ["JaVaScRiPt:alert(1)"],
    [" javascript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["ftp://files.example/"],
    [""],
    [null],
  ])("drops %j", (value) => {
    expect(safeExternalUrl(value, ORIGIN)).toBe("");
  });

  it("keeps http and https, normalised and resolved against the origin", () => {
    expect(safeExternalUrl("HTTPS://Alpha.example", ORIGIN)).toBe("https://alpha.example/");
    expect(safeExternalUrl("//cdn.example/x", ORIGIN)).toBe("https://cdn.example/x");
    expect(safeExternalUrl("example.com", ORIGIN)).toBe(`${ORIGIN}/example.com`);
  });

  it("hides an unsafe website and drops an unsafe source link", () => {
    const view = detailPanelView(
      loaded(detail({ website: "javascript:alert(1)" }), [
        observation({ sourceUrl: "data:text/html,x" }),
      ]),
      context(),
    );

    expect(view.website).toBe("");
    expect(view.observationsHtml).not.toContain("source-link");
    expect(view.observationsHtml).not.toContain("data:");
  });
});

describe("provenance metadata", () => {
  it("shows at most the first 4 keys", () => {
    const html = observationsHtml(
      [observation({ metadata: { a: "1", b: "2", c: "3", d: "4", e: "5" } })],
      context(),
    );

    expect(html.match(/class="meta-extra"/g)).toHaveLength(4);
    expect(html).not.toContain("<span>e:</span>");
  });

  it("drops empty values after taking the first 4 keys, as the legacy does", () => {
    const html = observationsHtml(
      [observation({ metadata: { a: "", b: null, c: "3", d: 4, e: "5" } })],
      context(),
    );

    expect(html.match(/class="meta-extra"/g)).toHaveLength(2);
    expect(html).toContain('<div class="meta-extra"><span>d:</span> 4</div>');
  });

  it("uses the secondary dot and the record id when the source is not authoritative", () => {
    const html = observationsHtml(
      [observation({ authorityLevel: "SECONDARY", sourceValue: "", retrievedAt: "" })],
      context(),
    );

    expect(html).toContain('style="background:#9a6a16"');
    expect(html).toContain("<div><span>Source value</span><div>rec-1</div></div>");
    expect(html).toContain("<div><span>Retrieved</span><div>3 h ago</div></div>");
  });
});

describe("loadSourceNames", () => {
  it("maps source ids to names, and to nothing when the call fails", async () => {
    const ok = await loadSourceNames({
      sources: async () =>
        fresh({ items: [{ id: "fr-afirev", name: "AFIREV" }] } as unknown as SourceList),
    });
    const failed = await loadSourceNames({
      sources: async () => {
        throw new ApiError({ kind: "network", message: "down" });
      },
    });

    expect(ok).toEqual(new Map([["fr-afirev", "AFIREV"]]));
    expect(failed).toEqual(new Map());
  });
});

/**
 * Party and observation calls settled by hand. They ignore the abort
 * signal on purpose: an aborted fetch may already have resolved, so only
 * the controller's generation check can drop it.
 */
function fakeDetailApi() {
  const calls: {
    path: string;
    signal: AbortSignal;
    party: Deferred<ApiResult<PartyDetail>>;
    observations: Deferred<ApiResult<Page<Observation>>>;
  }[] = [];
  const api: DetailApi = {
    party: (countryCode, partyId, options) => {
      const party = deferred<ApiResult<PartyDetail>>();
      calls.push({
        path: `${countryCode}/${partyId}`,
        signal: options?.signal as AbortSignal,
        party,
        observations: deferred(),
      });
      return party.promise;
    },
    partyObservations: () => (calls.at(-1) as (typeof calls)[number]).observations.promise,
  };
  return { api, calls };
}

interface Element {
  name: string;
}

function setup() {
  const { api, calls } = fakeDetailApi();
  const states: DetailState[] = [];
  const focused: string[] = [];
  const closeButton: Element = { name: "close-detail" };
  const elements = new Map<string, Element>();
  const lookups: FocusOrigin[] = [];
  const controller = createDetailController<Element>({
    api,
    onState: (state) => states.push(state),
    focus: {
      focus: (el) => focused.push(el.name),
      panel: () => closeButton,
      find: (origin) => {
        lookups.push(origin);
        const key = origin.kind === "row" ? `${origin.countryCode}/${origin.partyId}` : "resolved";
        return elements.get(key) ?? null;
      },
    },
  });
  const answer = (index: number, party: PartyDetail, observations: Observation[]) => {
    calls[index]?.party.resolve(fresh(party));
    calls[index]?.observations.resolve(
      fresh<Page<Observation>>({ items: observations, pagination: { nextCursor: null } }),
    );
  };
  return {
    controller,
    calls,
    states,
    focused,
    elements,
    lookups,
    answer,
    last: () => states.at(-1),
  };
}

describe("createDetailController", () => {
  it("loads the party and its observations, then shows them", async () => {
    const t = setup();

    t.controller.open("FR", "SHR");
    expect(t.last()).toEqual({ kind: "loading", path: "/api/v1/parties/FR/SHR" });

    const party = detail();
    t.answer(0, party, [observation()]);
    await flush();

    expect(t.last()).toEqual({
      kind: "loaded",
      path: "/api/v1/parties/FR/SHR",
      detail: party,
      observations: [observation()],
    });
  });

  it("shows the error state when the party or its observations fail", async () => {
    const t = setup();

    t.controller.open("FR", "SHR");
    t.calls[0]?.party.reject(new ApiError({ kind: "timeout", message: "slow" }));
    await flush();

    expect(t.last()).toEqual({ kind: "error", path: "/api/v1/parties/FR/SHR", error: "timeout" });
  });

  it("encodes the party path as the client does", () => {
    const t = setup();

    t.controller.open("FR", "A/B?");

    expect(t.last()).toEqual({ kind: "loading", path: "/api/v1/parties/FR/A%2FB%3F" });
  });

  it("drops the late detail of a party after another one was opened", async () => {
    const t = setup();

    t.controller.open("FR", "AAA");
    t.controller.open("FR", "BBB");
    expect(t.calls[0]?.signal.aborted).toBe(true);

    const b = detail({ partyId: "BBB", preferredName: "Bravo" });
    t.answer(1, b, []);
    await flush();
    t.answer(0, detail({ partyId: "AAA", preferredName: "Alpha" }), [observation()]);
    await flush();

    expect(t.last()).toEqual({
      kind: "loaded",
      path: "/api/v1/parties/FR/BBB",
      detail: b,
      observations: [],
    });
  });

  it("never reopens the panel for a detail that settles after the close", async () => {
    const t = setup();

    t.controller.open("FR", "AAA");
    t.controller.close();
    expect(t.calls[0]?.signal.aborted).toBe(true);
    t.answer(0, detail(), []);
    await flush();

    expect(t.last()).toEqual({ kind: "closed" });
    expect(t.controller.state()).toEqual({ kind: "closed" });
  });

  it("moves focus into the panel on open and back to the row on close", () => {
    const t = setup();
    t.elements.set("FR/SHR", { name: "row FR-SHR" });

    t.controller.open("FR", "SHR");
    expect(t.focused).toEqual(["close-detail"]);

    t.controller.close();
    expect(t.focused).toEqual(["close-detail", "row FR-SHR"]);
  });

  it("looks the trigger up again at close, so a re-rendered row still gets the focus", () => {
    const t = setup();
    t.elements.set("FR/SHR", { name: "row before" });

    t.controller.open("FR", "SHR");
    t.elements.set("FR/SHR", { name: "row after" });
    t.controller.close();

    expect(t.focused.at(-1)).toBe("row after");
  });

  it("returns the focus to the resolve banner button when it opened the panel", () => {
    const t = setup();
    t.elements.set("resolved", { name: "open-resolved" });

    t.controller.open("FR", "SHR", { kind: "resolved" });
    t.controller.close();

    expect(t.lookups).toEqual([{ kind: "resolved" }]);
    expect(t.focused.at(-1)).toBe("open-resolved");
  });

  it("leaves the focus alone when the trigger is gone", () => {
    const t = setup();

    t.controller.open("FR", "SHR");
    t.controller.close();

    expect(t.focused).toEqual(["close-detail"]);
  });

  it("keeps the first trigger when another party opens from inside the panel", () => {
    const t = setup();
    t.elements.set("FR/AAA", { name: "row AAA" });

    t.controller.open("FR", "AAA");
    t.controller.open("FR", "BBB");
    t.controller.close();

    expect(t.focused).toEqual(["close-detail", "close-detail", "row AAA"]);
  });

  it("closes on Escape while open, and ignores other keys or a closed panel", () => {
    const t = setup();
    t.elements.set("FR/SHR", { name: "row" });

    expect(t.controller.keydown("Escape")).toBe(false);
    expect(t.states).toEqual([]);

    t.controller.open("FR", "SHR");
    expect(t.controller.keydown("Enter")).toBe(false);
    expect(t.controller.keydown("Escape")).toBe(true);

    expect(t.last()).toEqual({ kind: "closed" });
    expect(t.focused).toEqual(["close-detail", "row"]);
  });
});
