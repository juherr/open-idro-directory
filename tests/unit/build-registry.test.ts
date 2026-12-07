import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { buildRegistry, type BuildOptions } from "../../src/application/build-registry.js";
import { EvroamConnector } from "../../src/connectors/gb-evroam/evroam.connector.js";
import type { RegistryConnector } from "../../src/connectors/connector.js";
import { TiiConnector } from "../../src/connectors/ie-tii/tii.connector.js";
import { EnergimyndighetenConnector } from "../../src/connectors/se-energimyndigheten/energimyndigheten.connector.js";
import type {
  InvalidRegistryHistory,
  NormalizedRegistryRecord,
  RegistryObservation,
} from "../../src/domain/registry-record.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import type { ValidationIssue } from "../../src/domain/validation-issue.js";
import { diffRecords } from "../../src/application/change-report.js";
import type { DiscrepancyReport } from "../../src/application/discrepancy-report.js";
import { identifierRoleKey } from "../../src/domain/identifier-provenance.js";
import { withPublishedObservations } from "../../src/domain/registry-observation.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";
import type { PublishedSourceHealth } from "../../src/infrastructure/serialization/serializers.js";
import { validateRegistry } from "../../src/validation/registry-validator.js";

describe("buildRegistry", () => {
  it("keeps the records of the sources a filtered run did not rebuild", async () => {
    await withWorkspace(async ({ build, outputDir }) => {
      const result = await build({ sourceId: "fr-afirev" });

      expect(result.records.map((record) => record.key).toSorted()).toEqual([
        "dk-fstyr:DK:BBB:CPO",
        "fr-afirev:FR:AAA:CPO",
      ]);
      const published = JSON.parse(
        await readFile(join(outputDir, "registry.json"), "utf8"),
      ) as NormalizedRegistryRecord[];
      expect(published.filter((record) => record.source.registryId === "dk-fstyr")).toHaveLength(1);
    });
  });

  it("keeps the health of the sources a filtered run did not rebuild", async () => {
    await withWorkspace(async ({ build, outputDir }) => {
      await build({ sourceId: "fr-afirev" });

      expect(await readHealth(outputDir, "dk-fstyr")).toMatchObject({
        recordCount: 1,
        lastSuccessfulRetrieval: PREVIOUS_RETRIEVAL,
        checksum: "previous-checksum",
        freshness: "current",
      });
    });
  });

  it("drops the records of a source that is no longer published", async () => {
    await withWorkspace(async ({ build, outputDir, sources }) => {
      // Disabling a source is how an operator removes it from the datasets, so
      // carrying unrebuilt sources must not resurrect it.
      const result = await build({
        sourceId: "fr-afirev",
        sources: sources.map((source) =>
          source.id === "dk-fstyr"
            ? { ...source, publication: { ...source.publication, enabled: false } }
            : source,
        ),
      });

      expect(result.records.map((record) => record.key)).toEqual(["fr-afirev:FR:AAA:CPO"]);
      expect(await readHealth(outputDir, "dk-fstyr")).toMatchObject({
        recordCount: 0,
        freshness: "disabled",
      });
    });
  });

  // Observation sources never enter the registry build: a caller that
  // forgets the split catalog fails here instead of publishing them.
  it("rejects an observation source", async () => {
    await expect(buildRegistry([await loadSourceDefinition("ie-tii-dxp")])).rejects.toThrow(
      /buildRegistry takes registry sources only.*ie-tii-dxp/,
    );
  });

  it("refuses a filter that matches no enabled source", async () => {
    await withWorkspace(async ({ build }) => {
      // Otherwise the run rebuilds nothing, republishes everything, and reports
      // success, which reads as "the source was updated".
      await expect(build({ sourceId: "ch-typo" })).rejects.toThrow(
        /no enabled source matches ch-typo/i,
      );
    });
  });

  it("republishes a source that could not be fetched and reports it as stale", async () => {
    await withWorkspace(async ({ build, outputDir }) => {
      const result = await build({
        fetchErrors: { "dk-fstyr": "HTTP 404 while fetching https://example.test/" },
      });

      const failed = result.results.find((entry) => entry.sourceId === "dk-fstyr");
      expect(failed?.errors[0]?.code).toBe("SOURCE_FETCH_FAILED");
      expect(failed?.records.map((record) => record.key)).toEqual(["dk-fstyr:DK:BBB:CPO"]);
      expect(await readHealth(outputDir, "dk-fstyr")).toMatchObject({
        stale: true,
        freshness: "stale",
        latestErrorSummary: "HTTP 404 while fetching https://example.test/",
        // The operator needs to know when the source last answered, so a failed
        // run must not erase the previous success.
        lastSuccessfulRetrieval: PREVIOUS_RETRIEVAL,
      });
    });
  });

  // #185: the descriptor fallback can point at a superseded edition, which
  // must never replace the published one.
  it("keeps the published Irish register when the fetched edition is older", async () => {
    const published = {
      ...sampleRecord("ie-tii", "IE", "BLK"),
      metadata: { tiiRegisterDate: "2026-11-30" },
    };
    await withWorkspace(
      async ({ build, outputDir }) => {
        const tii = new TiiConnector();
        const result = await build({
          createConnector: (source) =>
            source.id !== "ie-tii"
              ? connectorReturning([
                  withObservationBlock(sampleRecord("fr-afirev", "FR", "AAA"), {
                    kind: "ASSIGNMENT",
                    observingJurisdiction: "FR",
                  }),
                ])()
              : {
                  sourceId: tii.sourceId,
                  fetch: async () => {
                    throw new Error("not used by the build");
                  },
                  parse: async () => ({
                    records: [
                      {
                        legalEntityName: "Example",
                        tradingName: null,
                        idroIssuedPartyId: "IENEW",
                        ocpiPartyIds: [],
                        isCpo: true,
                        isEmsp: false,
                        registerDate: "2026-11-09",
                        registerUrl: "https://www.zevi.ie/older.pdf",
                      },
                    ],
                    warnings: [],
                    errors: [],
                  }),
                  normalize: (input) => tii.normalize(input as Parameters<typeof tii.normalize>[0]),
                },
        });

        const irish = result.results.find((entry) => entry.sourceId === "ie-tii");
        expect(irish?.errors.map((issue) => issue.code)).toEqual(["TII_OLDER_EDITION"]);
        expect(irish?.records.map((record) => record.key)).toEqual(["ie-tii:IE:BLK:CPO"]);
        expect(await readHealth(outputDir, "ie-tii")).toMatchObject({ stale: true });
      },
      {
        sourceIds: ["ie-tii", "fr-afirev"],
        published: [published, sampleRecord("fr-afirev", "FR", "AAA")],
      },
    );
  });

  // #91 reference scenario 6: the issuing register being unreachable says
  // nothing about the identifiers another register lists.
  it("keeps a cross-register listing when the issuing source failed", async () => {
    const evroam = await loadSourceDefinition("gb-evroam");
    const listing = await new EvroamConnector().normalize({
      source: evroam,
      retrievedAt: GENERATED_AT,
      records: [{ title: "Blink Charge UK Ltd", operatorIdIE: "IE*BLK" }],
    });
    const official = sampleRecord("ie-tii", "IE", "BLK");
    await withWorkspace(
      async ({ build, outputDir }) => {
        const result = await build({
          createConnector: connectorReturning(listing.records),
          fetchErrors: { "ie-tii": "HTTP 503 while fetching https://example.test/" },
        });

        expect(result.records.map((record) => record.key).toSorted()).toEqual([
          "gb-evroam:IE:BLK:CPO",
          "ie-tii:IE:BLK:CPO",
        ]);
        const observed = result.records.find((record) => record.key === "gb-evroam:IE:BLK:CPO");
        expect(observed?.source).toMatchObject({
          official: false,
          observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "GB" },
        });
        expect(await readHealth(outputDir, "ie-tii")).toMatchObject({ freshness: "stale" });
      },
      { sourceIds: ["ie-tii", "gb-evroam"], published: [official] },
    );
  });

  // Issue #91, scenarios 4 and 5: absence from the issuing register is not
  // invalidity, and the issuing register is left as it is.
  it("publishes a PL identifier another register lists while the Polish register does not", async () => {
    const sweden = await loadSourceDefinition("se-energimyndigheten");
    const swedishRecords = await new EnergimyndighetenConnector().normalize({
      source: sweden,
      retrievedAt: GENERATED_AT,
      records: [
        {
          sourceValue: "PL*ABC",
          organizationName: "Example Polska",
          role: "CPO",
          sourceUrl: "https://example.test/",
        },
      ],
    });
    const polish = withObservationBlock(sampleRecord("pl-eipa", "PL", "XYZ"), {
      kind: "ASSIGNMENT",
      observingJurisdiction: "PL",
    });
    const connectors: Record<string, NormalizedRegistryRecord[]> = {
      "pl-eipa": [polish],
      "se-energimyndigheten": swedishRecords.records,
    };
    await withWorkspace(
      async ({ build, outputDir, sources }) => {
        const result = await build({
          createConnector: (source) => connectorReturning(connectors[source.id] ?? [])(),
        });

        const listing = result.records.find(
          (record) => record.key === "se-energimyndigheten:PL:ABC:CPO",
        );
        expect(listing?.source).toMatchObject({
          official: false,
          observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "SE" },
        });
        expect(
          result.records
            .filter((record) => record.source.registryId === "pl-eipa")
            .map((record) => record.key),
        ).toEqual(["pl-eipa:PL:XYZ:CPO"]);
        // Only the retrieval time of this run and the derived issuing block
        // differ from what pl-eipa published.
        expect(result.records.find((record) => record.key === polish.key)).toEqual({
          ...polish,
          source: { ...polish.source, retrievedAt: GENERATED_AT },
          issuing: expect.objectContaining({ country: "PL" }),
        });
        expect(validateRegistry(result.records, sources)).toEqual([]);
        const invalid = JSON.parse(
          await readFile(join(outputDir, "registry-invalid.json"), "utf8"),
        ) as { records: unknown[]; rows: unknown[]; outOfJurisdiction: unknown[] };
        expect(invalid).toMatchObject({ records: [], rows: [], outOfJurisdiction: [] });
      },
      { sourceIds: ["pl-eipa", "se-energimyndigheten"], published: [polish] },
    );
  });

  // Records published before the observation block existed carry none: the
  // first rebuild that adds it must not read as every record having changed.
  it("does not count the observation block a published record lacks as a change", async () => {
    const current = withObservationBlock(sampleRecord("fr-afirev", "FR", "AAA"), {
      kind: "ASSIGNMENT",
      observingJurisdiction: "FR",
    });
    await withWorkspace(async ({ build }) => {
      const result = await build({
        sourceId: "fr-afirev",
        createConnector: connectorReturning([current]),
      });

      const afirev = result.results.find((entry) => entry.sourceId === "fr-afirev");
      expect(afirev?.errors).toEqual([]);
      expect(result.records.find((record) => record.key === current.key)?.source).toMatchObject({
        observation: { kind: "ASSIGNMENT", observingJurisdiction: "FR" },
      });
    });
  });

  it("throws when every selected source failed", async () => {
    await withWorkspace(async ({ build }) => {
      await expect(
        build({
          fetchErrors: {
            "fr-afirev": "HTTP 500 while fetching https://example.test/",
            "dk-fstyr": "HTTP 404 while fetching https://example.test/",
          },
        }),
      ).rejects.toThrow(/every selected source failed/i);
    });
  });
});

describe("buildRegistry issuing confirmation", () => {
  const NORDIC = ["dk-fstyr", "se-energimyndigheten"];

  // dk-fstyr assigns DK*BBB; the Swedish register lists DK*BBB and DK*MON
  // besides its own. The status policy publishes the foreign listings UNKNOWN
  // and keeps the connector's ACTIVE in `source.observation.status`, so a
  // rebuild does not count the rewrite as a change ("rebuilds listings the
  // status policy rewrote ..." below).
  async function nordicConnectors(dkErrors: ValidationIssue[] = []) {
    const swedish = await swedishListings("SE*AAA", "SE*BBB", "SE*CCC", "DK*BBB", "DK*MON");
    const connectors: Record<string, () => RegistryConnector> = {
      "dk-fstyr": connectorReturning([assignedThisRun("dk-fstyr", "DK", "BBB")], dkErrors),
      "se-energimyndigheten": connectorReturning(swedish),
    };
    return (source: SourceDefinition) => connectors[source.id]!();
  }

  it("gives every record of an identifier and role the same issuing block", async () => {
    const createConnector = await nordicConnectors();
    await withWorkspace(
      async ({ build }) => {
        const { records } = await build({ createConnector });

        expect(records.every((record) => record.issuing !== undefined)).toBe(true);
        for (const group of Map.groupBy(records, identifierRoleKey).values()) {
          expect(new Set(group.map((record) => JSON.stringify(record.issuing))).size).toBe(1);
        }
        expect(records.filter((record) => identifierRoleKey(record) === "DK:BBB:CPO")).toHaveLength(
          2,
        );
        expect(issuingOf(records, "DK:BBB:CPO")).toEqual({
          country: "DK",
          confirmation: "CONFIRMED",
          confirmedBy: ["dk-fstyr"],
          confirmedAt: GENERATED_AT,
          confirmingHealth: "CURRENT",
        });
        expect(issuingOf(records, "DK:MON:CPO")).toEqual({
          country: "DK",
          confirmation: "NOT_FOUND",
          confirmedBy: [],
        });
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  // Plan decision 3d: a partial update reads the health of the sources it did
  // not rebuild from the published sources.json, and classifies every record,
  // carried ones included: dk-fstyr's published DK*BBB keeps confirming it,
  // even when dk-fstyr failed and its records were republished.
  it.each([
    // The confirmation is dated by the retrieval that listed DK*BBB: this
    // run's when dk-fstyr was current, the published one's otherwise.
    {
      case: "current",
      fetchErrors: {},
      dkErrors: [],
      expected: "NOT_FOUND",
      confirmedAt: GENERATED_AT,
      confirmingHealth: "CURRENT",
    },
    {
      case: "unreachable",
      fetchErrors: { "dk-fstyr": "HTTP 503 while fetching https://example.test/" },
      dkErrors: [],
      expected: "SOURCE_UNAVAILABLE",
      confirmedAt: PREVIOUS_RETRIEVAL,
      confirmingHealth: "UNAVAILABLE",
    },
    {
      case: "answering but not ingested",
      fetchErrors: {},
      dkErrors: [{ severity: "error" as const, code: "MASS_CHANGE", message: "1 of 1 changed." }],
      expected: "SOURCE_STALE",
      confirmedAt: PREVIOUS_RETRIEVAL,
      confirmingHealth: "STALE",
    },
  ])(
    "classifies a Swedish-only update as the full build, carried confirmations included, with DK*MON $expected when dk-fstyr was $case",
    async ({ fetchErrors, dkErrors, expected, confirmedAt, confirmingHealth }) => {
      const createConnector = await nordicConnectors(dkErrors);
      await withWorkspace(
        async ({ build, publishOutput }) => {
          const full = await build({ createConnector, fetchErrors });
          await publishOutput();
          const partial = await build({ createConnector, sourceId: "se-energimyndigheten" });

          expect(issuingOf(full.records, "DK:MON:CPO")?.confirmation).toBe(expected);
          expect(issuingOf(full.records, "DK:BBB:CPO")).toEqual({
            country: "DK",
            confirmation: "CONFIRMED",
            confirmedBy: ["dk-fstyr"],
            confirmedAt,
            confirmingHealth,
          });
          expect(issuingByIdentifier(partial.records)).toEqual(issuingByIdentifier(full.records));
        },
        { sourceIds: NORDIC, published: [sampleRecord("dk-fstyr", "DK", "BBB")] },
      );
    },
  );

  // A carried source published without health falls back to `stale: false`:
  // it must not read as a current register that does not list the identifier.
  it("reads a carried issuing source without published health as unavailable", async () => {
    const createConnector = await nordicConnectors();
    await withWorkspace(
      async ({ build }) => {
        const { records } = await build({ createConnector, sourceId: "se-energimyndigheten" });

        expect(issuingOf(records, "DK:MON:CPO")?.confirmation).toBe("SOURCE_UNAVAILABLE");
      },
      { sourceIds: NORDIC, published: [], health: { "dk-fstyr": null } },
    );
  });

  it("does not count the issuing block as a change when rebuilding the same snapshots", async () => {
    const createConnector = await nordicConnectors();
    await withWorkspace(
      async ({ build, publishOutput, sources }) => {
        const first = await build({ createConnector });
        await publishOutput();
        const second = await build({ createConnector });

        expect(first.records.every((record) => record.issuing !== undefined)).toBe(true);
        expect(second.results.flatMap((result) => result.errors)).toEqual([]);
        expect(diffRecords(first.records, second.records)).toMatchObject({ updated: [] });
        // Committed datasets predate the block: deriving it is not an update.
        const blockless = first.records.map(({ issuing: _issuing, ...record }) => record);
        expect(
          diffRecords(withPublishedObservations(blockless, sources), second.records),
        ).toMatchObject({ updated: [] });
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  // `data/registry.json` publishes the listings the status policy rewrote as
  // UNKNOWN with `metadata.statusPolicy` and no `source.observation.status`.
  // Three DK listings out of four would trip MASS_CHANGE if the rewrite
  // counted as a change.
  it("rebuilds listings the status policy rewrote before the upstream status existed without a change", async () => {
    const swedish = await swedishListings("SE*AAA", "DK*BBB", "DK*MON", "DK*XYZ");
    const connectors: Record<string, () => RegistryConnector> = {
      "dk-fstyr": connectorReturning([assignedThisRun("dk-fstyr", "DK", "BBB")]),
      "se-energimyndigheten": connectorReturning(swedish),
    };
    const published = [sampleRecord("dk-fstyr", "DK", "BBB"), ...rewrittenDkListings(swedish)];
    await withWorkspace(
      async ({ build, sources }) => {
        const { records, results } = await build({
          createConnector: (source) => connectors[source.id]!(),
        });

        expect(results.flatMap((result) => result.errors)).toEqual([]);
        expect(diffRecords(withPublishedObservations(published, sources), records)).toMatchObject({
          updated: [],
        });
        const listings = records.filter((record) => record.metadata.statusPolicy !== undefined);
        expect(listings.map((record) => record.source.sourceValue).toSorted()).toEqual([
          "DK*BBB",
          "DK*MON",
          "DK*XYZ",
        ]);
        expect(
          listings.map((record) => [record.status, record.source.observation?.status]),
        ).toEqual(listings.map(() => ["UNKNOWN", "ACTIVE"]));
      },
      { sourceIds: NORDIC, published },
    );
  });

  // gb-evroam publishes listings it does not assign as UNKNOWN itself, and
  // `data/registry.json` still carries the `statusPolicy` mark of an older
  // rewrite on them. The merge must not carry that mark over: it would read
  // as an upstream ACTIVE the feed never published.
  it("does not carry a stale status policy mark onto a listing the connector publishes UNKNOWN", async () => {
    const swedish = (await swedishListings("SE*AAA", "DK*MON")).map((record) =>
      record.countryCode === "DK" ? { ...record, status: "UNKNOWN" as const } : record,
    );
    const connectors: Record<string, () => RegistryConnector> = {
      "dk-fstyr": connectorReturning([assignedThisRun("dk-fstyr", "DK", "BBB")]),
      "se-energimyndigheten": connectorReturning(swedish),
    };
    await withWorkspace(
      async ({ build }) => {
        const { records } = await build({
          createConnector: (source) => connectors[source.id]!(),
        });

        const listing = records.find((record) => record.source.sourceValue === "DK*MON");
        expect(listing?.status).toBe("UNKNOWN");
        expect(listing?.metadata).not.toHaveProperty("statusPolicy");
        expect(listing?.source.observation).not.toHaveProperty("status");
      },
      {
        sourceIds: NORDIC,
        published: [sampleRecord("dk-fstyr", "DK", "BBB"), ...rewrittenDkListings(swedish)],
      },
    );
  });

  // The same stale mark on a listing carried from the publication, because
  // its source was not rebuilt or failed: the mark alone does not say the
  // register published ACTIVE, so no upstream status may be written from it.
  it.each([
    { case: "another source only is rebuilt", options: { sourceId: "dk-fstyr" } },
    {
      case: "its source fails to fetch",
      options: {
        fetchErrors: { "se-energimyndigheten": "HTTP 503 while fetching https://example.test/" },
      },
    },
  ])(
    "never writes an inferred upstream status onto a carried listing when $case",
    async ({ options }) => {
      const swedish = (await swedishListings("SE*AAA", "DK*MON")).map((record) =>
        record.countryCode === "DK" ? { ...record, status: "UNKNOWN" as const } : record,
      );
      const connectors: Record<string, () => RegistryConnector> = {
        "dk-fstyr": connectorReturning([assignedThisRun("dk-fstyr", "DK", "BBB")]),
        "se-energimyndigheten": connectorReturning(swedish),
      };
      await withWorkspace(
        async ({ build }) => {
          const { records } = await build({
            ...options,
            createConnector: (source) => connectors[source.id]!(),
          });

          const listing = records.find((record) => record.source.sourceValue === "DK*MON");
          expect(listing?.status).toBe("UNKNOWN");
          expect(listing?.source.observation).not.toHaveProperty("status");
        },
        {
          sourceIds: NORDIC,
          published: [sampleRecord("dk-fstyr", "DK", "BBB"), ...rewrittenDkListings(swedish)],
        },
      );
    },
  );

  it("keeps the upstream status a carried listing already records", async () => {
    const swedish = await swedishListings("SE*AAA", "DK*MON");
    const recorded = rewrittenDkListings(swedish).map((record) =>
      record.countryCode === "DK"
        ? {
            ...record,
            source: {
              ...record.source,
              observation: { ...record.source.observation!, status: "ACTIVE" as const },
            },
          }
        : record,
    );
    const connectors: Record<string, () => RegistryConnector> = {
      "dk-fstyr": connectorReturning([assignedThisRun("dk-fstyr", "DK", "BBB")]),
    };
    await withWorkspace(
      async ({ build }) => {
        const { records } = await build({
          sourceId: "dk-fstyr",
          createConnector: (source) => connectors[source.id]!(),
        });

        const listing = records.find((record) => record.source.sourceValue === "DK*MON");
        expect(listing?.status).toBe("UNKNOWN");
        expect(listing?.source.observation?.status).toBe("ACTIVE");
        expect(listing?.metadata.statusPolicy).toBe(
          "unknown-non-official-country-with-official-idro",
        );
      },
      { sourceIds: NORDIC, published: [sampleRecord("dk-fstyr", "DK", "BBB"), ...recorded] },
    );
  });

  it("does not trip the safety thresholds over published records carrying issuing blocks", async () => {
    const published = {
      ...sampleRecord("fr-afirev", "FR", "AAA"),
      issuing: { country: "FR", confirmation: "NOT_FOUND" as const, confirmedBy: [] },
    };
    await withWorkspace(
      async ({ build }) => {
        const result = await build({ sourceId: "fr-afirev" });

        expect(result.results.find((entry) => entry.sourceId === "fr-afirev")?.errors).toEqual([]);
      },
      { published: [published, sampleRecord("dk-fstyr", "DK", "BBB")] },
    );
  });
});

describe("buildRegistry discrepancy report", () => {
  const NORDIC = ["dk-fstyr", "se-energimyndigheten"];
  const LATER = "2026-06-16T00:00:00.000Z";

  const duplicateWarning = (code: string, value: string): ValidationIssue => ({
    severity: "warning",
    code,
    message: `Duplicate identifier ${value} for CPO.`,
  });

  // One duplicate per register, reported by duplicatesOf as
  // ["dk-fstyr", "FSTYR_DUPLICATE_IDENTIFIER"] and
  // ["se-energimyndigheten", "ENERGIMYNDIGHETEN_DUPLICATE_IDENTIFIER"].
  const DUPLICATE_WARNINGS = {
    dk: [duplicateWarning("FSTYR_DUPLICATE_IDENTIFIER", "DK*BBB")],
    se: [duplicateWarning("ENERGIMYNDIGHETEN_DUPLICATE_IDENTIFIER", "SE*AAA")],
  };

  // dk-fstyr assigns DK*BBB; the Swedish register also lists DK*BBB and DK*MON.
  async function nordicConnectors(
    options: { dk?: ValidationIssue[]; se?: ValidationIssue[]; dkErrors?: ValidationIssue[] } = {},
  ) {
    const swedish = await swedishListings("SE*AAA", "SE*BBB", "SE*CCC", "DK*BBB", "DK*MON");
    const connectors: Record<string, () => RegistryConnector> = {
      "dk-fstyr": connectorReturning(
        [assignedThisRun("dk-fstyr", "DK", "BBB")],
        options.dkErrors,
        options.dk,
      ),
      "se-energimyndigheten": connectorReturning(swedish, [], options.se),
    };
    return (source: SourceDefinition) => connectors[source.id]!();
  }

  const duplicatesOf = (report: DiscrepancyReport) =>
    findingsOf(report)
      .filter((finding) => finding.category === "DUPLICATE_IDENTIFIER")
      .map((finding) => [finding.observedRegistryId, finding.evidence[0]?.code]);

  it.each([{ case: "a full build" }, { case: "a single-source build", sourceId: "fr-afirev" }])(
    "writes the report on $case",
    async ({ sourceId }) => {
      await withWorkspace(async ({ build, outputDir }) => {
        // Each register answers with its own identifier, so a full build passes
        // registry validation.
        const own: Record<string, NormalizedRegistryRecord> = {
          "fr-afirev": assignedThisRun("fr-afirev", "FR", "AAA"),
          "dk-fstyr": assignedThisRun("dk-fstyr", "DK", "BBB"),
        };
        await build({
          ...(sourceId ? { sourceId } : {}),
          createConnector: (source) => connectorReturning([own[source.id]!])(),
        });

        const report = await readDiscrepancies(outputDir);
        expect(report.generatedAt).toBe(GENERATED_AT);
        expect(report.summary.totalFindings).toBe(findingsOf(report).length);
      });
    },
  );

  it("gives a partial build the report of a full build", async () => {
    const createConnector = await nordicConnectors(DUPLICATE_WARNINGS);
    await withWorkspace(
      async ({ build, outputDir, publishOutput }) => {
        await build({ createConnector });
        const full = await readDiscrepancies(outputDir);
        await publishOutput();
        await build({ createConnector, sourceId: "se-energimyndigheten", generatedAt: LATER });
        const partial = await readDiscrepancies(outputDir);

        expect(findingsOf(full).map((finding) => finding.category)).toContain(
          "NOT_FOUND_IN_ISSUING_REGISTER",
        );
        expect(duplicatesOf(full)).toEqual([
          ["dk-fstyr", "FSTYR_DUPLICATE_IDENTIFIER"],
          ["se-energimyndigheten", "ENERGIMYNDIGHETEN_DUPLICATE_IDENTIFIER"],
        ]);
        expect(partial.generatedAt).toBe(LATER);
        expect({ ...partial, generatedAt: GENERATED_AT }).toEqual(full);
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  it("keeps the duplicate findings of a source that failed, not of one rebuilt", async () => {
    const warned = await nordicConnectors(DUPLICATE_WARNINGS);
    await withWorkspace(
      async ({ build, outputDir, publishOutput }) => {
        await build({ createConnector: warned });
        await publishOutput();
        await build({
          createConnector: await nordicConnectors({}),
          fetchErrors: { "dk-fstyr": "HTTP 503 while fetching https://example.test/" },
        });

        expect(duplicatesOf(await readDiscrepancies(outputDir))).toEqual([
          ["dk-fstyr", "FSTYR_DUPLICATE_IDENTIFIER"],
        ]);
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  // Disabling a source, or removing its descriptor, removes its data: its
  // duplicate findings must not be read back from the previous report forever.
  it.each([
    {
      case: "disabled",
      sourcesOf: (sources: SourceDefinition[]) =>
        sources.map((source) =>
          source.id === "dk-fstyr"
            ? { ...source, publication: { ...source.publication, enabled: false } }
            : source,
        ),
    },
    {
      case: "removed",
      sourcesOf: (sources: SourceDefinition[]) =>
        sources.filter((source) => source.id !== "dk-fstyr"),
    },
  ])("drops the duplicate findings of a source $case since", async ({ sourcesOf }) => {
    const createConnector = await nordicConnectors(DUPLICATE_WARNINGS);
    await withWorkspace(
      async ({ build, outputDir, publishOutput, sources }) => {
        await build({ createConnector });
        expect(duplicatesOf(await readDiscrepancies(outputDir))).toContainEqual([
          "dk-fstyr",
          "FSTYR_DUPLICATE_IDENTIFIER",
        ]);
        await publishOutput();
        await build({ createConnector, sources: sourcesOf(sources) });

        expect(duplicatesOf(await readDiscrepancies(outputDir))).toEqual([
          ["se-energimyndigheten", "ENERGIMYNDIGHETEN_DUPLICATE_IDENTIFIER"],
        ]);
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  // dk-fstyr publishes DK*X!X, which is not an eMI3 identifier, and a row its
  // connector could not read at all.
  const MALFORMED_RECORD = "dk-fstyr:DK:X!X:CPO";
  const UNREADABLE_ROW = "DK-??";
  async function malformedConnectors(options: { dkMalformed: boolean }) {
    const swedish = await swedishListings("SE*AAA", "SE*BBB", "SE*CCC", "DK*BBB", "DK*MON");
    const dk = [assignedThisRun("dk-fstyr", "DK", "BBB")];
    const connectors: Record<string, () => RegistryConnector> = {
      "dk-fstyr": options.dkMalformed
        ? connectorReturning(
            [...dk, assignedThisRun("dk-fstyr", "DK", "X!X")],
            [],
            [
              {
                severity: "warning",
                code: "FSTYR_INVALID_IDENTIFIER",
                message: `Unreadable identifier ${UNREADABLE_ROW}.`,
                rejectedIdentifier: UNREADABLE_ROW,
              },
            ],
          )
        : connectorReturning(dk),
      "se-energimyndigheten": connectorReturning(swedish),
    };
    return (source: SourceDefinition) => connectors[source.id]!();
  }
  const malformedOf = (report: DiscrepancyReport) =>
    findingsOf(report)
      .filter((finding) => finding.category === "MALFORMED_IDENTIFIER")
      .map((finding) => finding.evidence[0]?.recordKey ?? finding.evidence[0]?.sourceValue ?? "")
      .toSorted();
  // Each history entry as `<record key or row value> <last detected at>`.
  const historyOf = async (outputDir: string) => {
    const history = JSON.parse(
      await readFile(join(outputDir, "registry-invalid.json"), "utf8"),
    ) as InvalidRegistryHistory;
    return [
      ...history.records.map((entry) => `${entry.record.key} ${entry.lastDetectedAt}`),
      ...history.rows.map((entry) => `${entry.sourceValue} ${entry.lastDetectedAt}`),
    ].toSorted();
  };

  it("reports only the malformed identifiers a source still publishes, the history keeping the others", async () => {
    await withWorkspace(
      async ({ build, outputDir, publishOutput }) => {
        await build({ createConnector: await malformedConnectors({ dkMalformed: true }) });
        expect(malformedOf(await readDiscrepancies(outputDir))).toEqual(
          [MALFORMED_RECORD, UNREADABLE_ROW].toSorted(),
        );
        await publishOutput();
        await build({
          createConnector: await malformedConnectors({ dkMalformed: false }),
          generatedAt: LATER,
        });

        expect(malformedOf(await readDiscrepancies(outputDir))).toEqual([]);
        expect(await historyOf(outputDir)).toEqual(
          [`${MALFORMED_RECORD} ${GENERATED_AT}`, `${UNREADABLE_ROW} ${GENERATED_AT}`].toSorted(),
        );
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  it("gives a partial build the malformed findings of a full build", async () => {
    const LATEST = "2026-06-17T00:00:00.000Z";
    const NEXT = "2026-06-18T00:00:00.000Z";
    await withWorkspace(
      async ({ build, outputDir, publishOutput }) => {
        const malformed = await malformedConnectors({ dkMalformed: true });
        const corrected = await malformedConnectors({ dkMalformed: false });
        await build({ createConnector: malformed });
        const full = malformedOf(await readDiscrepancies(outputDir));
        await publishOutput();
        // dk-fstyr is carried: it keeps what it was last published with.
        await build({
          createConnector: malformed,
          sourceId: "se-energimyndigheten",
          generatedAt: LATER,
        });
        expect(malformedOf(await readDiscrepancies(outputDir))).toEqual(full);
        await publishOutput();
        // dk-fstyr corrects both values, then is carried again.
        await build({ createConnector: corrected, generatedAt: LATEST });
        expect(malformedOf(await readDiscrepancies(outputDir))).toEqual([]);
        await publishOutput();
        await build({
          createConnector: corrected,
          sourceId: "se-energimyndigheten",
          generatedAt: NEXT,
        });

        expect(full).toEqual([MALFORMED_RECORD, UNREADABLE_ROW].toSorted());
        expect(malformedOf(await readDiscrepancies(outputDir))).toEqual([]);
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  it("keeps the malformed findings of a source that failed", async () => {
    await withWorkspace(
      async ({ build, outputDir, publishOutput }) => {
        await build({ createConnector: await malformedConnectors({ dkMalformed: true }) });
        await publishOutput();
        await build({
          createConnector: await malformedConnectors({ dkMalformed: false }),
          fetchErrors: { "dk-fstyr": "HTTP 503 while fetching https://example.test/" },
          generatedAt: LATER,
        });

        expect(malformedOf(await readDiscrepancies(outputDir))).toEqual(
          [MALFORMED_RECORD, UNREADABLE_ROW].toSorted(),
        );
      },
      { sourceIds: NORDIC, published: [] },
    );
  });

  // #31 reference scenario 4, stale variant: the issuing register answered but
  // its run was not ingested, so a tombstone or an absence proves nothing.
  it("reports an issuing register answering but not ingested as unverifiable only", async () => {
    const removed = removedDkRecord();
    const createConnector = await nordicConnectors({
      dkErrors: [{ severity: "error", code: "MASS_CHANGE", message: "1 of 1 changed." }],
    });
    await withWorkspace(
      async ({ build, outputDir }) => {
        const { results } = await build({ createConnector });

        const dk = results.find((result) => result.sourceId === "dk-fstyr");
        expect(dk?.stale).toBe(true);
        expect(dk?.lastSuccessfulRetrieval).toBe(dk?.retrievedAt);
        const findings = findingsOf(await readDiscrepancies(outputDir)).filter(
          (finding) => finding.issuingRegistryId === "dk-fstyr",
        );
        expect(new Set(findings.map((finding) => finding.category))).toEqual(
          new Set(["ISSUING_REGISTER_UNVERIFIABLE", "SOURCE_STALE"]),
        );
        const unverifiable = findings.filter(
          (finding) => finding.category === "ISSUING_REGISTER_UNVERIFIABLE",
        );
        expect(unverifiable.map((finding) => finding.reason)).toEqual(
          unverifiable.map(() => "SOURCE_STALE"),
        );
        expect(
          unverifiable.map((finding) => finding.identifier?.eMobilityId ?? "").toSorted(),
        ).toEqual(["DKMON", "DKOLD"]);
      },
      { sourceIds: NORDIC, published: [sampleRecord("dk-fstyr", "DK", "BBB"), removed] },
    );
  });

  // #31 reference scenario 4: an unreachable issuing register must not yield a
  // removal or a not-found.
  it("reports a failing issuing register as unverifiable only", async () => {
    const removed = removedDkRecord();
    await withWorkspace(
      async ({ build, outputDir }) => {
        await build({
          createConnector: await nordicConnectors({}),
          fetchErrors: { "dk-fstyr": "HTTP 503 while fetching https://example.test/" },
        });

        const findings = findingsOf(await readDiscrepancies(outputDir)).filter(
          (finding) => finding.issuingRegistryId === "dk-fstyr",
        );
        const categories = findings.map((finding) => finding.category);
        expect(categories).toContain("SOURCE_UNAVAILABLE");
        expect(categories).not.toContain("REMOVED_FROM_ISSUING_REGISTER");
        expect(categories).not.toContain("NOT_FOUND_IN_ISSUING_REGISTER");
        expect(
          findings
            .filter((finding) => finding.category === "ISSUING_REGISTER_UNVERIFIABLE")
            .map((finding) => finding.identifier?.eMobilityId ?? "")
            .toSorted(),
        ).toEqual(["DKMON", "DKOLD"]);
      },
      { sourceIds: NORDIC, published: [sampleRecord("dk-fstyr", "DK", "BBB"), removed] },
    );
  });
});

const GENERATED_AT = "2026-06-15T00:00:00.000Z";
const PREVIOUS_RETRIEVAL = "2026-06-14T00:00:00.000Z";

/**
 * Runs the assertions against a throwaway data directory holding two published
 * sources, and hands them a `build` that only needs what the case varies.
 */
async function withWorkspace(
  assertions: (workspace: {
    sources: SourceDefinition[];
    outputDir: string;
    build: (
      overrides?: BuildOptions & { sources?: SourceDefinition[] },
    ) => ReturnType<typeof buildRegistry>;
    /** Makes the last build's datasets the published ones the next build reads. */
    publishOutput: () => Promise<void>;
  }) => Promise<void>,
  setup: {
    sourceIds?: string[];
    published?: NormalizedRegistryRecord[];
    /** Published health per source, over the current default; `null` publishes none. */
    health?: Record<string, Partial<PublishedSourceHealth> | null>;
  } = {},
) {
  const dataDir = await mkdtemp(join(tmpdir(), "open-idro-build-data-"));
  const outputDir = await mkdtemp(join(tmpdir(), "open-idro-build-out-"));
  try {
    const sources = await Promise.all(
      (setup.sourceIds ?? ["fr-afirev", "dk-fstyr"]).map((id) => loadSourceDefinition(id)),
    );
    await writeWorkspace(
      dataDir,
      sources,
      setup.published ?? [
        sampleRecord("fr-afirev", "FR", "AAA"),
        sampleRecord("dk-fstyr", "DK", "BBB"),
      ],
      setup.health,
    );
    const publishOutput = async () => {
      await mkdir(join(dataDir, "reports"), { recursive: true });
      for (const file of [
        "registry.json",
        "sources.json",
        "registry-invalid.json",
        join("reports", "discrepancies.json"),
      ]) {
        await copyFile(join(outputDir, file), join(dataDir, file));
      }
    };
    const build = ({
      sources: override,
      ...options
    }: BuildOptions & { sources?: SourceDefinition[] } = {}) =>
      buildRegistry(override ?? sources, {
        dataDir,
        outputDir,
        generatedAt: GENERATED_AT,
        // Connectors set the observation block; the published records predate it.
        createConnector: connectorReturning([
          withObservationBlock(sampleRecord("fr-afirev", "FR", "AAA"), {
            kind: "ASSIGNMENT",
            observingJurisdiction: "FR",
          }),
        ]),
        ...options,
      });
    await assertions({ sources, outputDir, build, publishOutput });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(outputDir, { recursive: true, force: true });
  }
}

async function writeWorkspace(
  dataDir: string,
  sources: SourceDefinition[],
  published: NormalizedRegistryRecord[],
  health: Record<string, Partial<PublishedSourceHealth> | null> = {},
) {
  await writeFile(join(dataDir, "registry.json"), JSON.stringify(published));
  await writeFile(
    join(dataDir, "sources.json"),
    JSON.stringify(
      sources
        .filter((source) => health[source.id] !== null)
        .map((source) => ({
          id: source.id,
          health: {
            stale: false,
            recordCount: 1,
            lastAttemptedRetrieval: PREVIOUS_RETRIEVAL,
            lastSuccessfulRetrieval: PREVIOUS_RETRIEVAL,
            checksum: "previous-checksum",
            freshness: "current",
            latestErrorSummary: null,
            ...health[source.id],
          },
        })),
    ),
  );
  for (const source of sources) {
    const dir = join(dataDir, "raw", source.id, "current");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "body.json"), "{}");
    await writeFile(
      join(dir, "metadata.json"),
      JSON.stringify({
        sourceId: source.id,
        contentType: "application/json",
        finalUrl: "https://example.test/",
        httpStatus: 200,
        retrievedAt: GENERATED_AT,
        etag: null,
        lastModified: null,
        checksum: "snapshot-checksum",
      }),
    );
  }
}

async function readHealth(outputDir: string, sourceId: string) {
  const summaries = JSON.parse(await readFile(join(outputDir, "sources.json"), "utf8")) as {
    id: string;
    health: Record<string, unknown>;
  }[];
  return summaries.find((summary) => summary.id === sourceId)?.health;
}

function connectorReturning(
  records: NormalizedRegistryRecord[],
  errors: ValidationIssue[] = [],
  warnings: ValidationIssue[] = [],
): () => RegistryConnector {
  return () => ({
    sourceId: "stub",
    fetch: async () => {
      throw new Error("not used by the build");
    },
    parse: async () => ({ records: [], warnings: [], errors: [] }),
    normalize: async () => ({ records, warnings, errors }),
  });
}

async function readDiscrepancies(outputDir: string) {
  return JSON.parse(
    await readFile(join(outputDir, "reports", "discrepancies.json"), "utf8"),
  ) as DiscrepancyReport;
}

function findingsOf(report: DiscrepancyReport) {
  return report.countries.flatMap((country) => country.pairs.flatMap((pair) => pair.findings));
}

/** An assignment the issuing register listed in this run's retrieval. */
function assignedThisRun(registryId: string, countryCode: string, partyId: string) {
  const record = withObservationBlock(sampleRecord(registryId, countryCode, partyId), {
    kind: "ASSIGNMENT",
    observingJurisdiction: countryCode,
  });
  return {
    ...record,
    source: { ...record.source, lastSeenAt: GENERATED_AT, retrievedAt: GENERATED_AT },
  };
}

/** A DK*OLD tombstone: dk-fstyr stopped listing it before this run. */
function removedDkRecord(): NormalizedRegistryRecord {
  const record = sampleRecord("dk-fstyr", "DK", "OLD");
  return {
    ...record,
    status: "INACTIVE",
    metadata: {
      inactiveSince: PREVIOUS_RETRIEVAL,
      inactiveReason: "missing-from-official-source",
    },
    source: { ...record.source, lastSeenAt: "2026-06-01T00:00:00.000Z" },
  };
}

/**
 * The DK listings as `data/registry.json` publishes the ones the status
 * policy rewrote before `source.observation.status` existed: UNKNOWN with
 * `metadata.statusPolicy` only.
 */
function rewrittenDkListings(records: NormalizedRegistryRecord[]) {
  return records.map((record) =>
    record.countryCode === "DK"
      ? {
          ...record,
          status: "UNKNOWN" as const,
          metadata: {
            ...record.metadata,
            statusPolicy: "unknown-non-official-country-with-official-idro",
          },
        }
      : record,
  );
}

async function swedishListings(...sourceValues: string[]) {
  const sweden = await loadSourceDefinition("se-energimyndigheten");
  const normalized = await new EnergimyndighetenConnector().normalize({
    source: sweden,
    retrievedAt: GENERATED_AT,
    records: sourceValues.map((sourceValue) => ({
      sourceValue,
      organizationName: "Example",
      role: "CPO",
      sourceUrl: "https://example.test/",
    })),
  });
  return normalized.records;
}

function issuingOf(records: NormalizedRegistryRecord[], key: string) {
  return records.find((record) => identifierRoleKey(record) === key)?.issuing;
}

function issuingByIdentifier(records: NormalizedRegistryRecord[]) {
  return Object.fromEntries(records.map((record) => [identifierRoleKey(record), record.issuing]));
}

function withObservationBlock(
  record: NormalizedRegistryRecord,
  observation: RegistryObservation,
): NormalizedRegistryRecord {
  return { ...record, source: { ...record.source, observation } };
}

function sampleRecord(
  registryId: string,
  countryCode: string,
  partyId: string,
): NormalizedRegistryRecord {
  return {
    key: `${registryId}:${countryCode}:${partyId}:CPO`,
    countryCode,
    partyId,
    eMobilityId: `${countryCode}${partyId}`,
    role: "CPO",
    status: "ACTIVE",
    organization: { name: "Example", legalName: null, website: null },
    source: {
      registryId,
      official: true,
      sourceRecordId: `${countryCode}${partyId}`,
      sourceUrl: "https://example.test/",
      sourceValue: `${countryCode}${partyId}`,
      firstSeenAt: PREVIOUS_RETRIEVAL,
      lastSeenAt: PREVIOUS_RETRIEVAL,
      retrievedAt: PREVIOUS_RETRIEVAL,
    },
    metadata: {},
  };
}
