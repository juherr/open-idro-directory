import type { NormalizedRegistryRecord, RegistryStatus } from "./registry-record.js";

/**
 * The status the register published for a record: `source.observation.status`
 * when the official status policy rewrote it. Records rewritten before that
 * field existed carry only `metadata.statusPolicy`, which the policy sets on
 * `ACTIVE` records alone, so their upstream status was `ACTIVE`.
 */
export function upstreamStatusOf(record: NormalizedRegistryRecord): RegistryStatus {
  const observed = record.source.observation?.status;
  if (observed) return observed;
  return record.metadata.statusPolicy !== undefined && record.status === "UNKNOWN"
    ? "ACTIVE"
    : record.status;
}

/**
 * The record as its register published it: upstream status restored, without
 * the `statusPolicy` mark nor `source.observation.status`. A record without
 * either mark is returned as is.
 */
export function withUpstreamStatus(record: NormalizedRegistryRecord): NormalizedRegistryRecord {
  const { observation } = record.source;
  if (record.metadata.statusPolicy === undefined && observation?.status === undefined) {
    return record;
  }
  const { statusPolicy, ...metadata } = record.metadata;
  void statusPolicy;
  return {
    ...record,
    status: upstreamStatusOf(record),
    source: observation
      ? { ...record.source, observation: withoutStatus(observation) }
      : record.source,
    metadata,
  };
}

/** The observation block without the upstream status the policy recorded. */
export function withoutStatus<T extends { status?: unknown }>(observation: T): Omit<T, "status"> {
  const { status, ...rest } = observation;
  void status;
  return rest;
}
