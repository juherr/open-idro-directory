// What a returning browser sees across a deploy of the website whose page
// scripts changed. The scenario keeps one browser profile, so its HTTP
// cache, on disk, survives the switch, as a real visitor's would.
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { E2E_FIXTURE } from "../fixtures/dataset.js";
import { resultRow, resultRows, search } from "../support/results.js";
import { BUILD_B_OWN_ASSETS, TRANSITION_DIR, buildDir } from "./paths.js";
import { TransitionProxy } from "./proxy.js";
import { transitionPorts } from "./routing.js";

const ports = transitionPorts(process.env);
const origin = `http://127.0.0.1:${ports.proxy}`;
const proxy = new TransitionProxy(ports);

const COUNTRY = "/countries/fr/";
const PAGES = ["/", "/explore/", COUNTRY] as const;
const IMMUTABLE = "public, max-age=31536000, immutable";

test.beforeAll(() => proxy.start());
test.afterAll(() => proxy.stop());

async function profile(name: string) {
  return mkdtemp(resolve(TRANSITION_DIR, `profile-${name}-`));
}

async function openBrowser(profileDir: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await chromium.launchPersistentContext(profileDir, {
    baseURL: origin,
    locale: "en-US",
  });
  const page = context.pages()[0] ?? (await context.newPage());
  return { context, page };
}

/** Every same-origin answer of 400 or more, and every request that failed. */
function failures(page: Page): string[] {
  const seen: string[] = [];
  page.on("response", (response) => {
    if (response.url().startsWith(origin) && response.status() >= 400) {
      seen.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "unknown";
    // The explorer aborts the row enrichment of a list a search replaced.
    if (reason !== "net::ERR_ABORTED") seen.push(`${reason} ${request.url()}`);
  });
  return seen;
}

async function expectPageWorks(page: Page, path: (typeof PAGES)[number]) {
  if (path === "/") {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  } else if (path === "/explore/") {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Data explorer");
    await expect(resultRows(page)).toHaveCount(25);
    await search(page, "Revoked");
    await expect(resultRows(page)).toHaveCount(1);
    await expect(resultRow(page, "Revoked Charge France")).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { name: "Search identifiers" })).toBeVisible();
    await search(page, E2E_FIXTURE.sharedName);
    await expect(resultRow(page, "Shared Mobility France")).toBeVisible();
  }
}

function transitionBuild(page: Page) {
  return page.evaluate(() => (globalThis as { __transitionBuild?: string }).__transitionBuild);
}

function scriptPaths(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLScriptElement>("script[src]")].map(
      (script) => new URL(script.src).pathname,
    ),
  );
}

/** The `/_astro/*` paths build `build` was built with, before any carry. */
async function ownScripts(build: "a" | "b"): Promise<Set<string>> {
  const names =
    build === "b"
      ? (JSON.parse(await readFile(BUILD_B_OWN_ASSETS, "utf8")) as string[])
      : await readdir(resolve(buildDir("a"), "client/_astro"));
  return new Set(names.map((name) => `/_astro/${name}`));
}

test("deploy: a returning browser runs the new build's scripts, never a 304 of the old page", async () => {
  const buildBScripts = await ownScripts("b");
  const profileDir = await profile("deploy");
  proxy.state = { build: "a" };
  const before = await openBrowser(profileDir);
  const etagA = new Map<string, string | undefined>();
  for (const path of PAGES) {
    const mark = proxy.log.length;
    await before.page.goto(path);
    await expectPageWorks(before.page, path);
    expect(await transitionBuild(before.page)).toBeUndefined();
    etagA.set(path, proxy.since(mark, path)[0]?.etag);
  }
  await before.context.close();

  proxy.state = { build: "b" };
  const { context, page } = await openBrowser(profileDir);
  const failed = failures(page);
  for (const path of PAGES) {
    const mark = proxy.log.length;
    await page.goto(path);
    const html = proxy.since(mark, path);
    expect(
      html.map(({ upstream, status }) => ({ upstream, status })),
      path,
    ).toEqual([{ upstream: "astro-b", status: 200 }]);
    await expect.poll(() => transitionBuild(page), { message: path }).toBe("B");
    await expectPageWorks(page, path);
    if (path === COUNTRY) {
      // The cached page was revalidated with build A's validator, which the
      // new deployment's ETag no longer matches.
      expect(etagA.get(path)).toBeTruthy();
      expect(html[0]?.ifNoneMatch).toBe(etagA.get(path));
      expect(html[0]?.etag).not.toBe(etagA.get(path));
    }
    const scripts = await scriptPaths(page);
    expect(scripts.length, path).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(buildBScripts.has(script), `${path} references ${script}`).toBe(true);
      const response = await context.request.get(script);
      expect(response.status(), script).toBe(200);
      expect(response.headers()["cache-control"], script).toBe(IMMUTABLE);
    }
  }
  expect(failed).toEqual([]);
  await context.close();
});

test("version skew: HTML of the old build still loads its scripts from the new one (#168)", async () => {
  const buildAScripts = await ownScripts("a");
  const buildBScripts = await ownScripts("b");
  // A location still on build A serves the HTML, one already on build B
  // answers every /_astro/* request: B carries A's files, as the deploy
  // workflow's carry step makes it.
  proxy.state = { build: "a", assets: "b" };
  const { context, page } = await openBrowser(await profile("skew"));
  const failed = failures(page);
  const mark = proxy.log.length;
  let carriedLoaded = 0;
  for (const path of PAGES) {
    const pageMark = proxy.log.length;
    await page.goto(path);
    expect(
      proxy.since(pageMark, path).map(({ upstream, status }) => ({ upstream, status })),
      path,
    ).toEqual([{ upstream: "astro-a", status: 200 }]);
    await expectPageWorks(page, path);
    expect(await transitionBuild(page), path).toBeUndefined();
    const scripts = await scriptPaths(page);
    expect(scripts.length, path).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(buildAScripts.has(script), `${path} references ${script}`).toBe(true);
      if (!buildBScripts.has(script)) carriedLoaded += 1;
    }
  }
  const assets = proxy.since(mark).filter((record) => record.path.startsWith("/_astro/"));
  expect(assets.length).toBeGreaterThan(0);
  for (const asset of assets) {
    expect({ upstream: asset.upstream, status: asset.status }, asset.path).toEqual({
      upstream: "astro-b",
      status: 200,
    });
  }
  // At least one script exists only in build A: the carry, not a shared
  // hash, is what made it load.
  expect(carriedLoaded).toBeGreaterThan(0);
  expect(failed).toEqual([]);
  await context.close();
});
