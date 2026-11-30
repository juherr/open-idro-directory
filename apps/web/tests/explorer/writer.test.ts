import { describe, expect, it } from "vitest";
import { createDomWriter, type WritableElement } from "../../src/explorer/writer.ts";

/** A minimal element that counts every write of its content. */
class FakeElement implements WritableElement {
  writes = 0;
  private content = "";

  get textContent(): string {
    return this.content;
  }
  set textContent(value: string) {
    this.writes += 1;
    this.content = value;
  }
  get innerHTML(): string {
    return this.content;
  }
  set innerHTML(value: string) {
    this.writes += 1;
    this.content = value;
  }
}

function setup(ids: readonly string[]) {
  const elements = new Map(ids.map((id) => [id, new FakeElement()]));
  const writer = createDomWriter((id) => elements.get(id) ?? null);
  return { writer, element: (id: string) => elements.get(id)! };
}

describe("createDomWriter", () => {
  it("writes a text once and skips the same text written again", () => {
    const { writer, element } = setup(["result-label"]);

    writer.text("result-label", "25 operators shown");
    writer.text("result-label", "25 operators shown");

    expect(element("result-label").textContent).toBe("25 operators shown");
    expect(element("result-label").writes).toBe(1);
  });

  it("writes a text again when it changes", () => {
    const { writer, element } = setup(["result-label"]);

    writer.text("result-label", "25 operators shown");
    writer.text("result-label", "50 operators shown");

    expect(element("result-label").textContent).toBe("50 operators shown");
    expect(element("result-label").writes).toBe(2);
  });

  it("writes an HTML once and skips the same HTML written again", () => {
    const { writer, element } = setup(["resolve-banner"]);

    writer.html("resolve-banner", '<button id="open-resolved">Open</button>');
    writer.html("resolve-banner", '<button id="open-resolved">Open</button>');

    expect(element("resolve-banner").innerHTML).toBe('<button id="open-resolved">Open</button>');
    expect(element("resolve-banner").writes).toBe(1);
  });

  it("writes an HTML again when it changes", () => {
    const { writer, element } = setup(["resolve-banner"]);

    writer.html("resolve-banner", "<p>a</p>");
    writer.html("resolve-banner", "");

    expect(element("resolve-banner").innerHTML).toBe("");
    expect(element("resolve-banner").writes).toBe(2);
  });

  it("writes the first value even when it is empty", () => {
    const { writer, element } = setup(["foreign-notice"]);

    writer.html("foreign-notice", "");

    expect(element("foreign-notice").writes).toBe(1);
  });

  it("does not take a text and an HTML of the same value for one another", () => {
    const { writer, element } = setup(["detail-status"]);

    writer.text("detail-status", "<b>a</b>");
    writer.html("detail-status", "<b>a</b>");

    expect(element("detail-status").writes).toBe(2);
  });

  it("keeps the last value per element", () => {
    const { writer, element } = setup(["detail-emid", "detail-name"]);

    writer.text("detail-emid", "FR-ABC");
    writer.text("detail-name", "FR-ABC");
    writer.text("detail-emid", "FR-ABC");

    expect(element("detail-emid").writes).toBe(1);
    expect(element("detail-name").writes).toBe(1);
  });

  it("ignores a missing element and writes once it appears", () => {
    const elements = new Map<string, FakeElement>();
    const writer = createDomWriter((id) => elements.get(id) ?? null);

    writer.text("result-label", "25 operators shown");
    const late = new FakeElement();
    elements.set("result-label", late);
    writer.text("result-label", "25 operators shown");

    expect(late.writes).toBe(1);
  });
});
