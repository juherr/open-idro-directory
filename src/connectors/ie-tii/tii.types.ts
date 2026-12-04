import { z } from "zod";

export const tiiRowSchema = z.object({
  legalEntityName: z.string(),
  tradingName: z.string().nullable(),
  idroIssuedPartyId: z.string(),
  ocpiPartyIds: z.array(z.string()),
  isCpo: z.boolean(),
  isEmsp: z.boolean(),
  // The register's "Last Updated" date, ISO 8601; null when it is missing.
  registerDate: z.iso.date().nullable(),
  // The URL of the edition fetched; null for a snapshot that does not name it.
  registerUrl: z.url().nullable(),
});

/**
 * How the fetched edition was chosen, kept in the snapshot so the build reports
 * a fallback. `reason` holds no timestamp: the snapshot checksum must only
 * change with the register.
 */
export type TiiRegisterDiscovery =
  | { status: "discovered"; pageUrl: string }
  | { status: "fallback"; pageUrl: string; reason: string };

/** The record metadata key holding the register's "Last Updated" date. */
export const TII_REGISTER_DATE_KEY = "tiiRegisterDate";

export type TiiRow = z.infer<typeof tiiRowSchema>;
