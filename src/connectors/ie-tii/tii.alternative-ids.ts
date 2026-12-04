import {
  makeObservationKey,
  type IdentifierObservation,
} from "../../domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../../domain/registry-record.js";
import { compareStrings } from "../../domain/string-order.js";

export const IE_TII_SOURCE_ID = "ie-tii";

/** A CPO record of the Irish IDRO register, as opposed to a homonym elsewhere. */
export function isIeTiiCpoRecord(record: NormalizedRegistryRecord): boolean {
  return record.source.registryId === IE_TII_SOURCE_ID && record.role === "CPO";
}

/**
 * The "other known OCPI party IDs" the Irish IDRO register lists for a CPO
 * (`metadata.tiiOcpiPartyIds`, such as `IEEGO` for EZO), as OCPI party ID
 * directory entries. They state which party IDs the holder uses, not an
 * assignment: no issuing confirmation is derived, and the records are left
 * as they are. Only `ie-tii` CPO records are read, so homonyms in other
 * registers (`gb-evroam:GB:EGO` is EasyGo) never match.
 */
export function registerAlternativePartyIdObservations(
  records: readonly NormalizedRegistryRecord[],
): IdentifierObservation[] {
  const observations: IdentifierObservation[] = [];
  for (const record of records) {
    if (!isIeTiiCpoRecord(record)) continue;
    const listed = record.metadata.tiiOcpiPartyIds;
    if (typeof listed !== "string") continue;
    for (const value of listed.split(";").map((part) => part.trim().toUpperCase())) {
      const match = /^([A-Z]{2})([A-Z0-9]{3})$/.exec(value);
      if (!match) continue;
      const [, countryCode = "", partyId = ""] = match;
      observations.push({
        key: makeObservationKey({
          sourceId: IE_TII_SOURCE_ID,
          scheme: "OCPI_PARTY_ID",
          countryCode,
          partyId,
          role: "CPO",
          sourceRecordId: record.source.sourceRecordId,
          sourceValue: value,
        }),
        scheme: "OCPI_PARTY_ID",
        countryCode,
        partyId,
        normalizedValue: value,
        role: "CPO",
        status: record.status,
        organization: { ...record.organization },
        source: {
          sourceId: IE_TII_SOURCE_ID,
          authorityLevel: record.source.official ? "AUTHORITATIVE" : "SECONDARY",
          observationType: "OFFICIAL_DIRECTORY_ENTRY",
          sourceRecordId: record.source.sourceRecordId,
          sourceValue: value,
          sourceUrl: record.source.sourceUrl,
          evidenceUrl: record.source.sourceUrl,
          firstSeenAt: record.source.firstSeenAt,
          lastSeenAt: record.source.lastSeenAt,
          retrievedAt: record.source.retrievedAt,
        },
        confidence: {
          score: 0.8,
          reasons: [
            "Listed by the Irish IDRO register as another OCPI party ID the CPO uses; not an assignment.",
          ],
        },
        metadata: { idroIssuedEmobilityId: record.eMobilityId },
      });
    }
  }
  return observations.sort((left, right) => compareStrings(left.key, right.key));
}
