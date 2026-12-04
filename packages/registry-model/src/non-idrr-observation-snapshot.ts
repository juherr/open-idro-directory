import { z } from "zod";
import {
  authorityLevelSchema,
  observationTypeSchema,
} from "../../../src/domain/identifier-observation.js";
import { registryRoleSchema, registryStatusSchema } from "../../../src/domain/registry-record.js";

/**
 * The contract of `data/reports/non-idrr-observations.json` on the D1 import
 * side (#184): the fields the import reads, plus the snapshot's
 * `generatedAt`, as `directory:non-idrr` writes them
 * (`src/application/non-idrr-observation-snapshot.ts`). Other fields are
 * stripped. The import validates a present snapshot against it, since its
 * SQL replaces the whole `non_idrr_observations` table.
 */
export const nonIdrrObservationImportSnapshotSchema = z.object({
  /** Not read by the import, but required: a snapshot without it is not one the producer wrote. */
  generatedAt: z.iso.datetime(),
  sources: z.array(
    z.object({
      sourceId: z.string(),
      name: z.string(),
      licence: z.string().nullable(),
      licenceUrl: z.string().nullable(),
      attributionNotice: z.string().nullable(),
    }),
  ),
  observations: z.array(
    z.object({
      key: z.string(),
      scheme: z.string(),
      countryCode: z.string().nullable(),
      partyId: z.string(),
      normalizedValue: z.string(),
      role: registryRoleSchema,
      status: registryStatusSchema,
      organization: z.object({
        name: z.string().nullable(),
        legalName: z.string().nullable(),
        website: z.string().nullable(),
      }),
      source: z.object({
        sourceId: z.string(),
        authorityLevel: authorityLevelSchema,
        observationType: observationTypeSchema,
        sourceRecordId: z.string().nullable(),
        sourceValue: z.string(),
        sourceUrl: z.string(),
        evidenceUrl: z.string().nullable(),
        firstSeenAt: z.string(),
        lastSeenAt: z.string(),
        retrievedAt: z.string(),
      }),
      confidence: z.object({ score: z.number() }),
      /** True when the source failed this run and the observation was carried over. */
      carriedOver: z.boolean(),
    }),
  ),
});

export type NonIdrrObservationImportSnapshot = z.infer<
  typeof nonIdrrObservationImportSnapshotSchema
>;
