import { describe, expect, it } from "vitest";

import { copyText } from "../../src/explorer/clipboard.ts";

describe("copyText", () => {
  it("writes the text and reports the copy as done", async () => {
    const written: string[] = [];
    const done = await copyText(async (text) => {
      written.push(text);
    }, "https://example.test/api/v1/parties?q=a");

    expect(written).toEqual(["https://example.test/api/v1/parties?q=a"]);
    expect(done).toBe(true);
  });

  it("reports a failed copy when the clipboard rejects", async () => {
    const done = await copyText(() => Promise.reject(new Error("denied")), "x");

    expect(done).toBe(false);
  });

  it("reports a failed copy when the clipboard is missing", async () => {
    // As `navigator.clipboard.writeText` throws when `clipboard` is undefined.
    const done = await copyText(() => {
      throw new TypeError("Cannot read properties of undefined (reading 'writeText')");
    }, "x");

    expect(done).toBe(false);
  });
});
