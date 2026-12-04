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
});

export type TiiRow = z.infer<typeof tiiRowSchema>;
