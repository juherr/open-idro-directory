import type { CountrySummary } from "@open-idro-directory/api-client";

import type { Lang } from "../i18n/lang.ts";
import { buildHead, type HeadModel } from "../seo.ts";
import { siteDescription, siteTitle } from "../site.ts";

/**
 * What the country page renders. Minimal until the page content is ported
 * (#141, second run): the name and code in the title and heading only.
 */
export interface CountryPageView {
  lang: Lang;
  countryCode: string;
  name: string;
  head: HeadModel;
}

const REGIONS: Record<Lang, Intl.DisplayNames> = {
  en: new Intl.DisplayNames(["en"], { type: "region" }),
  fr: new Intl.DisplayNames(["fr"], { type: "region" }),
};

/** The country's name in `lang`, or its code when Intl has none, as the legacy `countryName`. */
export function countryName(countryCode: string, lang: Lang): string {
  try {
    return REGIONS[lang].of(countryCode) ?? countryCode;
  } catch {
    return countryCode;
  }
}

export function countryPageView(summary: CountrySummary, lang: Lang): CountryPageView {
  const countryCode = summary.countryCode;
  const name = countryName(countryCode, lang);
  return {
    lang,
    countryCode,
    name,
    head: buildHead({
      title: `${name} (${countryCode}) - ${siteTitle}`,
      description: siteDescription,
    }),
  };
}
