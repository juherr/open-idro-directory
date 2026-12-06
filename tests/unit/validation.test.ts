import { describe, expect, it } from "vitest";
import { filterSourcePresentRecords } from "../../src/application/build-registry.js";
import { checkSafetyThresholds } from "../../src/validation/safety-thresholds.js";
import { validateRegistry } from "../../src/validation/registry-validator.js";
import { loadSourceDefinition } from "../../src/infrastructure/filesystem/source-loader.js";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";

describe("validation", () => {
  it("detects duplicate stable keys", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const record = sampleRecord();
    const issues = validateRegistry([record, record], [source]);

    expect(issues.some((issue) => issue.code === "DUPLICATE_KEY")).toBe(true);
  });

  it("rejects suspicious mass deletion", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const previous = ["A", "B", "C", "D", "E", "F", "G", "H"].map((partyId) =>
      sampleRecord(partyId),
    );
    const current = [sampleRecord("A")];
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_DELETION")).toBe(true);
    expect(issues[0]?.message).toContain("deletion safety threshold exceeded");
    expect(issues[0]?.message).toContain("Allowed up to");
  });

  it("flags parse errors strictly above the source's ratio, and only then", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const limit = source.publication.safety.maxParseErrorRatio;
    // 1 error in 1 / limit rows sits exactly at the limit.
    const atLimitRows = Math.round(1 / limit);
    const current = Array.from({ length: atLimitRows - 1 }, (_, index) =>
      sampleRecord(`A${String(index).padStart(2, "0")}`),
    );
    const flagged = (records: NormalizedRegistryRecord[], errors: number) =>
      checkSafetyThresholds(source, records, records, errors, '{"data":[]}').some(
        (issue) => issue.code === "PARSE_ERROR_THRESHOLD",
      );

    expect(flagged([], 0)).toBe(false);
    expect(flagged(current, 1)).toBe(false);
    expect(flagged(current.slice(1), 1)).toBe(true);
    expect(flagged([], 1)).toBe(true);
  });

  it("allows small absolute deletions even when the ratio is high", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const previous = [sampleRecord("A"), sampleRecord("B"), sampleRecord("C")];
    const current = [sampleRecord("A")];
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_DELETION")).toBe(false);
  });

  it("excludes accepted deletion keys from deletion safety comparisons", async () => {
    const source = {
      ...(await loadSourceDefinition("fr-afirev")),
      safety: {
        maxDeletionRatio: 0.2,
        maxDeletionCount: 5,
        maxChangeRatio: 0.5,
        maxParseErrorRatio: 0.05,
        acceptedDeletionKeys: ["fr-afirev:FR:B:CPO", "fr-afirev:FR:C:CPO"],
      },
    };
    const previous = [sampleRecord("A"), sampleRecord("B"), sampleRecord("C")];
    const current = [sampleRecord("A")];
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_DELETION")).toBe(false);
  });

  it("excludes retained tombstones from deletion safety comparisons", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const previous = [
      sampleRecord("A"),
      sampleRecord("B", "fr-afirev", "FR", {
        status: "INACTIVE",
        lastSeenAt: "2026-06-13T00:00:00.000Z",
        retrievedAt: "2026-06-14T00:00:00.000Z",
        metadata: {
          inactiveSince: "2026-06-14T00:00:00.000Z",
          inactiveReason: "missing-from-official-source",
        },
      }),
    ];
    const current = [sampleRecord("A")];

    const issues = checkSafetyThresholds(
      source,
      filterSourcePresentRecords(previous),
      current,
      0,
      '{"data":[]}',
    );

    expect(issues.some((issue) => issue.code === "MASS_DELETION")).toBe(false);
  });

  // `sourceUrl` is copied from our own source descriptor, so moving a registry
  // to a new address rewrites every record at once. That is a configuration
  // change, not upstream drift, and must not trip the change guard.
  it("ignores source URL rewrites in change safety comparisons", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const previous = ["A", "B", "C", "D"].map((partyId) => sampleRecord(partyId));
    const current = previous.map((record) => ({
      ...record,
      source: { ...record.source, sourceUrl: "https://afirev.fr/annuaire/" },
    }));
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_CHANGE")).toBe(false);
  });

  // The issuing block is recomputed on every build from every source, so a
  // published record carrying one says nothing about the upstream register.
  it("ignores the issuing block in change safety comparisons", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const current = ["A", "B", "C", "D"].map((partyId) => sampleRecord(partyId));
    const previous = current.map((record) => ({
      ...record,
      issuing: { country: "FR", confirmation: "CONFIRMED" as const, confirmedBy: ["fr-afirev"] },
    }));
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_CHANGE")).toBe(false);
  });

  it("ignores a newer confirmation date or health in change safety comparisons", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const confirmed = (confirmedAt: string, confirmingHealth: "CURRENT" | "STALE") =>
      ["A", "B", "C", "D"].map((partyId) => ({
        ...sampleRecord(partyId),
        issuing: {
          country: "FR",
          confirmation: "CONFIRMED" as const,
          confirmedBy: ["fr-afirev"],
          confirmedAt,
          confirmingHealth,
        },
      }));
    const issues = checkSafetyThresholds(
      source,
      confirmed("2026-06-08T00:00:00.000Z", "STALE"),
      confirmed("2026-06-15T00:00:00.000Z", "CURRENT"),
      0,
      '{"data":[]}',
    );

    expect(issues.some((issue) => issue.code === "MASS_CHANGE")).toBe(false);
  });

  // The status policy publishes the Swedish register's ACTIVE DK listings as
  // UNKNOWN; the connector keeps writing ACTIVE. `data/registry.json` holds
  // such records without `source.observation.status`, from before it existed.
  describe("on listings the status policy rewrote", () => {
    const listing = { kind: "CROSS_REGISTER_LISTING" as const, observingJurisdiction: "SE" };
    const listings = ["AAA", "BBB", "CCC", "DDD"].map((partyId) => {
      const record = sampleRecord(partyId, "se-energimyndigheten", "DK");
      return { ...record, source: { ...record.source, official: false, observation: listing } };
    });
    const rewritten = (status?: "ACTIVE") =>
      listings.map((record) => ({
        ...record,
        status: "UNKNOWN" as const,
        source: { ...record.source, observation: { ...listing, ...(status && { status }) } },
        metadata: { statusPolicy: "unknown-non-official-country-with-official-idro" },
      }));

    it.each([
      { case: "before the upstream status existed", previous: rewritten() },
      { case: "with the upstream status", previous: rewritten("ACTIVE") },
    ])(
      "counts no change when the upstream data is unchanged, published $case",
      async ({ previous }) => {
        const source = await loadSourceDefinition("se-energimyndigheten");
        const issues = checkSafetyThresholds(source, previous, listings, 0, "<html></html>");

        expect(issues.filter((issue) => issue.code === "MASS_CHANGE")).toEqual([]);
      },
    );

    it("still counts an upstream status change as a change", async () => {
      const source = await loadSourceDefinition("se-energimyndigheten");
      const current = listings.map((record) => ({ ...record, status: "INACTIVE" as const }));
      const issues = checkSafetyThresholds(source, rewritten(), current, 0, "<html></html>");

      expect(issues.some((issue) => issue.code === "MASS_CHANGE")).toBe(true);
    });
  });

  it("still detects mass changes in upstream data", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const previous = ["A", "B", "C", "D"].map((partyId) => sampleRecord(partyId));
    const current = previous.map((record) => ({
      ...record,
      organization: { ...record.organization, name: "Renamed" },
    }));
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_CHANGE")).toBe(true);
  });

  it("counts a switch of observation kind as a change", async () => {
    const source = await loadSourceDefinition("fr-afirev");
    const previous = ["A", "B", "C", "D"].map((partyId) => {
      const record = sampleRecord(partyId);
      return {
        ...record,
        source: {
          ...record.source,
          observation: { kind: "ASSIGNMENT" as const, observingJurisdiction: "FR" },
        },
      };
    });
    const current = previous.map((record) => ({
      ...record,
      source: {
        ...record.source,
        observation: { kind: "CROSS_REGISTER_LISTING" as const, observingJurisdiction: "FR" },
      },
    }));
    const issues = checkSafetyThresholds(source, previous, current, 0, '{"data":[]}');

    expect(issues.some((issue) => issue.code === "MASS_CHANGE")).toBe(true);
  });

  it("allows HTML source pages when they are the expected registry format", async () => {
    const source = await loadSourceDefinition("dk-fstyr");
    const current = [sampleRecord("ABC", "dk-fstyr", "DK")];
    const issues = checkSafetyThresholds(
      source,
      [],
      current,
      0,
      "<html><body><table><tr><td>DK-ABC</td></tr></table></body></html>",
    );

    expect(issues.some((issue) => issue.code === "SOURCE_FALLBACK_PAGE")).toBe(false);
  });

  it("allows public pages with login markup in navigation", async () => {
    const source = await loadSourceDefinition("fi-traficom");
    const current = [sampleRecord("ABC", "fi-traficom", "FI")];
    const issues = checkSafetyThresholds(
      source,
      [],
      current,
      0,
      '<html><body><header id="login-header"></header><table><th>Issued CPO ID</th></table></body></html>',
    );

    expect(issues.some((issue) => issue.code === "SOURCE_FALLBACK_PAGE")).toBe(false);
  });

  it("rejects explicit access-control pages", async () => {
    const source = await loadSourceDefinition("dk-fstyr");
    const current = [sampleRecord("ABC", "dk-fstyr", "DK")];
    const issues = checkSafetyThresholds(
      source,
      [],
      current,
      0,
      "<html><body>Access denied</body></html>",
    );

    expect(issues.some((issue) => issue.code === "SOURCE_FALLBACK_PAGE")).toBe(true);
  });
});

function sampleRecord(
  partyId = "ABC",
  registryId = "fr-afirev",
  countryCode = "FR",
  overrides: Partial<NormalizedRegistryRecord> & {
    firstSeenAt?: string;
    lastSeenAt?: string;
    retrievedAt?: string;
  } = {},
): NormalizedRegistryRecord {
  return {
    key: `${registryId}:${countryCode}:${partyId}:CPO`,
    countryCode,
    partyId,
    eMobilityId: `${countryCode}${partyId}`,
    role: "CPO",
    status: overrides.status ?? "ACTIVE",
    organization: { name: "Example", legalName: null, website: null },
    source: {
      registryId,
      official: true,
      sourceRecordId: `${countryCode}${partyId}`,
      sourceUrl: "https://afirev.fr/prefixes/consulter-l-annuaire/",
      sourceValue: `${countryCode}${partyId}`,
      firstSeenAt: overrides.firstSeenAt ?? "2026-06-14T00:00:00.000Z",
      lastSeenAt: overrides.lastSeenAt ?? "2026-06-14T00:00:00.000Z",
      retrievedAt: overrides.retrievedAt ?? "2026-06-14T00:00:00.000Z",
    },
    metadata: overrides.metadata ?? {},
  };
}
