// Writes the explorer's text and HTML into the page only when they change.
// The views are rendered again on every search event (a page, the resolution,
// the stats, the role enrichment), mostly with the same values: rewriting an
// `aria-live` region announces it again, and rewriting HTML recreates the
// controls inside it, which drops the keyboard focus held by one of them.

/** The part of an element the writer touches. */
export interface WritableElement {
  textContent: string | null;
  innerHTML: string;
}

export interface DomWriter {
  /** Sets the element's text, unless it is already the last text written. */
  text(id: string, value: string): void;
  /** Sets the element's HTML, unless it is already the last HTML written. */
  html(id: string, value: string): void;
}

type Written = { readonly kind: "text" | "html"; readonly value: string };

/** Creates a writer that remembers the last value written per element id. */
export function createDomWriter(find: (id: string) => WritableElement | null): DomWriter {
  const last = new Map<string, Written>();

  function write(id: string, kind: Written["kind"], value: string) {
    const element = find(id);
    if (!element) return;
    const previous = last.get(id);
    if (previous?.kind === kind && previous.value === value) return;
    if (kind === "text") element.textContent = value;
    else element.innerHTML = value;
    last.set(id, { kind, value });
  }

  return {
    text: (id, value) => write(id, "text", value),
    html: (id, value) => write(id, "html", value),
  };
}
