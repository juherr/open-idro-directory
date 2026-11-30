import { isLang, LANG_STORAGE_KEY, preferredLanguage, type Lang } from "./lang.ts";

// Browser side of the landing and explorer language, as shared.js did it for
// the legacy pages. The DOM is reached through the small interfaces below, so
// the module runs in unit tests on fakes and in the browser on the real one.

/**
 * The event `changeLanguage` dispatches on `document` once the new language is
 * stored and shown. Its `detail` is a `LanguageChangeDetail`. A page script
 * subscribes with `onLanguageChange`, and reads the language at startup with
 * `currentLanguage` rather than waiting for an event: module scripts run in no
 * guaranteed order, so the switch may have started before the page script.
 */
export const LANGUAGE_CHANGE_EVENT = "oid:languagechange";

export interface LanguageChangeDetail {
  lang: Lang;
}

export interface LanguageElement extends EventTarget {
  textContent: string | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  readonly classList: { toggle(token: string, force?: boolean): boolean };
}

export interface LanguageDocument extends EventTarget {
  readonly documentElement: { lang: string };
  querySelectorAll(selectors: string): Iterable<LanguageElement>;
}

export interface LanguageEnvironment {
  document: LanguageDocument;
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  navigator: { readonly languages?: readonly string[]; readonly language?: string };
}

/** The browser's own document, localStorage and navigator. */
export function browserEnvironment(): LanguageEnvironment {
  return { document, storage: localStorage, navigator };
}

/** The language of the page: the stored choice, else the browser languages. */
export function currentLanguage(env: LanguageEnvironment): Lang {
  return preferredLanguage(
    env.storage.getItem(LANG_STORAGE_KEY),
    env.navigator.languages,
    env.navigator.language,
  );
}

/**
 * Sets the text of each `[data-i18n]` element and the placeholder of each
 * `[data-i18n-placeholder]` element from `dictionary`. An element whose key
 * the dictionary lacks is left as is, so the shared and the page dictionaries
 * can each be applied in turn.
 */
export function applyDictionary(
  document: LanguageDocument,
  dictionary: Readonly<Record<string, string>>,
): void {
  const lookup = (key: string | null) =>
    key !== null && Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
  for (const element of document.querySelectorAll("[data-i18n]")) {
    const text = lookup(element.getAttribute("data-i18n"));
    if (text !== undefined) element.textContent = text;
  }
  for (const element of document.querySelectorAll("[data-i18n-placeholder]")) {
    const text = lookup(element.getAttribute("data-i18n-placeholder"));
    if (text !== undefined) element.setAttribute("placeholder", text);
  }
}

/** Sets `<html lang>` and marks the `[data-lang]` button of `lang` active. */
export function showLanguage(document: LanguageDocument, lang: Lang): void {
  document.documentElement.lang = lang;
  for (const button of document.querySelectorAll("[data-lang]")) {
    button.classList.toggle("active", button.getAttribute("data-lang") === lang);
  }
}

/** Stores `lang` on `oid-lang`, shows it, then dispatches `LANGUAGE_CHANGE_EVENT`. */
export function changeLanguage(env: LanguageEnvironment, lang: Lang): void {
  env.storage.setItem(LANG_STORAGE_KEY, lang);
  showLanguage(env.document, lang);
  const detail: LanguageChangeDetail = { lang };
  env.document.dispatchEvent(new CustomEvent(LANGUAGE_CHANGE_EVENT, { detail }));
}

/** Calls `listener` on each language change; returns the unsubscribe function. */
export function onLanguageChange(
  document: LanguageDocument,
  listener: (lang: Lang) => void,
): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<LanguageChangeDetail>).detail.lang);
  };
  document.addEventListener(LANGUAGE_CHANGE_EVENT, handler);
  return () => document.removeEventListener(LANGUAGE_CHANGE_EVENT, handler);
}

/** Makes each `[data-lang]` button change the language to its own. */
export function bindLanguageButtons(env: LanguageEnvironment): void {
  for (const button of env.document.querySelectorAll("[data-lang]")) {
    const lang = button.getAttribute("data-lang");
    if (!isLang(lang)) continue;
    button.addEventListener("click", () => changeLanguage(env, lang));
  }
}
