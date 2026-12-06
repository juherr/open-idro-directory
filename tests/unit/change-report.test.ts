import { describe, expect, it } from "vitest";
import {
  diffRecords,
  discoveryFallbacks,
  editionChange,
  renderChangeReports,
  runFindings,
} from "../../src/application/change-report.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import { withPublishedObservations } from "../../src/domain/registry-observation.js";
import { loadSourceDefinitions } from "../../src/infrastructure/filesystem/source-loader.js";

describe("change report diff", () => {
  it("does not treat observation timestamp changes as record updates", () => {
    const previous = sampleRecord("2026-06-14T00:00:00.000Z");
    const current = sampleRecord("2026-06-15T00:00:00.000Z");

    const diff = diffRecords([previous], [current]);

    expect(diff.updated).toHaveLength(0);
    expect(diff.unchanged).toBe(1);
  });

  it("does not count the observation block a published record lacks as an update", async () => {
    const sources = await loadSourceDefinitions();
    const run = "2026-06-15T00:00:00.000Z";
    const published = sampleRecord(run);
    const current = sampleRecord(run);
    current.source = {
      ...current.source,
      observation: { kind: "ASSIGNMENT", observingJurisdiction: "FR" },
    };

    const diff = diffRecords(
      withPublishedObservations([published], sources),
      withPublishedObservations([current], sources),
    );

    expect(diff.updated).toHaveLength(0);
    expect(diff.unchanged).toBe(1);
  });

  // Committed records predate the issuing block, and the next build derives it
  // on every record: that alone is not a record update.
  it("does not count a derived issuing block as an update", () => {
    const run = "2026-06-15T00:00:00.000Z";
    const published = sampleRecord(run);
    const current = {
      ...sampleRecord(run),
      issuing: { country: "FR", confirmation: "CONFIRMED" as const, confirmedBy: ["fr-afirev"] },
    };

    expect(diffRecords([published], [current])).toMatchObject({ updated: [], unchanged: 1 });
    expect(diffRecords([current], [published])).toMatchObject({ updated: [], unchanged: 1 });
  });

  // Every run moves confirmedAt, and a register's health moves with it.
  it("does not count a newer confirmation date or health as an update", () => {
    const run = "2026-06-15T00:00:00.000Z";
    const confirmed = (confirmedAt: string, confirmingHealth: "CURRENT" | "STALE") => ({
      ...sampleRecord(run),
      issuing: {
        country: "FR",
        confirmation: "CONFIRMED" as const,
        confirmedBy: ["fr-afirev"],
        confirmedAt,
        confirmingHealth,
      },
    });

    expect(
      diffRecords([confirmed("2026-06-08T00:00:00.000Z", "STALE")], [confirmed(run, "CURRENT")]),
    ).toMatchObject({ updated: [], unchanged: 1 });
  });

  it("still counts a switch of observation kind as an update", async () => {
    const sources = await loadSourceDefinitions();
    const run = "2026-06-15T00:00:00.000Z";
    const published = sampleRecord(run);
    published.source = {
      ...published.source,
      observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "FR" },
    };
    const current = sampleRecord(run);

    const diff = diffRecords(
      withPublishedObservations([published], sources),
      withPublishedObservations([current], sources),
    );

    expect(diff.updated.map((record) => record.key)).toEqual(["fr-afirev:FR:ABC:CPO"]);
  });
});

describe("change report findings", () => {
  it("takes the listings from the published records and the unreadable values from the history", async () => {
    const sources = await loadSourceDefinitions();
    const run = "2026-06-15T00:00:00.000Z";
    const listing: NormalizedRegistryRecord = {
      ...sampleRecord(run, "se-energimyndigheten:DK:MON:CPO"),
      countryCode: "DK",
      partyId: "MON",
      eMobilityId: "DKMON",
    };
    listing.source = {
      ...listing.source,
      registryId: "se-energimyndigheten",
      official: false,
      sourceValue: "DK*MON",
      observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "SE" },
    };
    const unreadable = {
      registryId: "pl-eipa",
      code: "EIPA_MALFORMED_IDENTIFIER",
      sourceValue: "37",
      message: "Unexpected EIPA identifier syntax: 37",
      firstDetectedAt: run,
      lastDetectedAt: run,
      supersededBy: null,
    };
    const legacy = {
      ...unreadable,
      code: "EIPA_OUT_OF_JURISDICTION_IDENTIFIER",
      sourceValue: "NL*TNM",
      countryCode: "NL",
    };

    const findings = runFindings(
      [sampleRecord(run), listing],
      { generatedAt: run, records: [], rows: [unreadable], outOfJurisdiction: [legacy] },
      sources,
    );

    expect(findings.rows.map((row) => row.sourceValue)).toEqual(["37"]);
    // An old history entry is not a listing the run published.
    expect(findings.crossRegisterListings).toEqual([
      expect.objectContaining({
        registryId: "se-energimyndigheten",
        sourceValue: "DK*MON",
        countryCode: "DK",
      }),
    ]);
  });
});

describe("change report edition", () => {
  function tiiRecord(registerDate: string | null, sourceUrl: string): NormalizedRegistryRecord {
    const record = sampleRecord("2026-12-05T00:00:00.000Z", "ie-tii:IE:BLK:CPO");
    return {
      ...record,
      source: { ...record.source, registryId: "ie-tii", sourceUrl },
      metadata: { tiiRegisterDate: registerDate },
    };
  }

  it("reads the previous and the new register date and URL", () => {
    expect(
      editionChange(
        [tiiRecord("2026-11-09", "https://www.zevi.ie/a.pdf")],
        [tiiRecord("2026-11-30", "https://www.zevi.ie/b.pdf")],
      ),
    ).toEqual({
      previous: { date: "2026-11-09", urls: ["https://www.zevi.ie/a.pdf"] },
      current: { date: "2026-11-30", urls: ["https://www.zevi.ie/b.pdf"] },
    });
  });

  it("reports a first register date as an edition change", () => {
    expect(
      editionChange(
        [tiiRecord(null, "https://www.zevi.ie/a.pdf")],
        [tiiRecord("2026-11-30", "https://www.zevi.ie/a.pdf")],
      ),
    ).toEqual({
      previous: { date: null, urls: ["https://www.zevi.ie/a.pdf"] },
      current: { date: "2026-11-30", urls: ["https://www.zevi.ie/a.pdf"] },
    });
  });

  // An inactive record keeps the URL and date of the edition that last listed it.
  it("reads the edition from the active records only", () => {
    const retired = {
      ...tiiRecord("2026-10-01", "https://www.zevi.ie/old.pdf"),
      status: "INACTIVE" as const,
    };

    expect(
      editionChange(
        [tiiRecord("2026-11-09", "https://www.zevi.ie/a.pdf"), retired],
        [tiiRecord("2026-11-30", "https://www.zevi.ie/b.pdf"), retired],
      ),
    ).toEqual({
      previous: { date: "2026-11-09", urls: ["https://www.zevi.ie/a.pdf"] },
      current: { date: "2026-11-30", urls: ["https://www.zevi.ie/b.pdf"] },
    });
  });

  it("reports nothing when the edition is the same", () => {
    const record = tiiRecord("2026-11-30", "https://www.zevi.ie/b.pdf");

    expect(editionChange([record], [record])).toBeNull();
  });

  // Sources without a dated edition keep their report as it was, even when a
  // file URL changes.
  it("reports nothing for a source whose records carry no register date", () => {
    expect(
      editionChange(
        [sampleRecord("2026-12-05T00:00:00.000Z")],
        [
          {
            ...sampleRecord("2026-12-05T00:00:00.000Z"),
            source: {
              ...sampleRecord("2026-12-05T00:00:00.000Z").source,
              sourceUrl: "https://example.test/new",
            },
          },
        ],
      ),
    ).toBeNull();
  });
});

describe("change report discovery fallbacks", () => {
  it("takes the discovery warnings of the build results", () => {
    const result = (sourceId: string, code: string) => ({
      sourceId,
      records: [],
      warnings: [{ severity: "warning" as const, code, message: `${code} message` }],
      errors: [],
      retrievedAt: null,
      checksum: null,
      stale: false,
      latestError: null,
      lastSuccessfulRetrieval: null,
    });

    expect(
      discoveryFallbacks([
        result("ie-tii", "TII_REGISTER_DISCOVERY_FAILED"),
        result("dk-fstyr", "DK_DUPLICATE_IDENTIFIER"),
      ]),
    ).toEqual([{ sourceId: "ie-tii", message: "TII_REGISTER_DISCOVERY_FAILED message" }]);
  });
});

describe("change report rendering", () => {
  it("keeps the record-level tables in the full report but omits them from the PR body", () => {
    const { full, prBody } = renderChangeReports([
      {
        sourceId: "fr-afirev",
        diff: {
          previous: 0,
          current: 1,
          added: [sampleRecord("2026-06-15T00:00:00.000Z")],
          updated: [],
          removed: [],
          unchanged: 0,
        },
      },
    ]);

    expect(full).toContain("<details>");
    expect(full).toContain("| Added | fr-afirev:FR:ABC:CPO | n/a |");
    expect(prBody).toContain("## fr-afirev");
    expect(prBody).toContain("- Added: 1");
    expect(prBody).not.toContain("<details>");
    expect(prBody).not.toContain("fr-afirev:FR:ABC:CPO");
  });

  it("counts what each source published that could not be used, and its listings", () => {
    const { full, prBody } = renderChangeReports([
      {
        sourceId: "pl-eipa",
        diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
        findings: {
          unreadable: [{ sourceValue: "37" }],
          crossRegisterListings: [
            { sourceValue: "NL*TNM", countryCode: "NL" },
            { sourceValue: "DE-QWC", countryCode: "DE" },
          ],
        },
      },
    ]);

    for (const report of [full, prBody]) {
      expect(report).toContain("- Unreadable values: 1");
      expect(report).toContain("- Cross-register listings: 2");
      // A listing is published, not refused: nothing calls it invalid.
      expect(report).not.toMatch(/invalid|out-of-jurisdiction/i);
    }
    // The values themselves belong to the full report, next to the record-level
    // changes; the PR body stays a summary.
    expect(full).toContain("| Cross-register listing | NL*TNM | NL |");
    expect(full).toContain("| Unreadable | 37 | n/a |");
    expect(prBody).not.toContain("NL*TNM");
  });

  it("reports a source with nothing to flag as zero", () => {
    const { full } = renderChangeReports([
      {
        sourceId: "fr-afirev",
        diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
      },
    ]);

    expect(full).toContain("- Unreadable values: 0");
    expect(full).toContain("- Cross-register listings: 0");
    expect(full).not.toContain("Warnings:");
  });

  it("reports failed sources first, in both the full report and the PR body", () => {
    const { full, prBody } = renderChangeReports(
      [
        {
          sourceId: "fr-afirev",
          diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
        },
      ],
      [{ sourceId: "ch-suisseenergie", error: "HTTP 404 while fetching https://example.test/" }],
    );

    for (const report of [full, prBody]) {
      expect(report).toContain("## Failed sources");
      expect(report).toContain(
        "| ch-suisseenergie | HTTP 404 while fetching https://example.test/ |",
      );
      expect(report.indexOf("## Failed sources")).toBeLessThan(report.indexOf("## fr-afirev"));
    }
  });

  it("omits the failure section when every source answered", () => {
    const { full, prBody } = renderChangeReports([
      {
        sourceId: "fr-afirev",
        diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
      },
    ]);

    expect(full).not.toContain("Failed sources");
    expect(prBody).not.toContain("Failed sources");
  });

  it("states a change of edition in both reports", () => {
    const { full, prBody } = renderChangeReports([
      {
        sourceId: "ie-tii",
        diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
        edition: {
          previous: { date: "2026-11-09", urls: ["https://www.zevi.ie/a.pdf"] },
          current: { date: "2026-11-30", urls: ["https://www.zevi.ie/b.pdf"] },
        },
      },
    ]);

    for (const report of [full, prBody]) {
      expect(report).toContain(
        "- Edition: 2026-11-09 (https://www.zevi.ie/a.pdf) -> 2026-11-30 (https://www.zevi.ie/b.pdf)",
      );
    }
  });

  it("reports discovery fallbacks first, in both reports", () => {
    const { full, prBody } = renderChangeReports(
      [
        {
          sourceId: "ie-tii",
          diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
        },
      ],
      [],
      [{ sourceId: "ie-tii", message: "The register could not be discovered." }],
    );

    for (const report of [full, prBody]) {
      expect(report).toContain("## Discovery fallbacks");
      expect(report).toContain("| ie-tii | The register could not be discovered. |");
      expect(report.indexOf("## Discovery fallbacks")).toBeLessThan(report.indexOf("## ie-tii"));
    }
  });

  it("omits the edition line and the fallback section when nothing changed", () => {
    const { full } = renderChangeReports([
      {
        sourceId: "fr-afirev",
        diff: { previous: 1, current: 1, added: [], updated: [], removed: [], unchanged: 1 },
      },
    ]);

    expect(full).not.toContain("Edition:");
    expect(full).not.toContain("Discovery fallbacks");
  });

  it("caps the PR body well under GitHub's 65,536-character body limit", () => {
    const added = Array.from({ length: 5000 }, (_, index) =>
      sampleRecord("2026-06-15T00:00:00.000Z", `fr-afirev:FR:${index}:CPO`),
    );
    const { full, prBody } = renderChangeReports([
      {
        sourceId: "fr-afirev",
        diff: { previous: 0, current: added.length, added, updated: [], removed: [], unchanged: 0 },
      },
    ]);

    // The full report is allowed to be large; the PR body must stay within the cap.
    expect(full.length).toBeGreaterThan(65_536);
    expect(prBody.length).toBeLessThanOrEqual(65_536);
  });
});

function sampleRecord(retrievedAt: string, key = "fr-afirev:FR:ABC:CPO"): NormalizedRegistryRecord {
  return {
    key,
    countryCode: "FR",
    partyId: "ABC",
    eMobilityId: "FRABC",
    role: "CPO",
    status: "ACTIVE",
    organization: { name: "Example", legalName: null, website: null },
    source: {
      registryId: "fr-afirev",
      official: true,
      sourceRecordId: "FRABC",
      sourceUrl: "https://afirev.fr/prefixes/consulter-l-annuaire/",
      sourceValue: "FRABC",
      firstSeenAt: retrievedAt,
      lastSeenAt: retrievedAt,
      retrievedAt,
    },
    metadata: {},
  };
}
