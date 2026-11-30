import { formatNumber, relativeTime } from "../i18n/format.ts";
import { countryPageHref, type Lang } from "../i18n/lang.ts";
import { countryName } from "../i18n/shared.ts";
import { LANDING_COPY } from "./copy.ts";
import {
  COMING_SOON_COUNTRIES,
  KNOWN_UNPUBLISHED_COUNTRIES,
  type LandingData,
  type LandingStats,
} from "./data.ts";

// The landing's view models, as `renderStats`, `renderCountries` and
// `renderChips` of the legacy landing.js compute them.

/** The text of each stats card value and the widths of the role split bars. */
export interface StatsView {
  identifiers: string;
  parties: string;
  countries: string;
  sources: string;
  cpo: string;
  emsp: string;
  cpoWidth: string;
  emspWidth: string;
}

/** The per-country counts the grid reads, with the legacy fallback key. */
type CountryCounts = Partial<Pick<LandingStats, "countsByIdentifierCountry" | "countsByCountry">>;

function countryCounts(stats: CountryCounts): Record<string, number> {
  return stats.countsByIdentifierCountry || stats.countsByCountry || {};
}

export function statsView({ stats, root }: LandingData, lang: Lang): StatsView {
  const cpo = stats.countsByRole?.CPO || 0;
  const emsp = stats.countsByRole?.EMSP || 0;
  const roleTotal = cpo + emsp || 1;
  const width = (count: number) => `${((100 * count) / roleTotal).toFixed(1)}%`;
  return {
    identifiers: formatNumber(stats.totalPartyRoles ?? stats.totalObservations, lang),
    parties: formatNumber(stats.totalParties, lang),
    countries: formatNumber(Object.keys(countryCounts(stats)).length, lang),
    sources: formatNumber(root.dataset?.sourceCount || 0, lang),
    cpo: formatNumber(cpo, lang),
    emsp: formatNumber(emsp, lang),
    cpoWidth: width(cpo),
    emspWidth: width(emsp),
  };
}

/** How long ago the dataset was built, relative to `now`. */
export function updatedAt({ stats, root }: LandingData, lang: Lang, now: number): string {
  return relativeTime(stats.datasetTimestamp || root.dataset?.generatedAt, lang, now);
}

export type CountryStatus = "supported" | "known-unpublished" | "coming-soon";

export interface CountryCard {
  code: string;
  count: number;
  /** The country page; `null` for a country the directory has no page for. */
  href: string | null;
  status: CountryStatus;
}

/**
 * The grid cards: counted countries by decreasing count, then the countries
 * with an unpublished IDRO, then the coming soon ones without a count.
 */
export function countryCards(stats: CountryCounts, lang: Lang): CountryCard[] {
  const counts = countryCounts(stats);
  const counted = Object.entries(counts)
    .sort(([, left], [, right]) => right - left)
    .map(([code, count]): CountryCard => ({
      code,
      count,
      href: countryPageHref(code, lang),
      status: COMING_SOON_COUNTRIES.includes(code) ? "coming-soon" : "supported",
    }));
  const unpublished = KNOWN_UNPUBLISHED_COUNTRIES.map((code): CountryCard => ({
    code,
    count: 0,
    href: countryPageHref(code, lang),
    status: "known-unpublished",
  }));
  const comingSoon = COMING_SOON_COUNTRIES.filter((code) => !counts[code]).map(
    (code): CountryCard => ({ code, count: 0, href: null, status: "coming-soon" }),
  );
  return [...counted, ...unpublished, ...comingSoon];
}

export function countryCaption(card: CountryCard, lang: Lang): string {
  const copy = LANDING_COPY[lang];
  if (card.status === "known-unpublished") return copy.idroKnownUnavailable;
  if (card.status === "coming-soon" && card.count > 0) return copy.pendingOfficialIdroSource;
  if (card.status === "coming-soon") return copy.comingSoon;
  return copy.identifiersShort;
}

/** The regional indicator flag of a two-letter code. */
export function countryFlag(code: string): string {
  return code
    .toUpperCase()
    .replace(/./g, (char) => String.fromCodePoint(127397 + char.charCodeAt(0)));
}

export interface Chip {
  label: string;
  href: string;
}

/** The popular searches under the hero search. */
export function popularChips(lang: Lang): Chip[] {
  const country = (code: string): Chip => ({
    label: countryName(code, lang),
    href: countryPageHref(code, lang),
  });
  return [
    country("DE"),
    { label: "AFIREV", href: "/explore/?q=AFIREV" },
    { label: "FR026", href: "/explore/?q=FR026" },
    { label: "CPO", href: "/explore/?role=CPO" },
    country("BE"),
  ];
}

/** Where the hero search leads: the explorer, with the trimmed query if any. */
export function searchTarget(query: string): string {
  const trimmed = query.trim();
  return trimmed ? `/explore/?q=${encodeURIComponent(trimmed)}` : "/explore/";
}
