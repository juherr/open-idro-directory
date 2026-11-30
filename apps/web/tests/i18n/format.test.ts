import { describe, expect, it } from "vitest";

import { formatNumber, relativeTime } from "../../src/i18n/format.ts";

describe("formatNumber", () => {
  it("rounds and groups digits per language, as shared.js does", () => {
    expect(formatNumber(1234.6, "en")).toBe("1,235");
    expect(formatNumber(1234, "fr")).toBe((1234).toLocaleString("fr-FR"));
  });

  it("shows 0 for a missing or non-numeric value", () => {
    expect(formatNumber(undefined, "en")).toBe("0");
    expect(formatNumber(Number.NaN, "en")).toBe("0");
  });
});

describe("relativeTime", () => {
  const now = Date.parse("2026-06-16T12:00:00.000Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const minute = 60_000;

  it.each([
    [ago(30_000), "en", "just now"],
    [ago(30_000), "fr", "à l'instant"],
    [ago(5 * minute), "en", "5 min ago"],
    [ago(5 * minute), "fr", "il y a 5 min"],
    [ago(3 * 60 * minute), "en", "3 h ago"],
    [ago(3 * 60 * minute), "fr", "il y a 3 h"],
    [ago(2 * 24 * 60 * minute), "en", "2 d ago"],
    [ago(2 * 24 * 60 * minute), "fr", "il y a 2 j"],
  ] as const)("words %s in %s as %s", (iso, lang, expected) => {
    expect(relativeTime(iso, lang, now)).toBe(expected);
  });

  it("treats a future timestamp as just now", () => {
    expect(relativeTime(ago(-10 * minute), "en", now)).toBe("just now");
  });

  it("shows the date past 30 days", () => {
    const iso = ago(40 * 24 * 60 * minute);
    expect(relativeTime(iso, "en", now)).toBe(new Date(iso).toLocaleDateString("en-US"));
    expect(relativeTime(iso, "fr", now)).toBe(new Date(iso).toLocaleDateString("fr-FR"));
  });

  it("shows a dash without a valid timestamp", () => {
    expect(relativeTime(undefined, "en", now)).toBe("—");
    expect(relativeTime("not a date", "en", now)).toBe("—");
  });
});
