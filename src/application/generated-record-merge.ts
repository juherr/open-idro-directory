import { observationOf } from "../domain/registry-observation.js";
import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import { isAuthoritative, type SourceDefinition } from "../domain/source-definition.js";

const INACTIVE_REASON = "missing-from-official-source";

export function mergeGeneratedRecords(
  source: SourceDefinition,
  previous: NormalizedRegistryRecord[],
  current: NormalizedRegistryRecord[],
  retrievedAt: string,
) {
  if (!isAuthoritative(source)) return current;

  const previousByKey = new Map(previous.map((record) => [record.key, record]));
  const currentKeys = new Set(current.map((record) => record.key));
  const records = current.map((record) => {
    const previousRecord = previousByKey.get(record.key);
    if (!previousRecord) return record;

    // The connector's status is raw upstream and the status policy marks it
    // again on every build: a carried `statusPolicy` would read as an
    // upstream ACTIVE the register may never have published.
    const { inactiveSince, inactiveReason, statusPolicy, ...metadata } = previousRecord.metadata;
    void inactiveSince;
    void inactiveReason;
    void statusPolicy;

    return {
      ...record,
      source: {
        ...record.source,
        firstSeenAt: previousRecord.source.firstSeenAt,
        lastSeenAt: record.source.lastSeenAt,
        retrievedAt,
      },
      metadata: {
        ...metadata,
        ...record.metadata,
      },
    };
  });

  for (const previousRecord of previous) {
    if (currentKeys.has(previousRecord.key)) continue;
    // The register never assigned a listing, so one it stopped listing is
    // gone, not missing from the official source.
    if (observationOf(previousRecord, source).kind === "CROSS_REGISTER_LISTING") continue;

    records.push({
      ...previousRecord,
      status: "INACTIVE" as const,
      source: {
        ...previousRecord.source,
        retrievedAt,
      },
      metadata: {
        ...previousRecord.metadata,
        inactiveSince:
          typeof previousRecord.metadata.inactiveSince === "string"
            ? previousRecord.metadata.inactiveSince
            : retrievedAt,
        inactiveReason: INACTIVE_REASON,
      },
    });
  }

  return records;
}
