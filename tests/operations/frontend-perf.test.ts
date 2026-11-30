import { describe, expect, it } from "vitest";
import {
  parsePerfArgs,
  percentile,
  renderPerfTable,
  summarizeSamples,
  type PageSample,
} from "./frontend-perf.js";

describe("percentile", () => {
  it("takes the nearest rank: the smallest value with at least p% of the samples at or below it", () => {
    const values = [5, 1, 4, 2, 3];
    expect(percentile(values, 50)).toBe(3);
    expect(percentile(values, 90)).toBe(5);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90)).toBe(90);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 50)).toBe(50);
  });

  it("answers the only value of a single sample and nothing for none", () => {
    expect(percentile([7], 90)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });
});

function sample(overrides: Partial<PageSample> = {}): PageSample {
  return {
    ttfbMs: 10,
    htmlTotalMs: 12,
    jsBytes: 1000,
    cssBytes: 500,
    requests: 8,
    blockedRequests: 2,
    explorerReadyMs: 300,
    ...overrides,
  };
}

describe("summarizeSamples", () => {
  it("gives the median and the p90 of every metric", () => {
    const summary = summarizeSamples([
      sample({ ttfbMs: 30, requests: 9 }),
      sample({ ttfbMs: 10, requests: 8 }),
      sample({ ttfbMs: 20, requests: 8 }),
    ]);
    expect(summary.runs).toBe(3);
    expect(summary.ttfbMs).toEqual({ median: 20, p90: 30 });
    expect(summary.requests).toEqual({ median: 8, p90: 9 });
    expect(summary.jsBytes).toEqual({ median: 1000, p90: 1000 });
  });

  it("keeps a page without an explorer without a readiness figure", () => {
    const summary = summarizeSamples([
      sample({ explorerReadyMs: null }),
      sample({ explorerReadyMs: null }),
    ]);
    expect(summary.explorerReadyMs).toEqual({ median: null, p90: null });
  });
});

describe("renderPerfTable", () => {
  it("prints one row per target and page, with bytes in KiB and times in ms", () => {
    const table = renderPerfTable([
      {
        target: "legacy",
        path: "/explore/",
        summary: summarizeSamples([sample({ jsBytes: 2048, cssBytes: 1024 })]),
      },
      {
        target: "astro",
        path: "/",
        summary: summarizeSamples([sample({ explorerReadyMs: null })]),
      },
    ]);
    const lines = table.split("\n");
    expect(lines[0]).toBe(
      "| Target | Page | Runs | HTML TTFB ms | HTML total ms | JS KiB | CSS KiB | Requests | Blocked (fonts) | Explorer ready ms |",
    );
    expect(lines[1]).toMatch(/^\|(?: ?-+:? ?\|)+$/);
    expect(lines[2]).toBe(
      "| legacy | `/explore/` | 1 | 10 / 10 | 12 / 12 | 2.0 / 2.0 | 1.0 / 1.0 | 8 / 8 | 2 / 2 | 300 / 300 |",
    );
    expect(lines[3]).toBe(
      "| astro | `/` | 1 | 10 / 10 | 12 / 12 | 1.0 / 1.0 | 0.5 / 0.5 | 8 / 8 | 2 / 2 | n/a |",
    );
  });
});

describe("parsePerfArgs", () => {
  it("reads named targets, repeated base URLs and the run count", () => {
    expect(
      parsePerfArgs([
        "--legacy",
        "http://127.0.0.1:1",
        "--astro=http://127.0.0.1:2",
        "--runs",
        "7",
      ]),
    ).toEqual({
      targets: [
        { name: "legacy", origin: "http://127.0.0.1:1" },
        { name: "astro", origin: "http://127.0.0.1:2" },
      ],
      runs: 7,
      query: "Revoked",
    });
    expect(
      parsePerfArgs(["--base-url", "https://a.example/", "--base-url", "https://b.example"]),
    ).toEqual({
      targets: [
        { name: "https://a.example", origin: "https://a.example" },
        { name: "https://b.example", origin: "https://b.example" },
      ],
      runs: 5,
      query: "Revoked",
    });
  });

  it("refuses no target, a bad run count and an unknown option", () => {
    expect(() => parsePerfArgs([])).toThrow(/--base-url/);
    expect(() => parsePerfArgs(["--legacy", "http://x", "--runs", "0"])).toThrow(/--runs/);
    expect(() => parsePerfArgs(["--legacy", "http://x", "--fast"])).toThrow(/--fast/);
  });
});
