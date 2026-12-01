import { describe, expect, it } from "vitest";
import {
  countRequests,
  failedRows,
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
    okRequests: 8,
    httpErrors: 0,
    networkFailures: 0,
    blockedRequests: 2,
    explorerReadyMs: 300,
    ...overrides,
  };
}

describe("countRequests", () => {
  it("counts apart the requests that finished OK, HTTP errors, network failures and blocked ones", () => {
    expect(
      countRequests([
        { kind: "finished", status: 200 },
        { kind: "finished", status: 304 },
        { kind: "finished", status: 399 },
        { kind: "finished", status: 400 },
        { kind: "finished", status: 404 },
        { kind: "finished", status: 503 },
        { kind: "failed", blocked: false },
        { kind: "failed", blocked: true },
        { kind: "failed", blocked: true },
      ]),
    ).toEqual({ okRequests: 3, httpErrors: 3, networkFailures: 1, blockedRequests: 2 });
  });

  it("counts nothing for a page without requests", () => {
    expect(countRequests([])).toEqual({
      okRequests: 0,
      httpErrors: 0,
      networkFailures: 0,
      blockedRequests: 0,
    });
  });
});

describe("summarizeSamples", () => {
  it("gives the median and the p90 of every metric", () => {
    const summary = summarizeSamples([
      sample({ ttfbMs: 30, okRequests: 9 }),
      sample({ ttfbMs: 10, okRequests: 8 }),
      sample({ ttfbMs: 20, okRequests: 8 }),
    ]);
    expect(summary.runs).toBe(3);
    expect(summary.ttfbMs).toEqual({ median: 20, p90: 30 });
    expect(summary.okRequests).toEqual({ median: 8, p90: 9 });
    expect(summary.jsBytes).toEqual({ median: 1000, p90: 1000 });
    expect(summary.failedRuns).toBe(0);
  });

  it("counts the runs with an HTTP error or a network failure, which a median would hide", () => {
    const summary = summarizeSamples([
      sample(),
      sample({ httpErrors: 1 }),
      sample({ networkFailures: 2 }),
      sample({ httpErrors: 1, networkFailures: 1 }),
      sample({ blockedRequests: 5 }),
    ]);
    expect(summary.httpErrors).toEqual({ median: 0, p90: 1 });
    expect(summary.failedRuns).toBe(3);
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
        target: "preview",
        path: "/explore/",
        summary: summarizeSamples([sample({ jsBytes: 2048, cssBytes: 1024 })]),
      },
      {
        target: "astro",
        path: "/",
        summary: summarizeSamples([
          sample({ explorerReadyMs: null, httpErrors: 1, networkFailures: 3 }),
        ]),
      },
    ]);
    const lines = table.split("\n");
    expect(lines[0]).toBe(
      "| Target | Page | Runs | Failed runs | HTML TTFB ms | HTML total ms | JS KiB | CSS KiB | Requests OK | HTTP errors | Network failures | Blocked (fonts) | Explorer ready ms |",
    );
    expect(lines[1]).toMatch(/^\|(?: ?-+:? ?\|)+$/);
    expect(lines[2]).toBe(
      "| preview | `/explore/` | 1 | 0 | 10 / 10 | 12 / 12 | 2.0 / 2.0 | 1.0 / 1.0 | 8 / 8 | 0 / 0 | 0 / 0 | 2 / 2 | 300 / 300 |",
    );
    expect(lines[3]).toBe(
      "| astro | `/` | 1 | **1** | 10 / 10 | 12 / 12 | 1.0 / 1.0 | 0.5 / 0.5 | 8 / 8 | 1 / 1 | 3 / 3 | 2 / 2 | n/a |",
    );
  });
});

describe("failedRows", () => {
  it("names the rows with a failed run, and only them", () => {
    const ok = { target: "preview", path: "/", summary: summarizeSamples([sample()]) };
    const blockedOnly = {
      target: "preview",
      path: "/explore/",
      summary: summarizeSamples([sample({ blockedRequests: 9 })]),
    };
    const failed = {
      target: "astro",
      path: "/",
      summary: summarizeSamples([sample(), sample({ networkFailures: 1 })]),
    };
    expect(failedRows([ok, blockedOnly, failed])).toEqual([failed]);
    expect(failedRows([ok, blockedOnly])).toEqual([]);
  });
});

describe("parsePerfArgs", () => {
  it("reads named targets, repeated base URLs and the run count", () => {
    expect(
      parsePerfArgs([
        "--astro=http://127.0.0.1:2",
        "--base-url",
        "http://127.0.0.1:1",
        "--runs",
        "7",
      ]),
    ).toEqual({
      targets: [
        { name: "astro", origin: "http://127.0.0.1:2" },
        { name: "http://127.0.0.1:1", origin: "http://127.0.0.1:1" },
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
    expect(() => parsePerfArgs([])).toThrow(/--astro <origin>, or --base-url/);
    expect(() => parsePerfArgs(["--astro", "http://x", "--runs", "0"])).toThrow(/--runs/);
    expect(() => parsePerfArgs(["--astro", "http://x", "--fast"])).toThrow(/--fast/);
  });

  it("refuses the removed --legacy target", () => {
    expect(() => parsePerfArgs(["--legacy", "http://x"])).toThrow(/unknown option --legacy/);
  });
});
