import type { NormalizedRegistryRecord, RegistryStatus } from "./registry-record.js";

/**
 * The status the register published for a record, for comparisons only:
 * `source.observation.status` when the official status policy rewrote it.
 * Records rewritten before that field existed carry only
 * `metadata.statusPolicy`, which the policy sets on `ACTIVE` records alone,
 * so their upstream status is read as `ACTIVE`. That inference is not proof
 * (a stale mark can sit on a listing published `UNKNOWN`): never persist it.
 */
export function upstreamStatusOf(record: NormalizedRegistryRecord): RegistryStatus {
  const observed = record.source.observation?.status;
  if (observed) return observed;
  return isLegacyRewrite(record) ? "ACTIVE" : record.status;
}

/**
 * The record as its register published it, for the status policy to rewrite
 * again: the recorded upstream status restored, without the `statusPolicy`
 * mark nor `source.observation.status`. A legacy rewrite (mark on `UNKNOWN`,
 * no recorded status) is returned as is: its upstream status is unknown, and
 * its next ingest drops the mark. A record without either mark is returned
 * as is.
 */
export function withUpstreamStatus(record: NormalizedRegistryRecord): NormalizedRegistryRecord {
  if (isLegacyRewrite(record)) return record;
  return restored(record, record.source.observation?.status ?? record.status);
}

/**
 * The record as its register published it, for comparing a publication with
 * a rebuild: like `withUpstreamStatus`, but a legacy rewrite reads as
 * `ACTIVE` (see `upstreamStatusOf`). Never persist its result.
 */
export function withInferredUpstreamStatus(
  record: NormalizedRegistryRecord,
): NormalizedRegistryRecord {
  return restored(record, upstreamStatusOf(record));
}

/** The observation block without the upstream status the policy recorded. */
export function withoutStatus<T extends { status?: unknown }>(observation: T): Omit<T, "status"> {
  const { status, ...rest } = observation;
  void status;
  return rest;
}

function isLegacyRewrite(record: NormalizedRegistryRecord) {
  return (
    record.metadata.statusPolicy !== undefined &&
    record.source.observation?.status === undefined &&
    record.status === "UNKNOWN"
  );
}

function restored(record: NormalizedRegistryRecord, status: RegistryStatus) {
  const { observation } = record.source;
  if (record.metadata.statusPolicy === undefined && observation?.status === undefined) {
    return record;
  }
  const { statusPolicy, ...metadata } = record.metadata;
  void statusPolicy;
  return {
    ...record,
    status,
    source: observation
      ? { ...record.source, observation: withoutStatus(observation) }
      : record.source,
    metadata,
  };
}
