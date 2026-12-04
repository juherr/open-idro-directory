import { z } from "zod";
import {
  authorityLevelSchema,
  identifierObservationSchema,
  observationTypeSchema,
  type IdentifierObservation,
} from "../domain/identifier-observation.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import type { ObservationCollection } from "./observation-collection.js";

/** The file name of the snapshot under `<dataDir>/reports/`. */
export const NON_IDRR_OBSERVATIONS_FILE = "non-idrr-observations.json";

export const snapshotObservationSchema = identifierObservationSchema.extend({
  /**
   * True when the source could not be read this run and the observation was
   * taken from the previous snapshot. Its `source.retrievedAt` is then the
   * date of the run that last read it.
   */
  carriedOver: z.boolean(),
});
export type SnapshotObservation = z.infer<typeof snapshotObservationSchema>;

export const snapshotSourceSchema = z.object({
  sourceId: z.string().min(1),
  name: z.string().min(1),
  authorityLevel: authorityLevelSchema,
  observationType: observationTypeSchema,
  licence: z.string().nullable(),
  licenceUrl: z.string().nullable(),
  attributionNotice: z.string().nullable(),
  /** `stale`: the source could not be read this run. */
  status: z.enum(["current", "stale"]),
  /** The latest `source.retrievedAt` of its observations, null if none. */
  lastObservedAt: z.iso.datetime().nullable(),
});
export type SnapshotSource = z.infer<typeof snapshotSourceSchema>;

export const nonIdrrObservationSnapshotSchema = z.object({
  generatedAt: z.iso.datetime(),
  sources: z.array(snapshotSourceSchema),
  observations: z.array(snapshotObservationSchema),
});
/** `data/reports/non-idrr-observations.json`: every observation the reports were built from. */
export type NonIdrrObservationSnapshot = z.infer<typeof nonIdrrObservationSnapshotSchema>;

/** Validates a snapshot read back from disk; throws on any malformed field. */
export function parseNonIdrrObservationSnapshot(raw: unknown): NonIdrrObservationSnapshot {
  const parsed = nonIdrrObservationSnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Malformed non-IDRR observation snapshot: ${details}`);
  }
  return parsed.data;
}

/**
 * The snapshot of this run: the fresh observations of every source read, and
 * for each source that failed (`collection.failures`), its observations from
 * the previous snapshot, verbatim and marked `carriedOver`. Carrying keeps
 * `source.retrievedAt`, so a source carried over twice is not rejuvenated.
 * Only enabled observation sources appear: a disabled or removed source's
 * previous observations are dropped, and so is a failed source with no
 * previous snapshot.
 */
export function buildNonIdrrObservationSnapshot(input: {
  observationSources: readonly SourceDefinition[];
  collection: ObservationCollection;
  previous: NonIdrrObservationSnapshot | null;
  generatedAt: string;
}): NonIdrrObservationSnapshot {
  const { collection, previous, generatedAt } = input;
  const enabled = input.observationSources
    .filter((source) => source.publication.enabled)
    .sort((a, b) => a.id.localeCompare(b.id));
  const sources: SnapshotSource[] = [];
  const observations: SnapshotObservation[] = [];
  for (const source of enabled) {
    const stale = Object.hasOwn(collection.failures, source.id);
    const own = stale
      ? (previous?.observations ?? [])
          .filter((observation) => observation.source.sourceId === source.id)
          .map((observation) => ({ ...observation, carriedOver: true }))
      : collection.observations
          .filter((observation) => observation.source.sourceId === source.id)
          .map((observation) => ({ ...observation, carriedOver: false }));
    observations.push(...own);
    sources.push({
      sourceId: source.id,
      name: source.name,
      authorityLevel: source.authority.level,
      observationType: source.registry.observationType,
      licence: source.reuse.licence?.name ?? null,
      licenceUrl: source.reuse.licence?.url ?? null,
      attributionNotice: source.reuse.attributionNotice,
      status: stale ? "stale" : "current",
      lastObservedAt: latestRetrievedAt(own),
    });
  }
  return { generatedAt, sources, observations };
}

/** The latest `source.retrievedAt` of the observations, null if there are none. */
export function latestRetrievedAt(observations: readonly IdentifierObservation[]) {
  let latest: string | null = null;
  for (const observation of observations) {
    const at = observation.source.retrievedAt;
    if (latest === null || Date.parse(at) > Date.parse(latest)) latest = at;
  }
  return latest;
}
