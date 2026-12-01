// What a returning browser sees across a deploy of the website whose page
// scripts changed. The scenario keeps one browser profile, so its HTTP
// cache, on disk, survives the switch, as a real visitor's would.
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdtemp, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { E2E_FIXTURE } from "../fixtures/dataset.js";
import { resultRow, resultRows, search } from "../support/results.js";
import { TRANSITION_DIR, buildDir } from "./paths.js";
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

test("deploy: a returning browser runs the new build's scripts, never a 304 of the old page", async () => {
  const buildBScripts = new Set(
    (await readdir(resolve(buildDir("b"), "client/_astro"))).map((name) => `/_astro/${name}`),
  );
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
