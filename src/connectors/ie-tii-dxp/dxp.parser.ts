import type { ObservationParseOutput } from "../connector.js";
import { compareStrings } from "../../domain/string-order.js";
import type { ValidationIssue } from "../../domain/validation-issue.js";
import type { DxpCpoRecord } from "./dxp.types.js";

const IDRO_ID = /^([A-Z]{2})[-*]([A-Z0-9]{3})$/;

/**
 * Reads the CPO envelope of the DXP `/ocpi/static` feed. Throws when the body
 * is not JSON, has no `cpo` array, or an empty one: an empty feed is a source
 * anomaly, not every Irish CPO leaving the DXP. A CPO whose `idro_id` is
 * malformed or repeated is rejected as a row error. Only the CPO names, the
 * party IDs of its locations and their operator websites are read. Missing or
 * malformed locations are warnings on the CPO, which is still published, so
 * that lost OCPI party ID evidence leaves a trace.
 */
export function parseDxpSnapshot(body: string): ObservationParseOutput<DxpCpoRecord> {
  const envelope: unknown = JSON.parse(body);
  const cpos = isObject(envelope) ? envelope.cpo : undefined;
  if (!Array.isArray(cpos)) throw new Error("DXP static feed has no `cpo` array.");
  if (cpos.length === 0) throw new Error("DXP static feed has an empty `cpo` array.");

  const records: DxpCpoRecord[] = [];
  const warnings: ValidationIssue[] = [];
  const errors: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const [index, cpo] of cpos.entries()) {
    const rawId = isObject(cpo) && typeof cpo.idro_id === "string" ? cpo.idro_id.trim() : null;
    const match = rawId ? IDRO_ID.exec(rawId) : null;
    if (!isObject(cpo) || !rawId || !match) {
      errors.push(rowError("DXP_INVALID_IDRO_ID", `CPO #${index} has no valid idro_id.`, rawId));
      continue;
    }
    const idroId = `${match[1]}-${match[2]}`;
    if (seen.has(idroId)) {
      errors.push(rowError("DXP_DUPLICATE_IDRO_ID", `CPO ${idroId} is listed twice.`, rawId));
      continue;
    }
    seen.add(idroId);

    const warn = (code: string, message: string) =>
      warnings.push({ severity: "warning", code, message, recordKey: idroId });
    const locations: unknown[] = Array.isArray(cpo.locations) ? cpo.locations : [];
    if (!("locations" in cpo)) warn("DXP_MISSING_LOCATIONS", `CPO ${idroId} has no locations.`);
    else if (!Array.isArray(cpo.locations))
      warn("DXP_INVALID_LOCATIONS", `The locations of ${idroId} are not an array.`);
    const locationPartyIds = new Set<string>();
    const websites = new Set<string>();
    for (const [locationIndex, location] of locations.entries()) {
      if (!isObject(location)) {
        warn("DXP_INVALID_LOCATION", `Location #${locationIndex} of ${idroId} is not an object.`);
        continue;
      }
      const partyId = locationPartyId(location);
      if (partyId) locationPartyIds.add(partyId);
      else
        warn(
          "DXP_INVALID_LOCATION_PARTY_ID",
          `A location of ${idroId} has no valid country_code and party_id.`,
        );
      const website = isObject(location.operator) ? httpUrl(location.operator.website) : null;
      if (website) websites.add(website);
    }

    const legalEntityName = text(cpo.legal_entity_name);
    const tradingName = text(cpo.trading_name);
    records.push({
      sourceRecordId: idroId,
      sourceValue: rawId,
      idroId,
      countryCode: match[1] ?? "",
      partyId: match[2] ?? "",
      legalEntityName,
      tradingName,
      locationPartyIds: [...locationPartyIds].sort(),
      websites: [...websites].sort(),
      raw: { idro_id: rawId, legal_entity_name: legalEntityName, trading_name: tradingName },
    });
  }
  records.sort((left, right) => compareStrings(left.idroId, right.idroId));
  return { records, warnings, errors };
}

function locationPartyId(location: Record<string, unknown>) {
  const country = text(location.country_code)?.toUpperCase();
  const party = text(location.party_id)?.toUpperCase();
  if (!country || !party || !/^[A-Z]{2}$/.test(country) || !/^[A-Z0-9]{3}$/.test(party))
    return null;
  return `${country}-${party}`;
}

function httpUrl(value: unknown) {
  const candidate = text(value);
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? candidate : null;
  } catch {
    return null;
  }
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rowError(code: string, message: string, recordKey: string | null): ValidationIssue {
  return { severity: "error", code, message, ...(recordKey ? { recordKey } : {}) };
}
