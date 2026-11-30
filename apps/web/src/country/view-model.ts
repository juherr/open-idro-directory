import type { CountrySummary } from "@open-idro-directory/api-client";

import type { Lang } from "../i18n/lang.ts";
import { SHARED_COPY } from "../i18n/shared.ts";
import type { HeadModel } from "../seo.ts";
import { COUNTRY_COPY, type CountryCopy, type EmptyState, type Plural } from "./copy.ts";
import { countryHead, type LanguageLink } from "./head.ts";

// The country page as data, ported from the legacy renderCountryPage of
// apps/api/src/http/pages/country-page.ts. Every string is plain text,
// upstream text included: the markup escapes it.

/** A link to follow; built only for http(s) URLs and the site's own paths. */
export interface Link {
  text: string;
  href: string;
}

/** Plain text, or a link. */
export type Value = string | Link;

/** One `<dt>`/`<dd>` pair. */
export interface Fact {
  label: string;
  value: Value;
}

export interface Card {
  title: Value;
  facts: Fact[];
  notes: string | null;
}

/** A section of cards, with the text shown when there are none. */
export interface CardSection {
  id: "authorities" | "sources";
  title: string;
  cards: Card[];
  empty: string;
}

/** What the country page renders. */
export interface CountryPageView {
  lang: Lang;
  countryCode: string;
  name: string;
  head: HeadModel;
  /** The country has published identifiers: it has a search, and no empty state. */
  published: boolean;
  eyebrow: string;
  /** The line above the title: the eyebrow and the country code. */
  codeLine: string;
  /** The visible link to the page in the other language. */
  otherLanguage: LanguageLink;
  /** The subtitle: how many identifiers how many sources publish. */
  coverageLine: string;
  /** The page description, from the name, the coverage and the authorities. */
  description: string;
  /** Why a country without published identifiers has none; `null` when published. */
  emptyState: { title: string; text: string } | null;
  authorities: CardSection;
  coverage: { id: "coverage"; title: string; facts: Fact[] };
  sources: CardSection;
  links: { id: "data"; title: string; explorer: Link | null; json: Link; generated: string };
}

/** The copy and the `Intl` formatters of one page language. */
interface Locale {
  t: CountryCopy;
  labels: (typeof SHARED_COPY)[Lang];
  numbers: Intl.NumberFormat;
  plurals: Intl.PluralRules;
  lists: Intl.ListFormat;
  regions: Intl.DisplayNames;
}

function createLocale(lang: Lang): Locale {
  return {
    t: COUNTRY_COPY[lang],
    labels: SHARED_COPY[lang],
    numbers: new Intl.NumberFormat(lang),
    plurals: new Intl.PluralRules(lang),
    lists: new Intl.ListFormat(lang, { type: "conjunction" }),
    regions: new Intl.DisplayNames([lang], { type: "region" }),
  };
}

const LOCALES: Record<Lang, Locale> = { en: createLocale("en"), fr: createLocale("fr") };

/** The country's name in `lang`, or its code when Intl has none, as the legacy `countryName`. */
export function countryName(countryCode: string, lang: Lang): string {
  try {
    return LOCALES[lang].regions.of(countryCode) ?? countryCode;
  } catch {
    return countryCode;
  }
}

/**
 * The country page of `summary` in `lang`; `origin` is the request origin,
 * which the canonical, alternate and breadcrumb URLs start with.
 */
export function countryPageView(
  summary: CountrySummary,
  lang: Lang,
  origin: string,
): CountryPageView {
  const locale = LOCALES[lang];
  const { t } = locale;
  const countryCode = summary.countryCode;
  const name = countryName(countryCode, lang);
  const published = summary.coverage.status === "PUBLISHED";
  const coverage = coverageLine(summary, locale);
  const authorities = authorityNames(summary);
  const description = [
    t.meta.description(name),
    coverage,
    authorities.length > 0 ? t.meta.authorities(locale.lists.format(authorities)) : "",
  ]
    .filter(Boolean)
    .join(" ");
  const { head, otherLanguage } = countryHead({ origin, countryCode, name, lang, description });
  return {
    lang,
    countryCode,
    name,
    head,
    published,
    eyebrow: t.eyebrow,
    codeLine: `${t.eyebrow} · ${countryCode}`,
    otherLanguage,
    coverageLine: coverage,
    description,
    emptyState: published ? null : emptyState(summary, name, locale),
    authorities: {
      id: "authorities",
      title: t.authorities.title,
      cards: authorityCards(summary, locale),
      empty: t.authorities.empty,
    },
    coverage: {
      id: "coverage",
      title: t.coverageSection.title,
      facts: coverageFacts(summary, locale),
    },
    sources: {
      id: "sources",
      title: t.sources.title,
      cards: sourceCards(summary, locale),
      empty: t.sources.empty,
    },
    links: {
      id: "data",
      title: t.links.title,
      explorer: published
        ? { text: t.links.explorer(name), href: `/explore/?country=${countryCode}` }
        : null,
      json: { text: t.links.json, href: `/api/v1/countries/${countryCode}` },
      generated: t.links.generated(timestamp(summary.datasetTimestamp)),
    },
  };
}

function coverageLine(summary: CountrySummary, locale: Locale): string {
  const { t } = locale;
  if (summary.coverage.status !== "PUBLISHED") return t.coverage.unpublished;
  const sourceCount = summary.sources.filter(
    (source) => source.countryObservations.total > 0,
  ).length;
  const parties = summary.statistics.parties;
  const published = plural(locale, parties, t.coverage.published);
  return `${count(locale, parties, t.coverage.identifier)} ${published} ${count(locale, sourceCount, t.coverage.source)}.`;
}

function authorityNames(summary: CountrySummary): string[] {
  return summary.authorities
    .map((authority) => authority.name)
    .filter((authorityName): authorityName is string => Boolean(authorityName));
}

function emptyState(summary: CountrySummary, name: string, locale: Locale) {
  const { t } = locale;
  const authorities = authorityNames(summary);
  const listed = summary.sources.filter((source) => source.publication.machineReadableUrl);
  // Only a list the directory has retrieved can be said to hold no identifiers.
  const retrieved = listed.filter((source) => source.health.lastSuccessfulAt).length;
  const state: EmptyState = {
    holder: authorities.length > 0 ? locale.lists.format(authorities) : t.empty.defaultHolder,
    // Verbs and pronouns agree with the number of authorities named.
    several: authorities.length > 1,
    name,
    kind:
      listed.length === 0
        ? "unlisted"
        : retrieved === 0
          ? "unretrieved"
          : retrieved < listed.length
            ? "partial"
            : "retrieved",
    lists: listed.length,
  };
  return {
    title: t.empty.title,
    text: `${t.empty.explanation(state)} ${t.empty.ask(state.several)}`,
  };
}

function authorityCards(summary: CountrySummary, locale: Locale): Card[] {
  const { t, labels } = locale;
  return summary.authorities.map((authority) => ({
    title: link(authority.homepageUrl, authority.name ?? authority.id ?? t.authorities.unnamed),
    facts: [
      {
        label: t.authorities.level,
        value: label(labels.authorityLevel, authority.level) ?? t.values.unknown,
      },
      { label: t.authorities.jurisdictions, value: authority.jurisdictions.join(", ") },
      {
        label: t.authorities.sources,
        value:
          authority.sourceIds.length > 0 ? authority.sourceIds.join(", ") : t.values.noneFeminine,
      },
    ],
    notes: authority.notes || null,
  }));
}

function coverageFacts(summary: CountrySummary, locale: Locale): Fact[] {
  const { t, labels } = locale;
  const c = t.coverageSection;
  const { coverage, statistics } = summary;
  const none = t.values.none;
  return [
    { label: c.status, value: coverage.status === "PUBLISHED" ? c.published : c.unpublished },
    {
      label: c.declaredRoles,
      value: coverage.declaredRoles
        ? coverage.declaredRoles.length > 0
          ? coverage.declaredRoles.join(", ")
          : none
        : t.values.unknown,
    },
    { label: c.publishedRoles, value: countsOrNone(locale, coverage.publishedRoles, none) },
    { label: c.identifiers, value: format(locale, statistics.parties) },
    { label: c.identifierRoles, value: format(locale, statistics.partyRoles) },
    { label: c.observations, value: format(locale, statistics.observations) },
    { label: c.conflicts, value: format(locale, statistics.conflicts) },
    {
      label: c.byStatus,
      value: countsOrNone(locale, statistics.countsByStatus, none, labels.status),
    },
  ];
}

function sourceCards(summary: CountrySummary, locale: Locale): Card[] {
  const { t, labels } = locale;
  const s = t.sources;
  return summary.sources.map((source) => {
    const { registry, publication, health, countryObservations } = source;
    return {
      title: source.name,
      facts: [
        { label: s.sourceId, value: source.id },
        { label: s.authority, value: source.authority.name ?? t.values.unknownFeminine },
        {
          label: s.register,
          value: registry.url ? link(registry.url, registry.url) : t.values.unknown,
        },
        {
          label: s.observationType,
          value: label(labels.observationType, registry.observationType) ?? t.values.unknown,
        },
        {
          label: s.machineReadable,
          value: publication.machineReadableUrl
            ? link(publication.machineReadableUrl, publication.machineReadableUrl)
            : t.values.notPublished,
        },
        {
          label: s.freshness,
          value: label(t.freshness, health.freshness) ?? t.values.unknownFeminine,
        },
        {
          label: s.lastSuccess,
          value: health.lastSuccessfulAt ? timestamp(health.lastSuccessfulAt) : t.values.never,
        },
        {
          label: s.observationsIn(summary.countryCode),
          value:
            countryObservations.total > 0
              ? `${format(locale, countryObservations.total)} (${counts(locale, countryObservations.byAuthorityLevel, labels.authorityLevel)})`
              : t.values.noneFeminine,
        },
      ],
      notes: null,
    };
  });
}

/** Links only http(s) URLs; anything else is upstream data shown as text. */
function link(url: string | null, text: string): Value {
  return url && /^https?:\/\//i.test(url) ? { text, href: url } : text;
}

/** The label of an upstream enum value, the raw value when unlabelled, `null` when absent. */
function label(labels: Readonly<Record<string, string>>, value: string | null | undefined) {
  if (!value) return null;
  return Object.hasOwn(labels, value) ? (labels[value] ?? value) : value;
}

function counts(
  locale: Locale,
  values: Record<string, number>,
  labels: Readonly<Record<string, string>> = {},
): string {
  return Object.entries(values)
    .map(([key, value]) => `${label(labels, key)}${locale.t.values.colon}${format(locale, value)}`)
    .join(", ");
}

function countsOrNone(
  locale: Locale,
  values: Record<string, number>,
  none: string,
  labels: Readonly<Record<string, string>> = {},
): string {
  return Object.keys(values).length > 0 ? counts(locale, values, labels) : none;
}

/** `one` or `other` for `value`; French counts 0 and 1 as singular. */
function plural(locale: Locale, value: number, forms: Plural): string {
  return locale.plurals.select(value) === "one" ? forms.one : forms.other;
}

function count(locale: Locale, value: number, noun: Plural): string {
  return `${format(locale, value)} ${plural(locale, value, noun)}`;
}

function format(locale: Locale, value: number): string {
  return locale.numbers.format(value);
}

/** `YYYY-MM-DD HH:MM UTC`, or the value itself when it is not a date. */
function timestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
