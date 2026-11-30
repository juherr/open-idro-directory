import { describe, expect, it } from "vitest";

import { escapeHtml } from "../src/html.ts";

describe("escapeHtml", () => {
  it("escapes the five HTML-sensitive characters", () => {
    expect(escapeHtml(`a&b<c>"d'`)).toBe("a&amp;b&lt;c&gt;&quot;d&#039;");
  });
});
