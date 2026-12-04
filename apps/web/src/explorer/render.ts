// The markup of the explorer's results, as explorer.js and shared.js write
// it: rows, badges, the resolve banner, the foreign-identifier notice, the
// API request line and the state of the result boxes. Pure functions from
// a SearchView and a dictionary; every upstream string goes through
// escapeHtml, and the only links are site-relative paths built here.
import type { Party } from "@open-idro-directory/api-client";

import { escapeHtml } from "../html.ts";
import type { Lang } from "../i18n/lang.ts";
import { countryName } from "../i18n/shared.ts";
import type { ExplorerCommonCopy, ExplorerGlobalCopy } from "./copy.ts";
import { EXPLORER_CONSTANTS, explorerCountryCount } from "./copy.ts";
import { countryPagePath, existingCountryPagePath, formatIdentifier, statusLabel } from "./core.ts";
import type { ResolvedParty, ResultsView } from "./search.ts";

/** The roles of each row, keyed by `Party.key`; a row without an entry is still loading. */
export type RoleCache = ReadonlyMap<string, readonly string[]>;

// shared.js statusBadge: [text colour, background].
const STATUS_COLOURS: Readonly<Record<string, readonly [string, string]>> = {
  ACTIVE: ["#1f7a45", "#e7f6ee"],
  INACTIVE: ["#6b7886", "#eef1f4"],
  RESERVED: ["#0e76c0", "#e6f1fb"],
  REVOKED: ["#b42318", "#fdecea"],
  UNKNOWN: ["#9a6a16", "#fbf1e0"],
};
const DEFAULT_STATUS_COLOURS = ["#6b7886", "#eef1f4"] as const;

/** The status badge of shared.js. */
export function statusBadgeHtml(status: string, lang: Lang): string {
  const [color, background] = Object.hasOwn(STATUS_COLOURS, status)
    ? (STATUS_COLOURS[status] ?? DEFAULT_STATUS_COLOURS)
    : DEFAULT_STATUS_COLOURS;
  return `<span class="status-badge" style="color:${color};background:${background};">${escapeHtml(statusLabel(status, lang))}</span>`;
}

/** The role badge of shared.js. */
export function roleBadgeHtml(role: string): string {
  const cls = role === "CPO" ? "cpo" : role === "EMSP" ? "emsp" : "other";
  return `<span class="role-badge ${cls}">${escapeHtml(role || "—")}</span>`;
}

/** `name` (already escaped) linked to `path`, or plain when there is no path. */
function linkOrName(path: string | null, name: string): string {
  return path ? `<a class="text-link" href="${escapeHtml(path)}">${name}</a>` : name;
}

function rolesHtml(item: Party, roles: readonly string[] | undefined): string {
  if (roles === undefined) {
    return '<span class="skeleton-pill"></span>'.repeat(item.roleCount || 1);
  }
  return roles.length
    ? roles.map(roleBadgeHtml).join("")
    : '<span style="font-size:13px;color:#b8c4cf;">—</span>';
}

function rowHtml(item: Party, roles: readonly string[] | undefined, lang: Lang): string {
  const name = item.preferredName || item.legalName || item.eMobilityId;
  const subtitle = item.legalName && item.legalName !== item.preferredName ? item.legalName : "";
  return (
    `<button class="table-row" type="button" data-country="${escapeHtml(item.countryCode)}" data-party="${escapeHtml(item.partyId)}">` +
    `<span class="row-id">${escapeHtml(formatIdentifier(item.countryCode, item.partyId))}</span>` +
    `<span class="row-name"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(subtitle)}</span></span>` +
    `<span class="row-country">${escapeHtml(countryName(item.countryCode, lang))}</span>` +
    `<span>${statusBadgeHtml(item.status, lang)}</span>` +
    `<span class="role-list">${rolesHtml(item, roles)}</span>` +
    `<span class="row-arrow">›</span>` +
    `</button>`
  );
}

/** The content of `#results`: one row per party, its roles from `roles`. */
export function resultRowsHtml(items: readonly Party[], roles: RoleCache, lang: Lang): string {
  return items.map((item) => rowHtml(item, roles.get(item.key), lang)).join("");
}

/** What the result section shows for one `ResultsView`. */
export interface ResultsSectionView {
  /** The content of `#results`. */
  rowsHtml: string;
  loadingHidden: boolean;
  emptyHidden: boolean;
  /** The box of a failed search, with its retry button. */
  errorHidden: boolean;
  loadMoreHidden: boolean;
  /** A « load more » is in flight: the button stays shown but cannot be pressed. */
  loadMoreDisabled: boolean;
  /**
   * The text of `#result-label`, `""` while nothing is counted. The page
   * makes that element the polite live region announcing the count.
   */
  countLabel: string;
}

const HIDDEN_SECTION: ResultsSectionView = {
  rowsHtml: "",
  loadingHidden: true,
  emptyHidden: true,
  errorHidden: true,
  loadMoreHidden: true,
  loadMoreDisabled: false,
  countLabel: "",
};

/**
 * The result section of `results`, as renderRows of explorer.js. A failed
 * page shows the error box instead of the empty one, and the live count
 * announces the failure: a failed first page shows no rows, a failed « load
 * more » keeps the rows shown and puts the error box in place of the button.
 */
export function resultsView(
  results: ResultsView,
  roles: RoleCache,
  copy: Pick<ExplorerCommonCopy, "results" | "errorLabel">,
  lang: Lang,
): ResultsSectionView {
  const shown = (items: readonly Party[], patch: Partial<ResultsSectionView> = {}) => ({
    ...HIDDEN_SECTION,
    rowsHtml: resultRowsHtml(items, roles, lang),
    emptyHidden: items.length > 0,
    countLabel: `${items.length} ${copy.results}`,
    ...patch,
  });
  switch (results.kind) {
    case "idle":
    case "foreign-notice":
      return HIDDEN_SECTION;
    case "loading":
      return { ...HIDDEN_SECTION, loadingHidden: false };
    case "empty":
      return shown([]);
    case "error":
      return shown(results.items, {
        emptyHidden: true,
        errorHidden: false,
        countLabel: results.items.length
          ? `${results.items.length} ${copy.results} ${EXPLORER_CONSTANTS.separator} ${copy.errorLabel}`
          : copy.errorLabel,
      });
    case "results":
      return shown(results.items, {
        loadMoreHidden: !results.nextCursor,
        loadMoreDisabled: results.appending,
      });
  }
}

/** The content of the `#loading` box of explore/index.html. */
export function loadingStateHtml(copy: Pick<ExplorerCommonCopy, "loading">): string {
  return `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(copy.loading)}</span>`;
}

/** The content of the `#empty` box of explore/index.html. */
export function emptyStateHtml(copy: Pick<ExplorerCommonCopy, "emptyTitle" | "emptyBody">): string {
  return `<strong>${escapeHtml(copy.emptyTitle)}</strong><span>${escapeHtml(copy.emptyBody)}</span>`;
}

/**
 * The text of `#resolve-failed`, `""` (the notice is then hidden) unless the
 * identifier lookup failed while the search did not: a failed search has the
 * error box already.
 */
export function resolveFailedNotice(
  resolveFailed: boolean,
  results: ResultsView,
  copy: Pick<ExplorerCommonCopy, "resolveFailed">,
): string {
  return resolveFailed && results.kind !== "error" ? copy.resolveFailed : "";
}

/**
 * The content of `#resolve-banner`, `""` when nothing resolved (the banner
 * is then hidden). The button keeps the `open-resolved` id the page binds.
 */
export function resolveBannerHtml(
  resolved: ResolvedParty | null,
  copy: Pick<ExplorerCommonCopy, "resolved" | "roles" | "viewProvenance">,
  lang: Lang,
): string {
  if (!resolved) return "";
  const { input, party } = resolved;
  const { separator, arrow } = EXPLORER_CONSTANTS;
  const roles = party.roles.length
    ? party.roles.map((role) => role.role).join(", ")
    : `${party.roleCount || 0} ${copy.roles.toLowerCase()}`;
  const name = party.preferredName || party.legalName || party.eMobilityId;
  return (
    `<div>` +
    `<div class="resolve-eyebrow"><span>${escapeHtml(copy.resolved)}</span> ${separator} <span>${escapeHtml(input)}</span></div>` +
    `<div class="resolve-main">` +
    `<span class="resolve-name">${escapeHtml(name)}</span>` +
    `<span class="mono-id">${escapeHtml(formatIdentifier(party.countryCode, party.partyId))}</span>` +
    `<span>${statusBadgeHtml(party.status, lang)}</span>` +
    `</div>` +
    `<div class="resolve-sub">${escapeHtml(`${countryName(party.countryCode, lang)} ${separator} ${roles}`)}</div>` +
    `</div>` +
    `<button class="secondary-button" type="button" id="open-resolved"><span>${escapeHtml(copy.viewProvenance)}</span> ${arrow}</button>`
  );
}

/**
 * The content of `#foreign-notice`, `""` for any view but a foreign
 * identifier. The country is linked only once `counts` (the stats'
 * identifier counts) show it has a page.
 */
export function foreignNoticeHtml(
  results: ResultsView,
  counts: Readonly<Record<string, number>> | null | undefined,
  copy: Pick<ExplorerCommonCopy, "belongsTo">,
  lang: Lang,
): string {
  if (results.kind !== "foreign-notice") return "";
  const { countryCode, emobilityId } = results;
  const [before = "", after = ""] = copy.belongsTo.split("{country}");
  const name = escapeHtml(countryName(countryCode, lang));
  const path = existingCountryPagePath(countryCode, counts, lang);
  // A function replacer: `$'` or `$&` in the identifier stays literal.
  return (
    escapeHtml(before.replace("{id}", () => emobilityId)) +
    linkOrName(path, name) +
    escapeHtml(after)
  );
}

/** What the API request line shows. */
export interface ApiLineView {
  /** Hidden until asked for, and when nothing is fetched (a foreign identifier). */
  hidden: boolean;
  /** The text of `#request-path`. */
  request: string;
  /** The `href` of `#open-json`: the path when site-relative, else `""`. */
  href: string;
  /** The label of `#toggle-api`. */
  toggleLabel: string;
  /** The label of `#copy-request`. */
  copyLabel: string;
}

/** The API request line of `apiPath`, as renderApiLine of explorer.js. */
export function apiLineView(
  apiPath: string,
  showApi: boolean,
  copied: boolean,
  copy: Pick<ExplorerCommonCopy, "showApiLabel" | "hideApiLabel" | "copy" | "copied">,
): ApiLineView {
  return {
    hidden: !showApi || !apiPath,
    request: `GET ${apiPath}`,
    href: apiPath.startsWith("/") && !apiPath.startsWith("//") ? apiPath : "",
    toggleLabel: showApi ? copy.hideApiLabel : copy.showApiLabel,
    copyLabel: copied ? copy.copied : copy.copy,
  };
}

/**
 * The context label of the global explorer: the directory, its number of
 * countries, then the selected country linked to its page.
 */
export function contextLabelHtml(
  country: string,
  countryCount: number,
  copy: Pick<ExplorerGlobalCopy, "context">,
  lang: Lang,
): string {
  const { separator } = EXPLORER_CONSTANTS;
  const label = escapeHtml(
    `${copy.context} ${separator} ${explorerCountryCount(countryCount, lang)}`,
  );
  if (!country) return label;
  return `${label} ${separator} ${countryLinkHtml(country, lang)}`;
}

/** The country's name in `lang`, linked to its page when the code is valid. */
export function countryLinkHtml(code: string, lang: Lang): string {
  return linkOrName(countryPagePath(code, lang), escapeHtml(countryName(code, lang)));
}
