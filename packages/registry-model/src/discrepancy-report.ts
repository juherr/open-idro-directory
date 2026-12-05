import { z } from "zod";
import {
  issuingConfirmationSchema,
  registryRoleSchema,
} from "../../../src/domain/registry-record.js";

/**
 * The finding categories of `data/reports/discrepancies.json`, in the order
 * the pipeline lists them (`DISCREPANCY_CATEGORIES` in
 * `src/application/discrepancy-report.ts`, which a producer test pins).
 */
export const discrepancyCategorySchema = z.enum([
  "NOT_FOUND_IN_ISSUING_REGISTER",
  "CONFLICTING_ROLE",
  "REMOVED_FROM_ISSUING_REGISTER",
  "ADDED_TO_ISSUING_REGISTER",
  "CONFLICTING_NAME",
  "CONFLICTING_STATUS",
  "ISSUING_REGISTER_UNVERIFIABLE",
  "OUTSIDE_ISSUING_REGISTER_SCOPE",
  "DUPLICATE_IDENTIFIER",
  "MALFORMED_IDENTIFIER",
  "SOURCE_STALE",
  "SOURCE_UNAVAILABLE",
]);
/** The report's severities, lower-case as the pipeline writes them. */
export const discrepancySeveritySchema = z.enum(["high", "medium", "low", "info"]);
export const discrepancyConfidenceSchema = z.enum(["high", "medium", "low"]);

export type DiscrepancyCategory = z.infer<typeof discrepancyCategorySchema>;
export type DiscrepancySeverity = z.infer<typeof discrepancySeveritySchema>;
export type DiscrepancyConfidence = z.infer<typeof discrepancyConfidenceSchema>;

/**
 * One evidence entry: the keys every entry carries are checked, the others
 * (role, status, healthState, detection timestamps...) are kept. The import
 * stores the report's evidence array as written, not this parsed copy.
 */
const evidenceSchema = z.looseObject({
  recordKey: z.string().nullable(),
  registryId: z.string(),
  retrievedAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
});

const findingSchema = z.object({
  category: discrepancyCategorySchema,
  severity: discrepancySeveritySchema,
  confidence: discrepancyConfidenceSchema,
  countryCode: z.string().nullable(),
  issuingRegistryId: z.string().nullable(),
  observedRegistryId: z.string(),
  identifier: z
    .object({
      countryCode: z.string(),
      partyId: z.string(),
      role: registryRoleSchema,
      eMobilityId: z.string(),
    })
    .nullable(),
  issuingConfirmation: issuingConfirmationSchema.nullable(),
  reason: z.string().optional(),
  summary: z.string(),
  evidence: z.array(evidenceSchema).min(1),
});

/**
 * The contract of `data/reports/discrepancies.json` on the D1 import side
 * (#120): the fields the import reads, plus the report's `generatedAt`, as
 * `directory build` writes them (`src/application/discrepancy-report.ts`).
 * Other fields are stripped. The import validates a present report against
 * it, since its SQL replaces the whole `discrepancies` table.
 */
export const discrepancyImportReportSchema = z.object({
  /** Not read by the import, but required: a report without it is not one the producer wrote. */
  generatedAt: z.iso.datetime(),
  countries: z.array(
    z.object({
      pairs: z.array(z.object({ findings: z.array(findingSchema) })),
    }),
  ),
});

export type DiscrepancyImportReport = z.infer<typeof discrepancyImportReportSchema>;
export type DiscrepancyImportFinding = z.infer<typeof findingSchema>;

/**
 * Validates a discrepancy report before it is mapped, naming each field it
 * rejects: a malformed file must fail the import rather than empty or
 * corrupt the `discrepancies` table.
 */
export function parseDiscrepancyReport(raw: unknown): DiscrepancyImportReport {
  const parsed = discrepancyImportReportSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Malformed discrepancy report: ${details}`);
  }
  return parsed.data;
}
