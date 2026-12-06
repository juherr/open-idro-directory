// The explorer's detail panel, as `openDetail`, `renderDetail`,
// `closeDetail` and the source names of `loadContext` in the legacy
// explorer.js, without the DOM. The page script hands the controller the
// API client, a sink for each state and a focus seam, then writes the
// fields of `detailPanelView` into the panel. Opening a party aborts the
// requests of the one before; a generation check still drops a response
// that settled before the abort reached it.
import type { DirectoryApi, Observation, PartyDetail } from "@open-idro-directory/api-client";

import { escapeHtml } from "../html.ts";
import { relativeTime } from "../i18n/format.ts";
import type { Lang } from "../i18n/lang.ts";
import { countryName } from "../i18n/shared.ts";
import type { ExplorerCommonCopy } from "./copy.ts";
import { EXPLORER_CONSTANTS } from "./copy.ts";
import { authorityLevelLabel, formatEnum, formatIdentifier, statusLabel } from "./core.ts";
import { issuingConfirmationHtml, observationFacts, type ProvenanceCopy } from "./provenance.ts";
import { countryLinkHtml, statusBadgeHtml } from "./render.ts";
import { errorKind, freshData, type SearchErrorKind } from "./search.ts";

/** The two endpoints the panel reads. */
export type DetailApi = Pick<DirectoryApi, "party" | "partyObservations">;

/** What the panel holds; `path` is the party's `GET` path. */
export type DetailState =
  | { kind: "closed" }
  | { kind: "loading"; path: string }
  | {
      kind: "loaded";
      path: string;
      detail: PartyDetail;
      observations: readonly Observation[];
    }
  | { kind: "error"; path: string; error: SearchErrorKind };

/** What opened the panel, looked up again when it closes. */
export type FocusOrigin =
  | { kind: "row"; countryCode: string; partyId: string }
  /** The `#open-resolved` button of the resolve banner. */
  | { kind: "resolved" };

/** The focus moves of the panel, over the page's element type `T`. */
export interface FocusSeam<T> {
  focus(el: T): void;
  /** The element that takes the focus when the panel opens. */
  panel(): T | null;
  /**
   * The element of `origin` at close time: rows and the banner button may
   * have been rendered again since the panel opened. `null` leaves the
   * focus where it is.
   */
  find(origin: FocusOrigin): T | null;
}

export interface DetailSeams<T> {
  api: DetailApi;
  /** Called with every new state. */
  onState: (state: DetailState) => void;
  focus?: FocusSeam<T>;
}

export interface DetailController {
  /** Opens the panel on a party; `origin` defaults to the party's row. */
  open(countryCode: string, partyId: string, origin?: FocusOrigin): void;
  /** Closes the panel and drops whatever is still loading. */
  close(): void;
  /** Closes the panel on Escape while it is open; `true` when the key was used. */
  keydown(key: string): boolean;
  /** The last state emitted. */
  state(): DetailState;
}

/** The `GET` path of a party, its segments encoded as the API client does. */
export function partyApiPath(countryCode: string, partyId: string): string {
  return `/api/v1/parties/${encodeURIComponent(countryCode)}/${encodeURIComponent(partyId)}`;
}

export function createDetailController<T>(seams: DetailSeams<T>): DetailController {
  const { api, onState, focus } = seams;
  let state: DetailState = { kind: "closed" };
  // Bumped by every open and close: a response for another party is dropped.
  let generation = 0;
  let controller = new AbortController();
  let origin: FocusOrigin | null = null;

  const emit = (next: DetailState) => {
    state = next;
    onState(state);
  };

  function supersede() {
    generation += 1;
    controller.abort();
    controller = new AbortController();
    return generation;
  }

  async function load(current: number, path: string, countryCode: string, partyId: string) {
    const { signal } = controller;
    let next: DetailState;
    try {
      const [detail, observations] = await Promise.all([
        api.party(countryCode, partyId, { signal }),
        api.partyObservations(countryCode, partyId, { signal }),
      ]);
      next = {
        kind: "loaded",
        path,
        detail: freshData(detail),
        observations: freshData(observations).items,
      };
    } catch (error) {
      next = { kind: "error", path, error: errorKind(error) };
    }
    if (current !== generation) return;
    emit(next);
  }

  function close() {
    supersede();
    emit({ kind: "closed" });
    const target = origin && focus?.find(origin);
    origin = null;
    if (target) focus?.focus(target);
  }

  return {
    open: (countryCode, partyId, from) => {
      const current = supersede();
      const path = partyApiPath(countryCode, partyId);
      // A party opened from inside the panel keeps the first trigger.
      if (state.kind === "closed") origin = from ?? { kind: "row", countryCode, partyId };
      emit({ kind: "loading", path });
      const target = focus?.panel();
      if (target) focus?.focus(target);
      void load(current, path, countryCode, partyId);
    },
    close,
    keydown: (key) => {
      if (key !== "Escape" || state.kind === "closed") return false;
      close();
      return true;
    },
    state: () => state,
  };
}

/** What the page needs to word the panel. */
export interface DetailContext {
  lang: Lang;
  copy: Pick<
    ExplorerCommonCopy,
    "obType" | "scheme" | "sourceValue" | "retrieved" | "viewSource" | "publishedStatus"
  > &
    ProvenanceCopy;
  /** Source names by id, from `loadSourceNames`. */
  sourceNames: ReadonlyMap<string, string>;
  /** The clock of the relative times. */
  now: number;
  /** The page origin, against which a relative URL resolves. */
  origin: string;
}

/**
 * The fields of the panel: `…Html` ones are written as HTML, the others
 * as text, as renderDetail of explorer.js does.
 */
export interface DetailPanelView {
  open: boolean;
  loadingHidden: boolean;
  bodyHidden: boolean;
  emid: string;
  name: string;
  statusHtml: string;
  countryHtml: string;
  /** The content of `#detail-issuing-country`: the country whose register issues the identifier. */
  issuingCountryHtml: string;
  /** The content of `#detail-confirmation`: one item per role. */
  confirmationHtml: string;
  conflictHidden: boolean;
  legalName: string;
  authority: string;
  roles: string;
  lastSeen: string;
  /** The safe website, `""` when there is none: `#detail-website-wrap` is then hidden. */
  website: string;
  /** The text of `#detail-path`. */
  path: string;
  /** The site-relative `href` of `#detail-open-json`. */
  jsonHref: string;
  /** The content of `#observations`. */
  observationsHtml: string;
}

const BLANK: DetailPanelView = {
  open: false,
  loadingHidden: true,
  bodyHidden: true,
  emid: "",
  name: "",
  statusHtml: "",
  countryHtml: "",
  issuingCountryHtml: "",
  confirmationHtml: "",
  conflictHidden: true,
  legalName: "",
  authority: "",
  roles: "",
  lastSeen: "",
  website: "",
  path: "",
  jsonHref: "",
  observationsHtml: "",
};

/**
 * `value` as an absolute http(s) URL, resolved against `origin`, or `""`
 * for anything else (`javascript:`, `data:`, unparsable), as
 * safeExternalUrl of explorer.js.
 */
export function safeExternalUrl(value: string | null | undefined, origin: string): string {
  if (!value) return "";
  try {
    const url = new URL(value, origin);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function rolesText(detail: PartyDetail, lang: Lang): string {
  if (!detail.roles?.length) return String(detail.roleCount || "—");
  return detail.roles
    .map((role) => `${role.role}${role.status ? ` (${statusLabel(role.status, lang)})` : ""}`)
    .join(", ");
}

// The legacy takes the first 4 keys, then drops the empty ones.
function metadataHtml(metadata: Record<string, unknown> | null | undefined): string {
  const entries = Object.entries(metadata || {}).slice(0, 4);
  return entries
    .filter(([, value]) => value != null && value !== "")
    .map(
      ([key, value]) =>
        `<div class="meta-extra"><span>${escapeHtml(key)}:</span> ${escapeHtml(String(value))}</div>`,
    )
    .join("");
}

function cellHtml(label: string, value: string): string {
  return `<div><span>${escapeHtml(label)}</span><div>${escapeHtml(value)}</div></div>`;
}

function observationHtml(observation: Observation, ctx: DetailContext): string {
  const { copy, lang } = ctx;
  const dot = observation.authorityLevel === "AUTHORITATIVE" ? "#1f9d55" : "#9a6a16";
  const facts = observationFacts(observation, ctx);
  const sourceName = ctx.sourceNames.get(observation.sourceId) || observation.sourceId;
  const sourceUrl = safeExternalUrl(observation.sourceUrl, ctx.origin);
  const sourceLink = sourceUrl
    ? `<a class="source-link" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(copy.viewSource)} ${EXPLORER_CONSTANTS.external}</a>`
    : "";
  const retrieved = observation.retrievedAt || observation.lastSeenAt;
  return (
    `<article class="observation-card">` +
    `<div class="observation-head">` +
    `<span class="source-name">${escapeHtml(sourceName)}</span>` +
    `<span class="source-id">${escapeHtml(observation.sourceId)}</span>` +
    `</div>` +
    (facts.relation ? `<p class="observation-relation">${escapeHtml(facts.relation)}</p>` : "") +
    `<div class="source-level"><span class="status-dot" style="background:${dot}" aria-hidden="true"></span>${escapeHtml(facts.level)}</div>` +
    `<div class="observation-grid">` +
    cellHtml(copy.obType, facts.type) +
    (facts.published === null ? "" : cellHtml(copy.publishedStatus, facts.published)) +
    cellHtml(copy.scheme, formatEnum(observation.scheme)) +
    cellHtml(copy.sourceValue, observation.sourceValue || observation.sourceRecordId || "—") +
    cellHtml(copy.retrieved, relativeTime(retrieved, lang, ctx.now)) +
    `</div>` +
    metadataHtml(observation.metadata) +
    sourceLink +
    `</article>`
  );
}

/** The content of `#observations`: one provenance card per observation. */
export function observationsHtml(observations: readonly Observation[], ctx: DetailContext): string {
  return observations.map((observation) => observationHtml(observation, ctx)).join("");
}

/**
 * The panel of `state`. A failed load shows the body with no party field,
 * where the legacy left the previous party's header in place.
 */
export function detailPanelView(state: DetailState, ctx: DetailContext): DetailPanelView {
  switch (state.kind) {
    case "closed":
      return BLANK;
    case "loading":
      return { ...BLANK, open: true, loadingHidden: false };
    case "error":
      return {
        ...BLANK,
        open: true,
        bodyHidden: false,
        path: `GET ${state.path}`,
        jsonHref: state.path,
      };
    case "loaded": {
      const { detail } = state;
      const { lang } = ctx;
      return {
        open: true,
        loadingHidden: true,
        bodyHidden: false,
        emid: formatIdentifier(detail.countryCode, detail.partyId),
        name: detail.preferredName || detail.legalName || detail.eMobilityId,
        statusHtml: statusBadgeHtml(detail.status, lang),
        countryHtml: countryLinkHtml(detail.countryCode, lang),
        // Text, not a link: the issuing country is the header's country,
        // which `countryHtml` already links.
        issuingCountryHtml: escapeHtml(
          countryName(detail.issuingCountry || detail.countryCode, lang),
        ),
        confirmationHtml: issuingConfirmationHtml(detail, ctx),
        conflictHidden: !detail.hasConflict,
        legalName: detail.legalName || "—",
        authority: authorityLevelLabel(detail.highestAuthorityLevel, lang),
        roles: rolesText(detail, lang),
        lastSeen: relativeTime(detail.lastSeenAt, lang, ctx.now),
        website: safeExternalUrl(detail.website, ctx.origin),
        path: `GET ${state.path}`,
        jsonHref: state.path,
        observationsHtml: observationsHtml(state.observations, ctx),
      };
    }
  }
}

/** Source names by id, as loadContext of explorer.js; empty when the call fails. */
export async function loadSourceNames(
  api: Pick<DirectoryApi, "sources">,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  try {
    const data = freshData(await api.sources(signal ? { signal } : {}));
    return new Map(data.items.map((source) => [source.id, source.name]));
  } catch {
    return new Map();
  }
}
