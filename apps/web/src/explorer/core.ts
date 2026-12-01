// Pure search state of the explorer, ported from the legacy
// explorer-core.js of apps/api (removed in #144) with the same behaviour. No DOM, no
// network: callers read `location.search`, write `history` and fetch what
// is returned here, through the typed client or the shown API paths.
import type {
  PartyListQuery,
  PartyRoleFilter,
  PartyStatusFilter,
} from "@open-idro-directory/api-client";

import { countryPageHref, isLang, type Lang } from "../i18n/lang.ts";
import { SHARED_COPY } from "../i18n/shared.ts";
import type { ExplorerScope } from "./contract.ts";

const PAGE_SIZE = 25;
const EXPLORER_PATH = "/explore/";
const COUNTRY_CODE = /^[A-Za-z]{2}$/;

/** An identifier typed by a user, normalized to the registry's form. */
export interface IdentifierInput {
  /** Two upper-case letters, e.g. `FR`. */
  countryCode: string;
  /** Three upper-case characters, e.g. `AB1`. */
  partyId: string;
  /** `countryCode` followed by `partyId`, e.g. `FRAB1`. */
  emobilityId: string;
}

/** The URL-backed part of a search. Every field is `""` when unset. */
export interface SearchState {
  q: string;
  country: string;
  role: string;
  status: string;
}

/** Run `searchPath`, and `resolvePath` too when it is not `null`. */
export interface SearchPlan {
  kind: "search";
  searchPath: string;
  resolvePath: string | null;
}

/**
 * The query is an identifier of another country than the scope's fixed
 * country: nothing is fetched. Data only, the caller words the message.
 */
export interface ForeignIdentifierPlan {
  kind: "foreign-identifier";
  countryCode: string;
  emobilityId: string;
}

export type QueryPlan = SearchPlan | ForeignIdentifierPlan;

export interface SearchScopeOptions {
  /**
   * Pins every search to this country (normalized to upper case). It is
   * neither read from nor written to the page URL. Omit it for the explorer.
   */
  fixedCountry?: string | undefined;
  /**
   * Path of the page that hosts the search. Defaults to the fixed country's
   * page (`/countries/{lc}/`), or to `/explore/` without a valid one.
   */
  basePath?: string | undefined;
  /**
   * Upper-case country codes, read in fixed-country mode only. A compact
   * query (no `-`/`*` after the prefix) whose prefix is neither the fixed
   * country nor listed here is a text search, e.g. `TESLA`. A separated
   * query (`XX*ABC`, `XX-ABC`) stays an identifier whatever its prefix.
   */
  knownCountries?: Iterable<string> | undefined;
  /**
   * Language of a country page. `fr` keeps `lang=fr` in the page URL; any
   * other value adds nothing. Ignored in explorer mode.
   */
  lang?: string | undefined;
}

export interface SearchScope {
  /** The upper-case fixed country, or `null` in explorer mode. */
  readonly fixedCountry: string | null;
  readonly basePath: string;
  /** Reads `q`, `country`, `role` and `status` from a `location.search` string. */
  readState(search: string): SearchState;
  /**
   * The `GET /api/v1/parties` query of the state; `cursor` is set when
   * truthy. `null` when the query is a foreign identifier of a
   * fixed-country scope: nothing is to be fetched.
   */
  buildPartyQuery(state: SearchState, cursor?: string | null): PartyListQuery | null;
  /**
   * `/api/v1/parties?...` for the state, as the explorer shows it: params
   * in the order country, role, status, q, emobilityId, limit, cursor.
   * `null` exactly when `buildPartyQuery` is. Never `null` in explorer mode.
   */
  buildApiPath(state: SearchState, cursor?: string | null): string | null;
  /**
   * `basePath` plus the state's query string, without `?` when empty. A
   * French fixed-country scope puts `lang=fr` first.
   */
  buildPageUrl(state: SearchState): string;
  /** The e-mobility id to resolve for an identifier-looking query of the scope, else `null`. */
  resolveIdentifier(q: string): string | null;
  /** `/api/v1/resolve/...` for `resolveIdentifier(q)`, else `null`. */
  resolvePath(q: string): string | null;
  /** What to fetch for the state. */
  planQuery(state: SearchState): QueryPlan;
}

export function normalizeIdentifierInput(value: string): IdentifierInput | null {
  const input = value.trim().toUpperCase();
  const separated = /^([A-Z]{2})[-*]([A-Z0-9]{3})$/.exec(input);
  const compact = separated ?? /^([A-Z]{2})([A-Z0-9*]{3})$/.exec(input);
  if (!compact) return null;
  const [, countryCode = "", partyId = ""] = compact;
  return { countryCode, partyId, emobilityId: `${countryCode}${partyId}` };
}

/**
 * The language the explorer renders in: a country explorer speaks the
 * language of its server-rendered page, never the stored `oid-lang`; the
 * global one speaks `stored`, the stored or browser-preferred language
 * (`preferredLanguage` of src/i18n/lang.ts). Replaces `pageLanguage` of the
 * legacy core, whose `<html lang>` is now the scope's `lang`.
 */
export function explorerLanguage(scope: ExplorerScope, stored: Lang): Lang {
  return scope.kind === "country" ? scope.lang : stored;
}

/**
 * The scope written by `explorerScopeAttributes`, read back from the
 * markup through `getAttribute`. A country scope without a country is the
 * global one; a language other than `en` or `fr` is English, as the legacy
 * core read `<html lang>`.
 */
export function readExplorerScope(getAttribute: (name: string) => string | null): ExplorerScope {
  const countryCode = getAttribute("data-explorer-country");
  if (getAttribute("data-explorer-scope") !== "country" || !countryCode) return { kind: "global" };
  const lang = getAttribute("data-explorer-lang");
  return { kind: "country", countryCode, lang: isLang(lang) ? lang : "en" };
}

/**
 * `/countries/{lc}/` for a two-letter country code, else `null`, with
 * `?lang=fr` when `lang` is `fr`. English, the default, adds nothing.
 */
export function countryPagePath(code: string, lang?: string): string | null {
  if (typeof code !== "string" || !COUNTRY_CODE.test(code)) return null;
  return countryPageHref(code, lang === "fr" ? "fr" : "en");
}

/**
 * `countryPagePath(code, lang)` when `counts` (the stats' identifier counts,
 * keyed by upper-case code) is above zero for the code, else `null`: a
 * country without identifiers has no page.
 */
export function existingCountryPagePath(
  code: string,
  counts: Readonly<Record<string, number>> | null | undefined,
  lang?: string,
): string | null {
  const path = countryPagePath(code, lang);
  if (!path || !counts) return null;
  return Number(counts[code.toUpperCase()]) > 0 ? path : null;
}

export function createSearchScope(options: SearchScopeOptions = {}): SearchScope {
  const forced = options.fixedCountry ? options.fixedCountry.toUpperCase() : null;
  // A country page hosts the search at its own path; an invalid code has no
  // page, so it falls back to the explorer rather than to `null`. The page
  // language is not part of it: `buildPageUrl` adds `lang=fr` itself.
  const basePath = options.basePath ?? (forced ? countryPagePath(forced) : null) ?? EXPLORER_PATH;
  const known = new Set(options.knownCountries ?? []);
  const keepFrench = forced !== null && options.lang === "fr";

  // In fixed-country mode, a compact input (no `-`/`*` after the prefix)
  // whose prefix is neither the fixed country nor a known one is a name
  // such as TESLA, searched as text.
  function identifierOf(q: string): IdentifierInput | null {
    const identifier = q ? normalizeIdentifierInput(q) : null;
    if (!identifier || !forced || identifier.countryCode === forced) return identifier;
    const separated = /^[A-Z]{2}[-*]/.test(q.trim().toUpperCase());
    return separated || known.has(identifier.countryCode) ? identifier : null;
  }

  function foreign(identifier: IdentifierInput): boolean {
    return forced !== null && identifier.countryCode !== forced;
  }

  function readState(search: string): SearchState {
    const params = new URLSearchParams(search);
    return {
      q: params.get("q") || "",
      country: forced ?? (params.get("country") || ""),
      role: params.get("role") || "",
      status: params.get("status") || "",
    };
  }

  function buildPartyQuery(state: SearchState, cursor: string | null = null) {
    const identifier = identifierOf(state.q);
    if (identifier && foreign(identifier)) return null;
    const query: PartyListQuery = {};
    const country = forced ?? state.country;
    if (country) query.country = country;
    // The role and status of the page URL are sent as they are, as the
    // legacy explorer did: the API refuses an unknown value with a 400.
    if (state.role) query.role = state.role as PartyRoleFilter;
    if (state.status) query.status = state.status as PartyStatusFilter;
    if (identifier) query.emobilityId = identifier.emobilityId;
    else if (state.q) query.q = state.q.trim();
    query.limit = PAGE_SIZE;
    if (cursor) query.cursor = cursor;
    return query;
  }

  function buildApiPath(state: SearchState, cursor: string | null = null) {
    const query = buildPartyQuery(state, cursor);
    if (!query) return null;
    // Insertion order of `buildPartyQuery` is the order the explorer shows.
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) params.set(key, String(value));
    return `/api/v1/parties?${params.toString()}`;
  }

  function buildPageUrl(state: SearchState): string {
    const params = new URLSearchParams();
    // A French country page keeps its language: a reload must not serve English.
    if (keepFrench) params.set("lang", "fr");
    if (state.q) params.set("q", state.q);
    if (!forced && state.country) params.set("country", state.country);
    if (state.role) params.set("role", state.role);
    if (state.status) params.set("status", state.status);
    const suffix = params.toString();
    return suffix ? `${basePath}?${suffix}` : basePath;
  }

  function resolveIdentifier(q: string): string | null {
    const identifier = identifierOf(q);
    if (!identifier || foreign(identifier)) return null;
    return identifier.emobilityId;
  }

  function resolvePath(q: string): string | null {
    const emobilityId = resolveIdentifier(q);
    return emobilityId ? `/api/v1/resolve/${encodeURIComponent(emobilityId)}` : null;
  }

  function planQuery(state: SearchState): QueryPlan {
    const identifier = identifierOf(state.q);
    if (identifier && foreign(identifier)) {
      return {
        kind: "foreign-identifier",
        countryCode: identifier.countryCode,
        emobilityId: identifier.emobilityId,
      };
    }
    // Not foreign, so neither is null.
    return {
      kind: "search",
      searchPath: buildApiPath(state) ?? "",
      resolvePath: resolvePath(state.q),
    };
  }

  return {
    fixedCountry: forced,
    basePath,
    readState,
    buildPartyQuery,
    buildApiPath,
    buildPageUrl,
    resolveIdentifier,
    resolvePath,
    planQuery,
  };
}

/** The search scope of an explorer mounted with `scope`. */
export function createExplorerSearchScope(
  scope: ExplorerScope,
  options: { knownCountries?: Iterable<string> | undefined } = {},
): SearchScope {
  if (scope.kind === "global") return createSearchScope();
  return createSearchScope({
    fixedCountry: scope.countryCode,
    lang: scope.lang,
    knownCountries: options.knownCountries,
  });
}

/** An enum value in sentence case, underscores as spaces; `—` when empty. */
export function formatEnum(value: string | null | undefined): string {
  return (value || "—")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (char) => char.toUpperCase());
}

// The label of `value` in a dictionary of SHARED_COPY; an unknown value
// (or an inherited key such as `toString`) falls back to `formatEnum`.
function enumLabel(labels: Readonly<Record<string, string>>, value: string | null | undefined) {
  return value && Object.hasOwn(labels, value) ? (labels[value] ?? "") : formatEnum(value);
}

/**
 * The highest authority level of an identifier in `lang`, worded as the
 * country page does. An unknown value falls back to `formatEnum`.
 */
export function authorityLevelLabel(value: string | null | undefined, lang: Lang): string {
  return enumLabel(SHARED_COPY[lang].authorityLevel, value);
}

/**
 * The type of an observation in `lang`, worded as the country page does.
 * An unknown value falls back to `formatEnum`.
 */
export function observationTypeLabel(value: string | null | undefined, lang: Lang): string {
  return enumLabel(SHARED_COPY[lang].observationType, value);
}

/**
 * The status of an identifier in `lang`, worded as the shared dictionary
 * does. An unknown value falls back to `formatEnum`, where shared.js showed
 * it raw.
 */
export function statusLabel(value: string | null | undefined, lang: Lang): string {
  return enumLabel(SHARED_COPY[lang].status, value);
}

/** `FR-SHR` for a country code and a party id; the country code alone without a party id. */
export function formatIdentifier(countryCode: string, partyId: string | null | undefined): string {
  return countryCode && partyId != null ? `${countryCode}-${partyId}` : countryCode || "";
}
