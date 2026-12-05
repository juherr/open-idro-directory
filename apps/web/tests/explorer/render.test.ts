import type { Party } from "@open-idro-directory/api-client";
import { describe, expect, it } from "vitest";

import { explorerCopy } from "../../src/explorer/copy.ts";
import {
  apiLineView,
  contextLabelHtml,
  emptyStateHtml,
  foreignNoticeHtml,
  loadingStateHtml,
  resolveBannerHtml,
  resolveFailedNotice,
  resultRowsHtml,
  resultsView,
  roleBadgeHtml,
  statusBadgeHtml,
} from "../../src/explorer/render.ts";
import type { ResultsView } from "../../src/explorer/search.ts";

const en = explorerCopy("global", "en");
const fr = explorerCopy("global", "fr");

function party(overrides: Partial<Party> = {}): Party {
  return {
    key: "FR:SHR",
    countryCode: "FR",
    issuingCountry: "FR",
    partyId: "SHR",
    eMobilityId: "FRSHR",
    preferredName: "Alpha Laden",
    legalName: "Alpha Laden SAS",
    website: null,
    status: "ACTIVE",
    highestAuthorityLevel: "AUTHORITATIVE",
    roleCount: 2,
    observationCount: 1,
    hasConflict: false,
    firstSeenAt: "2026-01-01T00:00:00Z",
    lastSeenAt: "2026-01-02T00:00:00Z",
    roles: [],
    ...overrides,
  };
}

const HOSTILE = `<script>alert("x")</script>' javascript:alert(1)`;
const ESCAPED = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#039; javascript:alert(1)";

/** Every `class="…"` of `html`, in document order. */
const classes = (html: string) => [...html.matchAll(/class="([^"]*)"/g)].map((match) => match[1]);

/** Fails when `html` carries a raw tag, quote-breaking value or a script URL in an attribute. */
function expectInert(html: string) {
  expect(html).not.toContain("<script");
  expect(html).not.toMatch(/(href|src)="\s*javascript:/i);
  expect(html).not.toContain(`"x")`);
}

describe("statusBadgeHtml and roleBadgeHtml", () => {
  it("colours a status badge as shared.js does", () => {
    expect(statusBadgeHtml("ACTIVE", "en")).toBe(
      '<span class="status-badge" style="color:#1f7a45;background:#e7f6ee;">Active</span>',
    );
    expect(statusBadgeHtml("REVOKED", "fr")).toBe(
      '<span class="status-badge" style="color:#b42318;background:#fdecea;">Révoqué</span>',
    );
    expect(statusBadgeHtml("", "en")).toBe(
      '<span class="status-badge" style="color:#6b7886;background:#eef1f4;">—</span>',
    );
  });

  it("classes a role badge as shared.js does", () => {
    expect(roleBadgeHtml("CPO")).toBe('<span class="role-badge cpo">CPO</span>');
    expect(roleBadgeHtml("EMSP")).toBe('<span class="role-badge emsp">EMSP</span>');
    expect(roleBadgeHtml("NSP")).toBe('<span class="role-badge other">NSP</span>');
    expect(roleBadgeHtml("")).toBe('<span class="role-badge other">—</span>');
  });

  it("escapes a hostile status or role", () => {
    expect(statusBadgeHtml(HOSTILE, "en")).toContain(`;">${ESCAPED}</span>`);
    expectInert(statusBadgeHtml(HOSTILE, "fr"));
    expect(roleBadgeHtml(HOSTILE)).toBe(`<span class="role-badge other">${ESCAPED}</span>`);
  });
});

describe("resultRowsHtml", () => {
  it("builds the row of explorer.js, with the same classes in the same order", () => {
    const html = resultRowsHtml([party()], new Map([["FR:SHR", ["CPO", "EMSP"]]]), "en");
    // explorer.js:337-346, statusBadge and roleBadge of shared.js:153-168.
    expect(classes(html)).toEqual([
      "table-row",
      "row-id",
      "row-name",
      "row-country",
      "status-badge",
      "role-list",
      "role-badge cpo",
      "role-badge emsp",
      "row-arrow",
    ]);
    expect(html).toBe(
      '<button class="table-row" type="button" data-country="FR" data-party="SHR">' +
        '<span class="row-id">FR-SHR</span>' +
        '<span class="row-name"><strong>Alpha Laden</strong><span>Alpha Laden SAS</span></span>' +
        '<span class="row-country">France</span>' +
        '<span><span class="status-badge" style="color:#1f7a45;background:#e7f6ee;">Active</span></span>' +
        '<span class="role-list"><span class="role-badge cpo">CPO</span><span class="role-badge emsp">EMSP</span></span>' +
        '<span class="row-arrow">›</span>' +
        "</button>",
    );
  });

  it("names the row by preferred, then legal name, then identifier, with the legal name below", () => {
    // explorer.js:334-335 repeats the legal name when there is no preferred name.
    const legalOnly = resultRowsHtml([party({ preferredName: null })], new Map(), "en");
    expect(legalOnly).toContain("<strong>Alpha Laden SAS</strong><span>Alpha Laden SAS</span>");
    const same = resultRowsHtml([party({ legalName: "Alpha Laden" })], new Map(), "en");
    expect(same).toContain("<strong>Alpha Laden</strong><span></span>");
    const bare = resultRowsHtml([party({ preferredName: null, legalName: null })], new Map(), "fr");
    expect(bare).toContain("<strong>FRSHR</strong><span></span>");
    expect(bare).toContain('<span class="row-country">France</span>');
  });

  it("shows one skeleton pill per role until the roles load, and a dash when there are none", () => {
    const pending = resultRowsHtml([party({ roleCount: 3 })], new Map(), "en");
    expect(pending.match(/skeleton-pill/g)).toHaveLength(3);
    const noCount = resultRowsHtml([party({ roleCount: 0 })], new Map(), "en");
    expect(noCount.match(/skeleton-pill/g)).toHaveLength(1);
    const none = resultRowsHtml([party()], new Map([["FR:SHR", []]]), "en");
    expect(none).toContain(
      '<span class="role-list"><span style="font-size:13px;color:#b8c4cf;">—</span></span>',
    );
  });

  it("shows no confirmation badge: the legacy rows have none and list answers carry no roles", () => {
    const confirmed = party({
      roles: [
        {
          role: "CPO",
          status: "ACTIVE",
          highestAuthorityLevel: "AUTHORITATIVE",
          observationCount: 1,
          hasConflict: false,
          issuing: {
            confirmation: "CONFIRMED",
            confirmedBy: ["fr-afirev"],
            confirmedAt: null,
            confirmingHealth: null,
          },
        },
      ],
    });
    const roles = new Map([["FR:SHR", ["CPO"]]]);
    expect(resultRowsHtml([confirmed], roles, "en")).toBe(resultRowsHtml([party()], roles, "en"));
  });

  it("escapes every upstream field of a row", () => {
    const html = resultRowsHtml(
      [
        party({
          key: HOSTILE,
          countryCode: HOSTILE,
          partyId: HOSTILE,
          eMobilityId: HOSTILE,
          preferredName: HOSTILE,
          legalName: `${HOSTILE}!`,
          status: HOSTILE,
        }),
      ],
      new Map([[HOSTILE, [HOSTILE]]]),
      "en",
    );
    expectInert(html);
    expect(html).toContain(`data-country="${ESCAPED}"`);
    expect(html).toContain(`data-party="${ESCAPED}"`);
    expect(html).toContain(`<strong>${ESCAPED}</strong>`);
    expect(html).toContain(`<span>${ESCAPED}!</span>`);
    expect(html).toContain(`<span class="row-country">${ESCAPED}</span>`);
    expect(html).toContain(`<span class="role-badge other">${ESCAPED}</span>`);
  });
});

describe("resultsView", () => {
  const rows = [party(), party({ key: "FR:ABC", partyId: "ABC" })];
  const view = (results: ResultsView) => resultsView(results, new Map(), en, "en");

  it("hides every box and announces nothing before the first query", () => {
    expect(view({ kind: "idle" })).toEqual({
      rowsHtml: "",
      loadingHidden: true,
      emptyHidden: true,
      errorHidden: true,
      loadMoreHidden: true,
      loadMoreDisabled: false,
      countLabel: "",
    });
  });

  it("shows the loading box alone while the first page loads", () => {
    expect(view({ kind: "loading" })).toEqual({
      rowsHtml: "",
      loadingHidden: false,
      emptyHidden: true,
      errorHidden: true,
      loadMoreHidden: true,
      loadMoreDisabled: false,
      countLabel: "",
    });
  });

  it("shows the rows, the count and « load more » while a cursor remains", () => {
    const shown = view({
      kind: "results",
      items: rows,
      page: rows,
      nextCursor: "c2",
      appending: false,
    });
    expect(shown).toMatchObject({
      loadingHidden: true,
      emptyHidden: true,
      loadMoreHidden: false,
      loadMoreDisabled: false,
      countLabel: "2 operators shown",
    });
    expect(shown.rowsHtml.match(/class="table-row"/g)).toHaveLength(2);
    expect(
      resultsView(
        { kind: "results", items: rows, page: rows, nextCursor: null, appending: false },
        new Map(),
        fr,
        "fr",
      ).countLabel,
    ).toBe("2 opérateurs affichés");
  });

  it("hides « load more » on the last page and disables it while a page is appended", () => {
    const last = view({
      kind: "results",
      items: rows,
      page: rows,
      nextCursor: null,
      appending: false,
    });
    expect(last.loadMoreHidden).toBe(true);
    const appending = view({
      kind: "results",
      items: rows,
      page: rows,
      nextCursor: "c2",
      appending: true,
    });
    expect(appending).toMatchObject({ loadMoreHidden: false, loadMoreDisabled: true });
    expect(appending.rowsHtml.match(/class="table-row"/g)).toHaveLength(2);
  });

  it("shows the empty box and a zero count on an empty first page", () => {
    expect(view({ kind: "empty" })).toEqual({
      rowsHtml: "",
      loadingHidden: true,
      emptyHidden: false,
      errorHidden: true,
      loadMoreHidden: true,
      loadMoreDisabled: false,
      countLabel: "0 operators shown",
    });
  });

  it("shows the error box, not the empty one, on a failed first page", () => {
    expect(view({ kind: "error", error: "timeout", items: [] })).toEqual({
      rowsHtml: "",
      loadingHidden: true,
      emptyHidden: true,
      errorHidden: false,
      loadMoreHidden: true,
      loadMoreDisabled: false,
      countLabel: "Search failed",
    });
    expect(
      resultsView({ kind: "error", error: "http", items: [] }, new Map(), fr, "fr").countLabel,
    ).toBe("Échec de la recherche");
  });

  it("keeps the rows shown and puts the error box in place of « load more » when a further page fails", () => {
    const failed = view({ kind: "error", error: "network", items: rows });
    expect(failed).toMatchObject({
      emptyHidden: true,
      errorHidden: false,
      loadingHidden: true,
      loadMoreHidden: true,
      countLabel: "2 operators shown · Search failed",
    });
    expect(failed.rowsHtml.match(/class="table-row"/g)).toHaveLength(2);
  });

  it("hides the error box outside a failure", () => {
    for (const results of [
      { kind: "idle" },
      { kind: "loading" },
      { kind: "empty" },
      { kind: "results", items: rows, page: rows, nextCursor: null, appending: false },
    ] as const) {
      expect(view(results).errorHidden).toBe(true);
    }
  });

  it("shows nothing but the notice on a foreign identifier", () => {
    expect(view({ kind: "foreign-notice", countryCode: "DE", emobilityId: "DE*ABC" })).toEqual(
      view({ kind: "idle" }),
    );
  });
});

describe("loadingStateHtml and emptyStateHtml", () => {
  it("words the boxes of explore/index.html from the dictionary", () => {
    expect(loadingStateHtml(fr)).toBe(
      '<span class="spinner" aria-hidden="true"></span><span>Chargement...</span>',
    );
    expect(emptyStateHtml(en)).toBe(
      "<strong>No results</strong><span>Adjust your search or filters.</span>",
    );
  });
});

describe("resolveFailedNotice", () => {
  const loading: ResultsView = { kind: "loading" };

  it("is empty unless the resolve failed", () => {
    expect(resolveFailedNotice(false, loading, en)).toBe("");
  });

  it("words the failed identifier lookup next to the search results", () => {
    const results: ResultsView = { kind: "empty" };
    expect(resolveFailedNotice(true, results, en)).toBe(
      "The exact identifier lookup failed. The list below shows the search results only.",
    );
    expect(resolveFailedNotice(true, loading, fr)).toBe(
      "La recherche exacte de l'identifiant a échoué. La liste ci-dessous ne montre que les résultats de la recherche.",
    );
  });

  it("leaves a failed search to the error box", () => {
    expect(resolveFailedNotice(true, { kind: "error", error: "http", items: [] }, en)).toBe("");
  });
});

describe("resolveBannerHtml", () => {
  it("is empty without a resolved party", () => {
    expect(resolveBannerHtml(null, en, "en")).toBe("");
  });

  it("builds the banner of explore/index.html", () => {
    const html = resolveBannerHtml(
      {
        input: "FR*SHR",
        party: party({
          roles: [
            {
              role: "CPO",
              status: "ACTIVE",
              highestAuthorityLevel: "AUTHORITATIVE",
              observationCount: 1,
              hasConflict: false,
              issuing: {
                confirmation: null,
                confirmedBy: null,
                confirmedAt: null,
                confirmingHealth: null,
              },
            },
          ],
        }),
      },
      fr,
      "fr",
    );
    expect(classes(html)).toEqual([
      "resolve-eyebrow",
      "resolve-main",
      "resolve-name",
      "mono-id",
      "status-badge",
      "resolve-sub",
      "secondary-button",
    ]);
    expect(html).toContain("<span>Identifiant résolu</span> · <span>FR*SHR</span>");
    expect(html).toContain('<span class="resolve-name">Alpha Laden</span>');
    expect(html).toContain('<span class="mono-id">FR-SHR</span>');
    expect(html).toContain('<div class="resolve-sub">France · CPO</div>');
    expect(html).toContain(
      '<button class="secondary-button" type="button" id="open-resolved"><span>Voir la provenance</span> →</button>',
    );
  });

  it("counts the roles when the party lists none", () => {
    const html = resolveBannerHtml({ input: "FRSHR", party: party() }, en, "en");
    expect(html).toContain('<div class="resolve-sub">France · 2 roles</div>');
  });

  it("escapes every upstream field of the banner", () => {
    const html = resolveBannerHtml(
      {
        input: HOSTILE,
        party: party({
          preferredName: HOSTILE,
          countryCode: HOSTILE,
          partyId: HOSTILE,
          status: HOSTILE,
          roles: [
            {
              role: HOSTILE,
              status: "ACTIVE",
              highestAuthorityLevel: "AUTHORITATIVE",
              observationCount: 1,
              hasConflict: false,
              issuing: {
                confirmation: HOSTILE,
                confirmedBy: [HOSTILE],
                confirmedAt: null,
                confirmingHealth: null,
              },
            },
          ],
        }),
      },
      en,
      "en",
    );
    expectInert(html);
    expect(html).toContain(`<span>${ESCAPED}</span>`);
    expect(html).toContain(`<span class="resolve-name">${ESCAPED}</span>`);
    expect(html).toContain(`<div class="resolve-sub">${ESCAPED} · ${ESCAPED}</div>`);
  });
});

describe("foreignNoticeHtml", () => {
  const notice = { kind: "foreign-notice", countryCode: "DE", emobilityId: "DE*ABC" } as const;
  const country = explorerCopy("country", "fr");

  it("is empty for any other view", () => {
    expect(foreignNoticeHtml({ kind: "empty" }, { DE: 3 }, country, "fr")).toBe("");
  });

  it("links the country once the stats show it has a page", () => {
    expect(foreignNoticeHtml(notice, { DE: 3 }, country, "fr")).toBe(
      'DE*ABC relève d&#039;un autre pays : <a class="text-link" href="/countries/de/?lang=fr">Allemagne</a>.',
    );
  });

  it("leaves the name plain before the stats load or when the country has no identifier", () => {
    expect(foreignNoticeHtml(notice, null, explorerCopy("country", "en"), "en")).toBe(
      "DE*ABC belongs to Germany.",
    );
    expect(foreignNoticeHtml(notice, { DE: 0 }, explorerCopy("country", "en"), "en")).toBe(
      "DE*ABC belongs to Germany.",
    );
  });

  it("escapes the identifier, replacement patterns included", () => {
    const html = foreignNoticeHtml(
      { ...notice, emobilityId: `${HOSTILE}$'$&` },
      { DE: 1 },
      explorerCopy("country", "en"),
      "en",
    );
    expectInert(html);
    expect(html.startsWith(`${ESCAPED}$&#039;$&amp; belongs to `)).toBe(true);
  });
});

describe("apiLineView", () => {
  it("shows the request only when asked and when something is fetched", () => {
    const path = "/api/v1/parties?limit=25&q=alpha";
    expect(apiLineView(path, true, false, en)).toEqual({
      hidden: false,
      request: `GET ${path}`,
      href: path,
      toggleLabel: "Hide API request",
      copyLabel: "Copy",
    });
    expect(apiLineView(path, false, true, fr)).toMatchObject({
      hidden: true,
      toggleLabel: "Voir la requête API",
      copyLabel: "Copié",
    });
    expect(apiLineView("", true, false, en)).toMatchObject({ hidden: true, request: "GET " });
  });

  it("links only a site-relative path", () => {
    expect(apiLineView("javascript:alert(1)", true, false, en).href).toBe("");
    expect(apiLineView("//evil.example/api", true, false, en).href).toBe("");
  });
});

describe("contextLabelHtml", () => {
  it("counts the countries, then links the selected one to its page", () => {
    expect(contextLabelHtml("", 19, en, "en")).toBe("IDRO directory · 19 countries");
    expect(contextLabelHtml("DE", 1, fr, "fr")).toBe(
      'Annuaire IDRO · 1 pays · <a class="text-link" href="/countries/de/?lang=fr">Allemagne</a>',
    );
  });

  it("leaves an invalid country code unlinked and escaped", () => {
    const html = contextLabelHtml(HOSTILE, 2, en, "en");
    expectInert(html);
    expect(html).toBe(`IDRO directory · 2 countries · ${ESCAPED}`);
  });
});
