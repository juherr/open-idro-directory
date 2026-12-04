import type { Lang } from "../i18n/lang.ts";
import { SHARED_COPY, type SharedDictionary } from "../i18n/shared.ts";

/** Which page the header and footer belong to; their links differ. */
export type NavVariant = "landing" | "explorer";

export type NavKey = keyof SharedDictionary["nav"];

/** A header or footer entry: a link, or the current page shown as plain text. */
export type NavItem = { href: string; key: NavKey } | { key: NavKey; current: true };

export interface NavModel {
  /** The explorer's top bar uses the wide container. */
  wide: boolean;
  header: NavItem[];
  footer: NavItem[];
  /**
   * Whether the footer is inset to the explorer's wide content column, where
   * the legacy page had it inside its `<main>`; it now follows `<main>` so it
   * stays a `contentinfo` landmark.
   */
  insetFooter: boolean;
}

const LANDING_LINKS: NavItem[] = [
  { href: "/explore/", key: "explore" },
  { href: "#pays", key: "countries" },
  { href: "#sources", key: "trust" },
];

/** The links of `public/index.html` and `public/explore/index.html`. */
export function navModel(variant: NavVariant): NavModel {
  if (variant === "landing") {
    return { wide: false, header: LANDING_LINKS, footer: LANDING_LINKS, insetFooter: false };
  }
  return {
    wide: true,
    header: [
      { href: "/", key: "home" },
      { key: "explore", current: true },
    ],
    footer: [
      { href: "/", key: "home" },
      { href: "/#pays", key: "countries" },
      { href: "/#sources", key: "trust" },
    ],
    insetFooter: true,
  };
}

/** The `data-i18n` key of a nav string. */
export function navI18nKey(key: NavKey): string {
  return `nav.${key}`;
}

/** The `data-i18n` key of the footer disclaimer. */
export const DISCLAIMER_I18N_KEY = "disclaimer";

/** The flat dictionary the language switch applies to the header and footer. */
export function layoutDictionary(lang: Lang): Record<string, string> {
  const copy = SHARED_COPY[lang];
  const dictionary: Record<string, string> = { [DISCLAIMER_I18N_KEY]: copy.disclaimer };
  for (const key of Object.keys(copy.nav) as NavKey[]) {
    dictionary[navI18nKey(key)] = copy.nav[key];
  }
  return dictionary;
}

/**
 * Labels and links that read the same in every language, as in the legacy
 * pages; they are not translated, so they stay out of the dictionaries.
 */
export const LAYOUT_CONSTANTS = {
  docsHref: "/docs",
  apiLabel: "API",
  footerApiLabel: "API · /api/v1",
  githubHref: "https://github.com/juherr/open-idro-directory",
  githubLabel: "GitHub",
  license: "Apache-2.0",
  authorHref: "https://juherr.dev",
  authorName: "juherr.dev",
  externalArrow: "↗",
  authorLogoAlt: "juherr",
  languageSwitchLabel: "Language",
  languageButtons: [
    { lang: "fr", label: "FR" },
    { lang: "en", label: "EN" },
  ] satisfies { lang: Lang; label: string }[],
} as const;
