// Checks that a deployment of the web site survives a redeploy for returning
// browsers (#143). Run `--record` before a deploy and `--verify` after it; see
// `--help`. The verdicts live in `deploy-transition-core.ts`.

import { readFile, writeFile } from "node:fs/promises";
import {
  BROWSER_PAGES,
  PROBE_PAGES,
  USAGE,
  conditionalHeaders,
  exitCode,
  formatReport,
  judgeAsset,
  judgeBrowserResponse,
  judgeCachePolicy,
  judgeConditional,
  judgeOldAsset,
  parseArgs,
  recordPage,
  type ConditionalAnswer,
  type Finding,
  type PageRecord,
  type Recording,
} from "./deploy-transition-core.js";

const BROWSER_TIMEOUT_MS = 30_000;

async function fetchPage(baseUrl: string, path: string, headers: Record<string, string> = {}) {
  const response = await fetch(new URL(path, baseUrl), { headers });
  const body = await response.text();
  return { status: response.status, headers: response.headers, body, origin: baseUrl };
}

async function record(baseUrl: string, file: string): Promise<number> {
  const pages: PageRecord[] = [];
  for (const path of PROBE_PAGES) {
    const page = recordPage(path, await fetchPage(baseUrl, path));
    pages.push(page);
    console.log(
      `${path}: ${page.status}, Cache-Control ${JSON.stringify(page.cacheControl)}, ` +
        `ETag ${JSON.stringify(page.etag)}, Last-Modified ${JSON.stringify(page.lastModified)}, ` +
        `${page.assets.length} /_astro/* assets`,
    );
  }
  const recording: Recording = { baseUrl, recordedAt: new Date().toISOString(), pages };
  await writeFile(file, `${JSON.stringify(recording, null, 2)}\n`);
  console.log(`Recorded ${pages.length} pages to ${file}`);
  return 0;
}

async function verifyHttp(baseUrl: string, recording: Recording): Promise<Finding[]> {
  const findings: Finding[] = [];
  const currentAssets = new Set<string>();
  const recordedAssets = new Set<string>();

  for (const recorded of recording.pages) {
    const current = recordPage(recorded.path, await fetchPage(baseUrl, recorded.path));
    findings.push(judgeCachePolicy(current.path, current.status, current.cacheControl));
    const headers = conditionalHeaders(recorded);
    let conditional: ConditionalAnswer | null = null;
    if (headers !== null) {
      const response = await fetchPage(baseUrl, recorded.path, headers);
      conditional = {
        status: response.status,
        cacheControl: response.headers.get("cache-control"),
      };
    }
    findings.push(judgeConditional(recorded, conditional, current.assets));
    current.assets.forEach((asset) => currentAssets.add(asset));
    recorded.assets.forEach((asset) => recordedAssets.add(asset));
  }

  for (const asset of [...currentAssets].sort()) {
    const response = await fetch(new URL(asset, baseUrl));
    await response.arrayBuffer();
    findings.push(judgeAsset(asset, response.status, response.headers));
  }
  for (const asset of [...recordedAssets].filter((a) => !currentAssets.has(a)).sort()) {
    const response = await fetch(new URL(asset, baseUrl));
    await response.arrayBuffer();
    findings.push(judgeOldAsset(asset, response.status));
  }
  return findings;
}

async function verifyBrowser(baseUrl: string): Promise<Finding[]> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  const findings: Finding[] = [];
  try {
    for (const path of BROWSER_PAGES) {
      const subject = `browser ${path}`;
      const page = await browser.newPage();
      const problems: Finding[] = [];
      page.on("pageerror", (error) =>
        problems.push({ level: "fail", subject, message: `page error: ${error.message}` }),
      );
      page.on("requestfailed", (request) => {
        if (new URL(request.url()).origin !== baseUrl) return;
        problems.push({
          level: "fail",
          subject: `browser ${new URL(request.url()).pathname}`,
          message: `request failed: ${request.failure()?.errorText ?? "unknown"}`,
        });
      });
      page.on("response", (response) => {
        const finding = judgeBrowserResponse(response.url(), response.status(), baseUrl);
        if (finding) problems.push(finding);
      });
      try {
        await page.goto(new URL(path, baseUrl).href, { timeout: BROWSER_TIMEOUT_MS });
        // The explorer writes its count into `#result-label` once it rendered results.
        await page.waitForFunction(
          () => (document.getElementById("result-label")?.textContent ?? "").trim() !== "",
          undefined,
          { timeout: BROWSER_TIMEOUT_MS },
        );
        const label = (await page.textContent("#result-label"))?.trim() ?? "";
        findings.push({ level: "pass", subject, message: `explorer initialized ("${label}")` });
      } catch (error) {
        findings.push({
          level: "fail",
          subject,
          message: `explorer did not initialize: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
        });
      } finally {
        await page.close();
      }
      findings.push(...problems);
    }
  } finally {
    await browser.close();
  }
  return findings;
}

async function verify(baseUrl: string, file: string): Promise<number> {
  const recording = JSON.parse(await readFile(file, "utf8")) as Recording;
  console.log(`Verifying ${baseUrl} against ${file} (recorded ${recording.recordedAt})`);
  const findings = [...(await verifyHttp(baseUrl, recording)), ...(await verifyBrowser(baseUrl))];
  console.log(formatReport(findings));
  return exitCode(findings);
}

async function main(): Promise<number> {
  const command = parseArgs(process.argv.slice(2));
  switch (command.kind) {
    case "help":
      console.log(USAGE);
      return 0;
    case "error":
      console.error(`${command.message}\n\n${USAGE}`);
      return 2;
    case "record":
      return record(command.baseUrl, command.file);
    case "verify":
      return verify(command.baseUrl, command.file);
  }
}

process.exitCode = await main();
