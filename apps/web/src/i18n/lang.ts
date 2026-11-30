/** Languages of the website; `en` is the default one. */
export type Lang = "en" | "fr";

/** The localStorage key holding the language chosen on the landing and explorer pages. */
export const LANG_STORAGE_KEY = "oid-lang";

export function isLang(value: unknown): value is Lang {
  return value === "en" || value === "fr";
}

/**
 * The language of a page addressed by its URL, as country pages are:
 * `?lang=fr` is French, anything else (absent, `FR`, `de`) is English.
 */
export function pageLanguage(url: URL): Lang {
  return url.searchParams.get("lang") === "fr" ? "fr" : "en";
}

/**
 * The language of the landing and explorer pages: the stored choice, else
 * French when one of the browser languages starts with `fr`, else English.
 * Pass `navigator.languages` and `navigator.language`: as the legacy
 * `getLanguage()` of shared.js does, the second one is read only when the
 * first is empty or missing.
 *
 * A stored value other than `en` or `fr` counts as unset; the legacy script
 * returned it as is, and its pages then failed to find a dictionary.
 */
export function preferredLanguage(
  stored: string | null | undefined,
  languages: readonly (string | undefined)[] | undefined,
  language?: string,
): Lang {
  if (isLang(stored)) return stored;
  const candidates = languages?.length ? languages : [language];
  return candidates.some((tag) => tag?.toLowerCase().startsWith("fr")) ? "fr" : "en";
}

/** The country page of `code`, with `?lang=fr` when the linking page is French. */
export function countryPageHref(code: string, lang: Lang): string {
  const query = lang === "fr" ? "?lang=fr" : "";
  return `/countries/${encodeURIComponent(code.toLowerCase())}/${query}`;
}
