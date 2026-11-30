import {
  ApiError,
  type ApiIndex,
  type ApiResult,
  type ResponseHeaders,
  type Stats,
} from "@open-idro-directory/api-client";
import { describe, expect, it } from "vitest";

import { landingDictionary } from "../../src/landing/copy.ts";
import {
  createLandingController,
  LANDING_REFRESH_MS,
  type LandingApi,
  type LandingView,
} from "../../src/landing/controller.ts";
import { LANDING_FALLBACK, type LandingData } from "../../src/landing/data.ts";
import { statsView, updatedAt } from "../../src/landing/model.ts";
import { chipsHtml, countryGridHtml } from "../../src/landing/render.ts";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");

const headers = {} as ResponseHeaders;
const meta = {
  datasetReleaseId: "release-2",
  generatedAt: "2026-11-30T10:00:00.000Z",
  schemaVersion: "1.4.0",
};
const fresh = <T>(data: T): ApiResult<T> => ({ notModified: false, data, meta, headers });

/** A dataset distinct from the fallback, so a test can tell which one is shown. */
function liveData(totalParties: number): LandingData {
  return {
    stats: {
      ...LANDING_FALLBACK.stats,
      totalParties,
      countsByIdentifierCountry: { FR: 10, DE: 5 },
      datasetTimestamp: "2026-11-30T11:00:00.000Z",
    },
    root: { dataset: { ...LANDING_FALLBACK.root.dataset, sourceCount: 9 } },
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** An API whose every call answers `answer()` and is counted. */
function fakeApi(answer: () => Promise<LandingData>) {
  const calls = { stats: 0, index: 0 };
  const api: LandingApi = {
    stats: async () => {
      calls.stats += 1;
      return fresh((await answer()).stats as Stats);
    },
    index: async () => {
      calls.index += 1;
      return fresh((await answer()).root as ApiIndex);
    },
  };
  return { api, calls };
}

/** Records the last value of each view write. */
function fakeView() {
  const shown = {
    text: undefined as Record<string, string> | undefined,
    stats: undefined as ReturnType<typeof statsView> | undefined,
    updatedAt: undefined as string | undefined,
    countries: undefined as string | undefined,
    chips: undefined as string | undefined,
    statsWrites: 0,
    navigatedTo: [] as string[],
  };
  const view: LandingView = {
    showText: (dictionary) => (shown.text = dictionary),
    showStats: (stats, updated) => {
      shown.stats = stats;
      shown.updatedAt = updated;
      shown.statsWrites += 1;
    },
    showCountries: (html) => (shown.countries = html),
    showChips: (html) => (shown.chips = html),
    navigate: (href) => shown.navigatedTo.push(href),
  };
  return { view, shown };
}

function setup(answer: () => Promise<LandingData>) {
  const { api, calls } = fakeApi(answer);
  const { view, shown } = fakeView();
  const clock = { now: NOW };
  const timers: { ms: number; task: () => void }[] = [];
  const controller = createLandingController({
    api,
    view,
    now: () => clock.now,
    every: (ms, task) => timers.push({ ms, task }),
  });
  return { controller, calls, shown, clock, timers };
}

function expectShown(
  shown: ReturnType<typeof fakeView>["shown"],
  data: LandingData,
  lang: "fr" | "en",
) {
  expect(shown.stats).toEqual(statsView(data, lang));
  expect(shown.updatedAt).toBe(updatedAt(data, lang, NOW));
  expect(shown.countries).toBe(countryGridHtml(data.stats, lang));
  expect(shown.chips).toBe(chipsHtml(lang));
  expect(shown.text).toEqual(landingDictionary(lang));
}

describe("createLandingController", () => {
  it("shows the API data once it loads", async () => {
    const live = liveData(42);
    const { controller, calls, shown } = setup(async () => live);

    await controller.start("en");

    expect(calls).toEqual({ stats: 1, index: 1 });
    expectShown(shown, live, "en");
  });

  it("renders the fallback in the page language before the API answers", () => {
    const { controller, shown } = setup(() => new Promise(() => {}));

    void controller.start("en");

    expectShown(shown, LANDING_FALLBACK, "en");
  });

  it("keeps the fallback when the API fails", async () => {
    const { controller, shown } = setup(async () => {
      throw new ApiError({ kind: "http", message: "Bad gateway.", status: 502 });
    });

    await controller.start("fr");

    expectShown(shown, LANDING_FALLBACK, "fr");
  });

  it("keeps the fallback when the client times out", async () => {
    const { controller, shown } = setup(async () => {
      throw new ApiError({ kind: "timeout", message: "The request timed out after 10000 ms." });
    });

    await controller.start("fr");

    expectShown(shown, LANDING_FALLBACK, "fr");
  });

  for (const missing of ["stats", "index"] as const) {
    it(`keeps what it shows when the ${missing} envelope carries no data`, async () => {
      const { view, shown } = fakeView();
      const timers: (() => void)[] = [];
      const answer = <T>(value: T, empty: boolean) =>
        ({ ...fresh(value), data: empty ? null : value }) as ApiResult<T>;
      const live = liveData(42);
      const controller = createLandingController({
        api: {
          stats: async () => answer(live.stats as Stats, missing === "stats"),
          index: async () => answer(live.root as ApiIndex, missing === "index"),
        },
        view,
        now: () => NOW,
        every: (_ms, task) => timers.push(task),
      });

      await controller.start("fr");
      expectShown(shown, LANDING_FALLBACK, "fr");

      timers[0]!();
      controller.changeLanguage("en");
      expectShown(shown, LANDING_FALLBACK, "en");
    });
  }

  it("keeps the newer data when an older load resolves last", async () => {
    const older = deferred<LandingData>();
    const newer = deferred<LandingData>();
    const answers = [older, older, newer, newer];
    const { controller, shown } = setup(() => answers.shift()!.promise);

    const first = controller.load();
    const second = controller.load();
    newer.resolve(liveData(2));
    await second;
    older.resolve(liveData(1));
    await first;

    expect(shown.stats).toEqual(statsView(liveData(2), "fr"));
    expect(shown.countries).toBe(countryGridHtml(liveData(2).stats, "fr"));
  });

  it("re-renders the stats every minute without calling the API again", async () => {
    const live = liveData(42);
    const { controller, calls, shown, clock, timers } = setup(async () => live);
    await controller.start("fr");
    const writes = shown.statsWrites;

    expect(timers.map(({ ms }) => ms)).toEqual([LANDING_REFRESH_MS]);
    expect(LANDING_REFRESH_MS).toBe(60_000);
    clock.now = NOW + 3 * 3_600_000;
    timers[0]!.task();

    expect(calls).toEqual({ stats: 1, index: 1 });
    expect(shown.statsWrites).toBe(writes + 1);
    expect(shown.updatedAt).toBe(updatedAt(live, "fr", clock.now));
    expect(shown.updatedAt).not.toBe(updatedAt(live, "fr", NOW));
  });

  it("re-renders everything in the new language on a language change", async () => {
    const live = liveData(42);
    const { controller, calls, shown } = setup(async () => live);
    await controller.start("fr");

    controller.changeLanguage("en");

    expectShown(shown, live, "en");
    expect(calls).toEqual({ stats: 1, index: 1 });
  });

  it("leads the search to the explorer with the trimmed query", () => {
    const { controller, shown } = setup(() => new Promise(() => {}));

    controller.search("  FR026 ");
    controller.search("   ");

    expect(shown.navigatedTo).toEqual(["/explore/?q=FR026", "/explore/"]);
  });
});
