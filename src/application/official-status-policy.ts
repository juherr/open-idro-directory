import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import { withUpstreamStatus } from "../domain/upstream-status.js";

/**
 * Publishes an `ACTIVE` non-official record of a country with official
 * records as `UNKNOWN`: the observing register cannot speak for the issuer.
 * The upstream status is kept in `source.observation.status`. Idempotent: a
 * record still carrying the marks of an earlier rewrite (published, or
 * carried forward by the merge) gets its recorded upstream status back first.
 * A rewrite older than that field is left as is: its upstream status is only
 * inferred, and an inferred status is never written.
 */
export function applyOfficialStatusPolicy(records: NormalizedRegistryRecord[]) {
  const countriesWithOfficialRecords = new Set(
    records.filter((record) => record.source.official).map((record) => record.countryCode),
  );

  return records.map((published) => {
    const record = withUpstreamStatus(published);
    if (
      record.status !== "ACTIVE" ||
      record.source.official ||
      !countriesWithOfficialRecords.has(record.countryCode)
    ) {
      return record;
    }

    const { observation } = record.source;
    return {
      ...record,
      status: "UNKNOWN" as const,
      // Every connector writes the block; a record without one keeps the
      // `statusPolicy` mark alone and stays UNKNOWN until its source
      // re-ingests it.
      source: observation
        ? { ...record.source, observation: { ...observation, status: record.status } }
        : record.source,
      metadata: {
        ...record.metadata,
        statusPolicy: "unknown-non-official-country-with-official-idro",
      },
    };
  });
}
