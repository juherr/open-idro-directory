import { describe, expect, it, vi } from "vitest";

import {
  applyDictionary,
  bindLanguageButtons,
  changeLanguage,
  currentLanguage,
  LANGUAGE_CHANGE_EVENT,
  onLanguageChange,
  showLanguage,
  type LanguageEnvironment,
} from "../../src/i18n/client.ts";
import { LANG_STORAGE_KEY } from "../../src/i18n/lang.ts";

class FakeElement extends EventTarget {
  textContent: string | null;
  readonly attributes = new Map<string, string>();
  readonly classes = new Set<string>();
  readonly classList = {
    toggle: (token: string, force?: boolean) => {
      const on = force ?? !this.classes.has(token);
      if (on) this.classes.add(token);
      else this.classes.delete(token);
      return on;
    },
  };

  constructor(attributes: Record<string, string> = {}, text: string | null = null) {
    super();
    this.textContent = text;
    for (const [name, value] of Object.entries(attributes)) this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  click() {
    this.dispatchEvent(new Event("click"));
  }
}

/** A document whose `querySelectorAll` matches `[attr]` selectors only. */
class FakeDocument extends EventTarget {
  readonly documentElement = { lang: "fr" };

  constructor(readonly elements: FakeElement[]) {
    super();
  }

  querySelectorAll(selector: string) {
    const attribute = /^\[([a-z0-9-]+)\]$/.exec(selector)?.[1];
    if (!attribute) throw new Error(`unsupported selector ${selector}`);
    return this.elements.filter((element) => element.attributes.has(attribute));
  }
}

class FakeStorage {
  readonly values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

function environment(elements: FakeElement[] = [], languages: string[] = ["en-GB"]) {
  const document = new FakeDocument(elements);
  const storage = new FakeStorage();
  const env: LanguageEnvironment = { document, storage, navigator: { languages, language: "en" } };
  return { env, document, storage };
}

function languageButtons() {
  return [
    new FakeElement({ "data-lang": "fr" }, "FR"),
    new FakeElement({ "data-lang": "en" }, "EN"),
  ];
}

describe("currentLanguage", () => {
  it("reads the stored choice first", () => {
    const { env, storage } = environment([], ["en-GB"]);
    storage.setItem(LANG_STORAGE_KEY, "fr");

    expect(currentLanguage(env)).toBe("fr");
  });

  it("falls back to the browser languages", () => {
    expect(currentLanguage(environment([], ["de-DE", "fr-CH"]).env)).toBe("fr");
    expect(currentLanguage(environment([], ["de-DE"]).env)).toBe("en");
  });

  it("reads navigator.language when navigator.languages is empty", () => {
    const { env } = environment([], []);
    const env2 = { ...env, navigator: { languages: [], language: "fr-FR" } };

    expect(currentLanguage(env2)).toBe("fr");
  });
});

describe("applyDictionary", () => {
  it("sets the text of [data-i18n] elements and the placeholder of [data-i18n-placeholder]", () => {
    const title = new FakeElement({ "data-i18n": "nav.explore" }, "Explorer");
    const input = new FakeElement({ "data-i18n-placeholder": "searchPlaceholder" });
    const { document } = environment([title, input]);

    applyDictionary(document, { "nav.explore": "Explore", searchPlaceholder: "Search an ID" });

    expect(title.textContent).toBe("Explore");
    expect(input.getAttribute("placeholder")).toBe("Search an ID");
    expect(input.textContent).toBeNull();
  });

  it("leaves elements whose key another dictionary owns untouched", () => {
    const own = new FakeElement({ "data-i18n": "heroTitle" }, "Titre");
    const placeholder = new FakeElement({ "data-i18n-placeholder": "other", placeholder: "Keep" });
    const { document } = environment([own, placeholder]);

    applyDictionary(document, { "nav.explore": "Explore", toString: "no" });

    expect(own.textContent).toBe("Titre");
    expect(placeholder.getAttribute("placeholder")).toBe("Keep");
  });

  it("ignores keys inherited from Object.prototype", () => {
    const element = new FakeElement({ "data-i18n": "constructor" }, "Kept");
    const { document } = environment([element]);

    applyDictionary(document, {});

    expect(element.textContent).toBe("Kept");
  });
});

describe("showLanguage", () => {
  it("sets <html lang> and marks only the button of the language active", () => {
    const [fr, en] = languageButtons();
    const { document } = environment([fr!, en!]);

    showLanguage(document, "en");

    expect(document.documentElement.lang).toBe("en");
    expect([...en!.classes]).toEqual(["active"]);
    expect([...fr!.classes]).toEqual([]);

    showLanguage(document, "fr");

    expect([...fr!.classes]).toEqual(["active"]);
    expect([...en!.classes]).toEqual([]);
  });
});

describe("changeLanguage", () => {
  it("persists the choice, shows it and notifies the page scripts", () => {
    const [fr, en] = languageButtons();
    const { env, document, storage } = environment([fr!, en!]);
    const listener = vi.fn();
    onLanguageChange(document, listener);

    changeLanguage(env, "en");

    expect(storage.getItem(LANG_STORAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(en!.classes.has("active")).toBe(true);
    expect(listener).toHaveBeenCalledExactlyOnceWith("en");
  });

  it("dispatches a CustomEvent named oid:languagechange with the language as detail", () => {
    const { env, document } = environment();
    const events: unknown[] = [];
    document.addEventListener(LANGUAGE_CHANGE_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });

    changeLanguage(env, "fr");

    expect(LANGUAGE_CHANGE_EVENT).toBe("oid:languagechange");
    expect(events).toEqual([{ lang: "fr" }]);
  });
});

describe("onLanguageChange", () => {
  it("stops notifying once unsubscribed", () => {
    const { env, document } = environment();
    const listener = vi.fn();
    const unsubscribe = onLanguageChange(document, listener);

    unsubscribe();
    changeLanguage(env, "fr");

    expect(listener).not.toHaveBeenCalled();
  });
});

describe("bindLanguageButtons", () => {
  it("changes the language when a [data-lang] button is clicked", () => {
    const [fr, en] = languageButtons();
    const { env, storage } = environment([fr!, en!]);
    const listener = vi.fn();
    onLanguageChange(env.document, listener);
    bindLanguageButtons(env);

    en!.click();
    fr!.click();

    expect(listener.mock.calls).toEqual([["en"], ["fr"]]);
    expect(storage.getItem(LANG_STORAGE_KEY)).toBe("fr");
  });

  it("ignores a button whose data-lang is not a website language", () => {
    const de = new FakeElement({ "data-lang": "de" });
    const { env, storage } = environment([de]);
    const listener = vi.fn();
    onLanguageChange(env.document, listener);
    bindLanguageButtons(env);

    de.click();

    expect(listener).not.toHaveBeenCalled();
    expect(storage.getItem(LANG_STORAGE_KEY)).toBeNull();
  });
});
