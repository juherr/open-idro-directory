import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TII_REGISTER_LISTING_URL,
  TiiConnector,
  findTiiRegisterPdfUrl,
} from "../../src/connectors/ie-tii/tii.connector.js";
import { getBinary, getText } from "../../src/infrastructure/http/http-client.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";

vi.mock("../../src/infrastructure/http/http-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/infrastructure/http/http-client.js")>()),
  getText: vi.fn(),
  getBinary: vi.fn(),
}));

const LISTING_PAGE = "tests/fixtures/ie-tii/idro-listing-page-2026-12.html";
const PAGE_URL =
  "https://www.zevi.ie/afi-data-office/what-is-the-identification-registration-organisation";
const LATEST_EDITION =
  "https://www.zevi.ie/sites/default/files/2026-11/20261130-IDRO-Public-Register.pdf";

function link(href: string) {
  return `<h3 class="document-download__title"><a href="${href}">IDRO public register</a></h3>`;
}

describe("findTiiRegisterPdfUrl", () => {
  it("finds the register PDF the captured listing page links, as an absolute URL", async () => {
    const html = await readFile(LISTING_PAGE, "utf8");

    // The page links the same file twice; that is one register, not several.
    expect(findTiiRegisterPdfUrl(html, PAGE_URL)).toBe(LATEST_EDITION);
  });

  it("resolves a relative link against the page URL", () => {
    expect(
      findTiiRegisterPdfUrl(
        link("../sites/default/files/2026-12/20261214-IDRO-Public-Register.pdf"),
        "https://www.zevi.ie/afi-data-office/page",
      ),
    ).toBe("https://www.zevi.ie/sites/default/files/2026-12/20261214-IDRO-Public-Register.pdf");
  });

  it("ignores PDFs that are not the register", () => {
    const html = [
      link("/sites/default/files/2026-11/afdo-annual-report.pdf"),
      link("/sites/default/files/2026-11/20261130-IDRO-Public-Register.pdf"),
    ].join("\n");

    expect(findTiiRegisterPdfUrl(html, PAGE_URL)).toBe(LATEST_EDITION);
  });

  it("fails when the page links no register", () => {
    expect(() =>
      findTiiRegisterPdfUrl(link("/sites/default/files/annual-report.pdf"), PAGE_URL),
    ).toThrow(/No IDRO public register link/);
  });

  it("fails when the page links several distinct registers", () => {
    const html = [
      link("/sites/default/files/2026-11/20261109-IDRO-Public-Register.pdf"),
      link("/sites/default/files/2026-11/20261130-IDRO-Public-Register.pdf"),
    ].join("\n");

    expect(() => findTiiRegisterPdfUrl(html, PAGE_URL)).toThrow(/2 IDRO public register links/);
  });

  it("fails when the register link leaves the allowed hosts", () => {
    expect(() =>
      findTiiRegisterPdfUrl(
        link("https://files.example.com/20261130-IDRO-Public-Register.pdf"),
        PAGE_URL,
      ),
    ).toThrow(/points to files\.example\.com, which is not an allowed host/);
  });
});

describe("TiiConnector.fetch register discovery", () => {
  afterEach(() => {
    vi.mocked(getText).mockReset();
    vi.mocked(getBinary).mockReset();
  });

  function stubPdf() {
    vi.mocked(getBinary).mockImplementation(async (url) => ({
      body: Buffer.from("%PDF-1.7"),
      contentType: "application/pdf",
      finalUrl: url,
      status: 200,
      checksum: "unused",
      etag: null,
      lastModified: null,
    }));
  }

  async function fetchSnapshot() {
    const source = await loadSourceDefinition("ie-tii");
    const result = await new TiiConnector().fetch({
      source,
      retrievedAt: "2026-12-05T00:00:00.000Z",
      userAgent: "test",
    });
    return { source, result, body: JSON.parse(result.body) as Record<string, unknown> };
  }

  it("fetches the edition the listing page links", async () => {
    vi.mocked(getText).mockResolvedValue({
      body: link("/sites/default/files/2026-12/20261214-IDRO-Public-Register.pdf"),
      contentType: "text/html",
      finalUrl: PAGE_URL,
      status: 200,
      checksum: "unused",
      etag: null,
      lastModified: null,
    });
    stubPdf();

    const { result, body } = await fetchSnapshot();

    expect(vi.mocked(getText).mock.calls[0]?.[0]).toBe(TII_REGISTER_LISTING_URL);
    expect(vi.mocked(getBinary).mock.calls[0]?.[0]).toBe(
      "https://www.zevi.ie/sites/default/files/2026-12/20261214-IDRO-Public-Register.pdf",
    );
    expect(result.finalUrl).toBe(
      "https://www.zevi.ie/sites/default/files/2026-12/20261214-IDRO-Public-Register.pdf",
    );
    expect(body.discovery).toEqual({ status: "discovered", pageUrl: PAGE_URL });
  });

  it("falls back to the descriptor URL, and says so, when discovery fails", async () => {
    vi.mocked(getText).mockResolvedValue({
      body: "<p>No register here.</p>",
      contentType: "text/html",
      finalUrl: PAGE_URL,
      status: 200,
      checksum: "unused",
      etag: null,
      lastModified: null,
    });
    stubPdf();

    const { source, body } = await fetchSnapshot();

    expect(vi.mocked(getBinary).mock.calls[0]?.[0]).toBe(source.registry.url);
    expect(body.url).toBe(source.registry.url);
    expect(body.discovery).toEqual({
      status: "fallback",
      pageUrl: TII_REGISTER_LISTING_URL,
      reason: `No IDRO public register link was found on ${PAGE_URL}.`,
    });
  });

  it("falls back to the descriptor URL when the listing page is unreachable", async () => {
    vi.mocked(getText).mockRejectedValue(new Error("HTTP 503 while fetching the page"));
    stubPdf();

    const { source, body } = await fetchSnapshot();

    expect(vi.mocked(getBinary).mock.calls[0]?.[0]).toBe(source.registry.url);
    expect(body.discovery).toMatchObject({
      status: "fallback",
      reason: "HTTP 503 while fetching the page",
    });
  });
});

const LATEST_FIXTURE = "tests/fixtures/ie-tii/idro-public-register-2026-11-30.json";
const NOVEMBER_FIXTURE = "tests/fixtures/ie-tii/idro-public-register-2026-11-09.json";

async function snapshotWith(fixture: string, extra: Record<string, unknown>) {
  const { text } = JSON.parse(await readFile(fixture, "utf8")) as { text: string };
  return JSON.stringify({ text, ...extra });
}

describe("TII register edition", () => {
  it("warns when the snapshot was fetched from the fallback URL", async () => {
    const result = await new TiiConnector().parse({
      source: await loadSourceDefinition("ie-tii"),
      retrievedAt: "2026-12-05T00:00:00.000Z",
      body: await snapshotWith(LATEST_FIXTURE, {
        url: LATEST_EDITION,
        discovery: {
          status: "fallback",
          pageUrl: TII_REGISTER_LISTING_URL,
          reason: "HTTP 503 while fetching the page",
        },
      }),
    });

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        severity: "warning",
        code: "TII_REGISTER_DISCOVERY_FAILED",
        message: `The Irish IDRO register could not be discovered from ${TII_REGISTER_LISTING_URL} (HTTP 503 while fetching the page); the descriptor URL ${LATEST_EDITION} was fetched instead.`,
      },
    ]);
  });

  it("publishes the URL of the edition it fetched as each record's source URL", async () => {
    const connector = new TiiConnector();
    const source = await loadSourceDefinition("ie-tii");
    const edition =
      "https://www.zevi.ie/sites/default/files/2026-12/20261214-IDRO-Public-Register.pdf";
    const parsed = await connector.parse({
      source,
      retrievedAt: "2026-12-05T00:00:00.000Z",
      body: await snapshotWith(LATEST_FIXTURE, {
        url: edition,
        discovery: { status: "discovered", pageUrl: PAGE_URL },
      }),
    });
    const normalized = await connector.normalize({
      source,
      retrievedAt: "2026-12-05T00:00:00.000Z",
      records: parsed.records,
    });

    expect(parsed.warnings).toEqual([]);
    expect(new Set(normalized.records.map((record) => record.source.sourceUrl))).toEqual(
      new Set([edition]),
    );
  });

  it("keeps the descriptor URL as source URL for a snapshot that names no edition URL", async () => {
    const connector = new TiiConnector();
    const source = await loadSourceDefinition("ie-tii");
    const parsed = await connector.parse({
      source,
      retrievedAt: "2026-12-05T00:00:00.000Z",
      body: await readFile(LATEST_FIXTURE, "utf8"),
    });
    const normalized = await connector.normalize({
      source,
      retrievedAt: "2026-12-05T00:00:00.000Z",
      records: parsed.records,
    });

    expect(new Set(normalized.records.map((record) => record.source.sourceUrl))).toEqual(
      new Set([source.registry.url]),
    );
  });

  describe("older-edition guard", () => {
    async function normalizeAgainst(
      fixture: string,
      previousRegisterDate: string | undefined,
      { undated = false } = {},
    ) {
      const connector = new TiiConnector();
      const source = await loadSourceDefinition("ie-tii");
      const previous = await connector.normalize({
        source,
        retrievedAt: "2026-12-01T00:00:00.000Z",
        records: (
          await connector.parse({
            source,
            retrievedAt: "2026-12-01T00:00:00.000Z",
            body: await readFile(LATEST_FIXTURE, "utf8"),
          })
        ).records,
      });
      const published = previous.records.map((record) => {
        const { tiiRegisterDate: _date, ...metadata } = record.metadata;
        return {
          ...record,
          metadata:
            previousRegisterDate === undefined
              ? metadata
              : { ...metadata, tiiRegisterDate: previousRegisterDate },
        };
      });
      const parsed = await connector.parse({
        source,
        retrievedAt: "2026-12-05T00:00:00.000Z",
        body: await readFile(fixture, "utf8"),
      });
      return connector.normalize({
        source,
        retrievedAt: "2026-12-05T00:00:00.000Z",
        records: undated
          ? parsed.records.map((record) => ({ ...record, registerDate: null }))
          : parsed.records,
        previous: published,
      });
    }

    it("fails an edition older than the published one", async () => {
      const result = await normalizeAgainst(NOVEMBER_FIXTURE, "2026-11-30");

      expect(result.errors).toEqual([
        {
          severity: "error",
          code: "TII_OLDER_EDITION",
          message:
            "The fetched Irish IDRO register is dated 2026-11-09, older than the published edition of 2026-11-30; the published records are kept.",
          sourceId: "ie-tii",
        },
      ]);
    });

    it("accepts the edition already published", async () => {
      expect((await normalizeAgainst(LATEST_FIXTURE, "2026-11-30")).errors).toEqual([]);
    });

    it("accepts a newer edition", async () => {
      expect((await normalizeAgainst(LATEST_FIXTURE, "2026-11-09")).errors).toEqual([]);
    });

    // Records published before the register date was kept carry none: there
    // is nothing to compare, so the first publication after this change sets it.
    it("accepts any edition when the published records carry no register date", async () => {
      expect((await normalizeAgainst(NOVEMBER_FIXTURE, undefined)).errors).toEqual([]);
    });

    // Without a date the fetched edition cannot be shown to be current, and
    // the descriptor fallback can point at a superseded one.
    it("fails an undated edition when the published one is dated", async () => {
      const result = await normalizeAgainst(LATEST_FIXTURE, "2026-11-30", { undated: true });

      expect(result.errors).toEqual([
        {
          severity: "error",
          code: "TII_UNDATED_EDITION",
          message:
            "The fetched Irish IDRO register carries no Last Updated date, while the published edition is dated 2026-11-30; the published records are kept.",
          sourceId: "ie-tii",
        },
      ]);
    });

    it("accepts an undated edition when the published records carry no register date", async () => {
      expect((await normalizeAgainst(LATEST_FIXTURE, undefined, { undated: true })).errors).toEqual(
        [],
      );
    });
  });
});
