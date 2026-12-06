import { describe, expect, it } from "vitest";
import type { NormalizedRegistryRecord } from "../../src/domain/registry-record.js";
import {
  upstreamStatusOf,
  withInferredUpstreamStatus,
  withUpstreamStatus,
} from "../../src/domain/upstream-status.js";

const MARK = "unknown-non-official-country-with-official-idro";

describe("upstream status", () => {
  it("restores the upstream status a rewritten record records", () => {
    const rewritten = listing({ status: "UNKNOWN", upstream: "ACTIVE", mark: true });

    for (const restore of [withUpstreamStatus, withInferredUpstreamStatus]) {
      expect(restore(rewritten)).toEqual(listing({ status: "ACTIVE" }));
    }
  });

  // gb-evroam publishes listings UNKNOWN itself, and some still carry the mark
  // of an older rewrite: the mark alone does not prove an upstream ACTIVE.
  it("never infers an upstream status from a legacy mark when restoring a record", () => {
    const legacy = listing({ status: "UNKNOWN", mark: true });

    expect(withUpstreamStatus(legacy)).toBe(legacy);
  });

  it("drops a mark the policy could not have written, on a status it never rewrote", () => {
    expect(withUpstreamStatus(listing({ status: "ACTIVE", mark: true }))).toEqual(
      listing({ status: "ACTIVE" }),
    );
  });

  // Comparing a previous publication with a rebuild: a legacy rewrite must not
  // read as an upstream change.
  it("infers ACTIVE from a legacy mark for comparison only", () => {
    const legacy = listing({ status: "UNKNOWN", mark: true });

    expect(upstreamStatusOf(legacy)).toBe("ACTIVE");
    expect(withInferredUpstreamStatus(legacy)).toEqual(listing({ status: "ACTIVE" }));
  });

  it("returns a record without marks as is", () => {
    const record = listing({ status: "UNKNOWN" });

    expect(withUpstreamStatus(record)).toBe(record);
    expect(withInferredUpstreamStatus(record)).toBe(record);
  });
});

function listing({
  status,
  upstream,
  mark = false,
}: {
  status: NormalizedRegistryRecord["status"];
  upstream?: NormalizedRegistryRecord["status"];
  mark?: boolean;
}): NormalizedRegistryRecord {
  return {
    key: "se-energimyndigheten:DK:MON:CPO",
    countryCode: "DK",
    partyId: "MON",
    eMobilityId: "DKMON",
    role: "CPO",
    status,
    organization: { name: "Example", legalName: null, website: null },
    source: {
      registryId: "se-energimyndigheten",
      official: false,
      sourceRecordId: "DK*MON",
      sourceUrl: "https://example.com/register",
      sourceValue: "DK*MON",
      firstSeenAt: "2026-06-16T00:00:00.000Z",
      lastSeenAt: "2026-06-16T00:00:00.000Z",
      retrievedAt: "2026-06-16T00:00:00.000Z",
      observation: {
        kind: "CROSS_REGISTER_LISTING",
        observingJurisdiction: "SE",
        ...(upstream ? { status: upstream } : {}),
      },
    },
    metadata: mark ? { statusPolicy: MARK } : {},
  };
}
