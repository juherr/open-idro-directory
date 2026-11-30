import type { Lang } from "../i18n/lang.ts";
import { SHARED_COPY } from "../i18n/shared.ts";
import { buildHead, type HeadModel } from "../seo.ts";
import { siteTitle } from "../site.ts";
import { COUNTRY_COPY } from "./copy.ts";

// The <head> of a country page, ported from the legacy renderCountryPage of
// apps/api/src/http/pages/country-page.ts.

export interface CountryHeadInput {
  /**
   * The origin every URL starts with: the published site origin, where the
   * legacy page uses the request origin.
   */
  origin: string;
  countryCode: string;
  name: string;
  lang: Lang;
  description: string;
}

/** The visible link to the page in the other language. */
export interface LanguageLink {
  text: string;
  href: string;
  lang: Lang;
}

export interface CountryHead {
  head: HeadModel;
  otherLanguage: LanguageLink;
}

const OTHER_LANGUAGE: Record<Lang, Lang> = { en: "fr", fr: "en" };

/**
 * The canonical URL of a country page in one language, built from the path
 * country alone: no search parameter, an English page without `?lang`.
 */
export function countryPageUrl(origin: string, countryCode: string, lang: Lang): string {
  const path = `${origin}/countries/${countryCode.toLowerCase()}/`;
  return lang === "en" ? path : `${path}?lang=${lang}`;
}

/**
 * The description, canonical URL, `hreflang` alternates, Open Graph tags and
 * JSON-LD breadcrumbs of a country page, and its link to the other language.
 */
export function countryHead(input: CountryHeadInput): CountryHead {
  const { origin, countryCode, name, lang, description } = input;
  const canonical = countryPageUrl(origin, countryCode, lang);
  const english = countryPageUrl(origin, countryCode, "en");
  const other = OTHER_LANGUAGE[lang];
  const nav = SHARED_COPY[lang].nav;
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { name: nav.home, item: `${origin}/` },
      { name: nav.countries, item: `${origin}/#pays` },
      { name, item: canonical },
    ].map((crumb, index) => ({ "@type": "ListItem", position: index + 1, ...crumb })),
  };
  return {
    head: buildHead({
      title: `${name} (${countryCode}) - ${siteTitle}`,
      description,
      canonical,
      alternates: { en: english, fr: countryPageUrl(origin, countryCode, "fr"), xDefault: english },
      openGraph: { url: canonical, locale: lang },
      jsonLd: breadcrumbs,
    }),
    otherLanguage: {
      text: COUNTRY_COPY[lang].meta.otherLanguage,
      href: countryPageUrl(origin, countryCode, other),
      lang: other,
    },
  };
}
