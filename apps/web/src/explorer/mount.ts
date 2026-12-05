// The browser wiring of the explorer component: it reads the scope from the
// root's data attributes, then hands the search and detail controllers the
// API client, the URL and the page, and writes each view they emit into the
// elements of Explorer.astro, by id as the legacy explorer.js did. The
// behaviour lives in the controllers and the view functions; this module
// only reads events and writes the DOM.
import { createApiClient, createDirectoryApi } from "@open-idro-directory/api-client";

import {
  applyDictionary,
  browserEnvironment,
  currentLanguage,
  onLanguageChange,
} from "../i18n/client.ts";
import { COUNTRY_CODES } from "../i18n/shared.ts";
import { copyText } from "./clipboard.ts";
import { explorerCopy } from "./copy.ts";
import { createExplorerSearchScope, explorerLanguage, readExplorerScope } from "./core.ts";
import {
  createDetailController,
  detailPanelView,
  loadSourceNames,
  type DetailState,
} from "./detail.ts";
import {
  availableCountryCodes,
  countryOptionsHtml,
  roleOptionsHtml,
  statusOptionsHtml,
} from "./filters.ts";
import {
  apiLineView,
  contextLabelHtml,
  foreignNoticeHtml,
  resolveBannerHtml,
  resolveFailedNotice,
  resultsView,
} from "./render.ts";
import { createSearchController, freshData, type SearchView } from "./search.ts";
import { createUrlState } from "./state.ts";
import { createDomWriter } from "./writer.ts";

const COPIED_MS = 1500;

/** Boots the explorer whose root element is `root`. */
export function mountExplorer(root: HTMLElement): void {
  const env = browserEnvironment();
  const scope = readExplorerScope((name) => root.getAttribute(name));
  let lang = explorerLanguage(scope, currentLanguage(env));
  const copy = () => explorerCopy(scope.kind, lang);
  const api = createDirectoryApi(createApiClient());

  const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T | null;
  // Touches an element only when its value changes: the live result count is
  // announced once per change, and the banner keeps the focus of its button.
  const writer = createDomWriter(byId);
  const setText = (id: string, text: string) => writer.text(id, text);
  const setHtml = (id: string, html: string) => writer.html(id, html);
  const setHidden = (id: string, hidden: boolean) => {
    const element = byId(id);
    if (element) element.hidden = hidden;
  };
  const select = (id: string) => {
    const element = document.getElementById(id);
    return element instanceof HTMLSelectElement ? element : null;
  };

  let counts: Readonly<Record<string, number>> = {};
  let sourceNames: ReadonlyMap<string, string> = new Map();
  let showApi = false;
  let copied = false;

  const findRow = (countryCode: string, partyId: string) =>
    document.querySelector<HTMLElement>(
      `.table-row[data-country="${CSS.escape(countryCode)}"][data-party="${CSS.escape(partyId)}"]`,
    );

  const searchScope = createExplorerSearchScope(scope, { knownCountries: COUNTRY_CODES });
  const search = createSearchController({
    api,
    scope: searchScope,
    url: createUrlState(searchScope, { location, history }),
    onView: renderSearch,
    enrichment: { api, onRoles: () => renderResults(search.view()) },
  });

  const detail = createDetailController<HTMLElement>({
    api,
    onState: renderDetail,
    focus: {
      focus: (element) => element.focus(),
      panel: () => byId("close-detail"),
      find: (origin) =>
        origin.kind === "resolved"
          ? byId("open-resolved")
          : findRow(origin.countryCode, origin.partyId),
    },
  });

  function renderOptions(state = search.view().state) {
    const dict = copy();
    byId("query")?.setAttribute("aria-label", dict.searchLabel);
    const country = select("country");
    if (country) {
      country.innerHTML = countryOptionsHtml(
        availableCountryCodes(counts),
        state.country,
        dict,
        lang,
      );
      country.setAttribute("aria-label", dict.countryFilterLabel);
    }
    const role = select("role");
    if (role) {
      role.innerHTML = roleOptionsHtml(state.role, dict);
      role.setAttribute("aria-label", dict.roleFilterLabel);
    }
    const status = select("status");
    if (status) {
      status.innerHTML = statusOptionsHtml(state.status, dict, lang);
      status.setAttribute("aria-label", dict.statusFilterLabel);
    }
  }

  function renderContext(view: SearchView) {
    if (scope.kind !== "global") return;
    const countryCount = availableCountryCodes(counts).length;
    setHtml(
      "context-label",
      contextLabelHtml(view.state.country, countryCount, explorerCopy("global", lang), lang),
    );
  }

  function renderApiLine(view: SearchView) {
    const line = apiLineView(view.apiPath, showApi, copied, copy());
    setHidden("api-line", line.hidden);
    setText("request-path", line.request);
    byId("open-json")?.setAttribute("href", line.href);
    setText("toggle-api-label", line.toggleLabel);
    setText("copy-request", line.copyLabel);
  }

  function renderResults(view: SearchView) {
    const section = resultsView(view.results, search.roles(), copy(), lang);
    // Rewriting the rows (the roles of a page arriving, say) removes the row
    // that has the keyboard focus: the focus goes back to its new copy.
    const focused = document.activeElement?.closest<HTMLElement>("#results .table-row");
    setHtml("results", section.rowsHtml);
    const { country, party } = focused?.dataset ?? {};
    if (focused && !focused.isConnected && country && party) findRow(country, party)?.focus();
    setHidden("loading", section.loadingHidden);
    setHidden("empty", section.emptyHidden);
    setHidden("search-error", section.errorHidden);
    setHidden("load-more-wrap", section.loadMoreHidden);
    const more = byId<HTMLButtonElement>("load-more");
    if (more) more.disabled = section.loadMoreDisabled;
    setText("result-label", section.countLabel);
  }

  function renderSearch(view: SearchView) {
    const dict = copy();
    const banner = resolveBannerHtml(view.resolved, dict, lang);
    setHtml("resolve-banner", banner);
    setHidden("resolve-banner", !banner);
    const failed = resolveFailedNotice(view.resolveFailed, view.results, dict);
    setText("resolve-failed", failed);
    setHidden("resolve-failed", !failed);
    const notice = foreignNoticeHtml(view.results, counts, dict, lang);
    setHtml("foreign-notice", notice);
    setHidden("foreign-notice", !notice);
    renderApiLine(view);
    renderContext(view);
    renderResults(view);
  }

  function renderDetail(state: DetailState) {
    const panel = detailPanelView(state, {
      lang,
      copy: copy(),
      sourceNames,
      now: Date.now(),
      origin: location.origin,
    });
    document.body.classList.toggle("detail-open", panel.open);
    setHidden("detail-backdrop", !panel.open);
    setHidden("detail-panel", !panel.open);
    setHidden("detail-loading", panel.loadingHidden);
    setHidden("detail-body", panel.bodyHidden);
    setText("detail-emid", panel.emid);
    setText("detail-name", panel.name);
    setHtml("detail-status", panel.statusHtml);
    setHtml("detail-country", panel.countryHtml);
    setHtml("detail-issuing-country", panel.issuingCountryHtml);
    setHtml("detail-confirmation", panel.confirmationHtml);
    setHidden("detail-conflict", panel.conflictHidden);
    setText("detail-legal-name", panel.legalName);
    setText("detail-authority", panel.authority);
    setText("detail-roles", panel.roles);
    setText("detail-last-seen", panel.lastSeen);
    setHidden("detail-website-wrap", !panel.website);
    const website = byId("detail-website");
    if (website) {
      website.textContent = panel.website;
      website.setAttribute("href", panel.website || "#");
    }
    setText("detail-path", panel.path);
    byId("detail-open-json")?.setAttribute("href", panel.jsonHref || "#");
    setHtml("observations", panel.observationsHtml);
  }

  function renderAll() {
    if (scope.kind === "global") {
      applyDictionary(env.document, explorerCopy("global", lang));
    }
    renderOptions();
    renderSearch(search.view());
    renderDetail(detail.state());
  }

  function submit() {
    search.submit({
      q: byId<HTMLInputElement>("query")?.value ?? "",
      country: select("country")?.value ?? "",
      role: select("role")?.value ?? "",
      status: select("status")?.value ?? "",
    });
  }

  byId("explore-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  for (const id of ["country", "role", "status"]) select(id)?.addEventListener("change", submit);
  byId("toggle-api")?.addEventListener("click", () => {
    showApi = !showApi;
    renderApiLine(search.view());
  });
  byId("copy-request")?.addEventListener("click", async () => {
    const done = await copyText(
      (text) => navigator.clipboard.writeText(text),
      `${location.origin}${search.view().apiPath}`,
    );
    if (!done) return;
    copied = true;
    renderApiLine(search.view());
    setTimeout(() => {
      copied = false;
      renderApiLine(search.view());
    }, COPIED_MS);
  });
  byId("load-more")?.addEventListener("click", () => search.loadMore());
  // The retry button hides itself: the keyboard focus moves to the search box.
  byId("retry-search")?.addEventListener("click", () => {
    search.retry();
    byId("query")?.focus({ preventScroll: true });
  });
  byId("results")?.addEventListener("click", (event) => {
    const row = (event.target as Element | null)?.closest<HTMLElement>(".table-row");
    const { country, party } = row?.dataset ?? {};
    if (country && party) detail.open(country, party);
  });
  byId("resolve-banner")?.addEventListener("click", (event) => {
    if (!(event.target as Element | null)?.closest("#open-resolved")) return;
    const party = search.view().resolved?.party;
    if (party) detail.open(party.countryCode, party.partyId, { kind: "resolved" });
  });
  byId("detail-backdrop")?.addEventListener("click", () => detail.close());
  byId("close-detail")?.addEventListener("click", () => detail.close());
  document.addEventListener("keydown", (event) => {
    detail.keydown(event.key);
  });
  if (scope.kind === "global") {
    onLanguageChange(env.document, (next) => {
      lang = next;
      renderAll();
    });
  }

  search.start();
  const { state } = search.view();
  const query = byId<HTMLInputElement>("query");
  if (query) query.value = state.q;
  renderAll();
  root.hidden = false;

  void (async () => {
    try {
      const data = freshData(await api.stats());
      counts = data.countsByIdentifierCountry || data.countsByCountry || {};
    } catch {
      counts = {};
    }
    renderOptions();
    renderSearch(search.view());
  })();
  void loadSourceNames(api).then((names) => {
    sourceNames = names;
  });
}
