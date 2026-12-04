import { IE_TII_SOURCE_ID, isIeTiiCpoRecord } from "../connectors/ie-tii/tii.alternative-ids.js";
import type { IdentifierObservation } from "../domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import { compareStrings } from "../domain/string-order.js";

export const IE_DXP_SOURCE_ID = "ie-tii-dxp";

const IE_DXP_RECONCILIATION_CATEGORIES = [
  "IDRO_ID_CONFIRMED",
  "IDRO_ID_NOT_IN_REGISTER",
  "ALTERNATIVE_ID_CORROBORATED",
  "ALTERNATIVE_ID_UNDECLARED",
  "REGISTER_CPO_NOT_IN_DXP",
  "NAME_DIFFERS",
] as const;

export type IeDxpReconciliationCategory = (typeof IE_DXP_RECONCILIATION_CATEGORIES)[number];

export interface IeDxpReconciliationInput {
  /** The `ie-tii-dxp` descriptor: source URL and attribution. */
  source: SourceDefinition;
  dxpObservations: readonly IdentifierObservation[];
  /** The published registry; only `ie-tii` CPO records are read. */
  officialRecords: readonly NormalizedRegistryRecord[];
  /** The register's other known OCPI party IDs, as `registerAlternativePartyIdObservations` emits them. */
  registerAlternatives: readonly IdentifierObservation[];
  generatedAt: string;
  retrievedAt: string;
}

export interface NameComparison {
  field: "legalName" | "tradingName";
  dxp: string;
  register: string;
  normalizedDxp: string;
  normalizedRegister: string;
}

export interface IeDxpReconciliationItem {
  category: IeDxpReconciliationCategory;
  /** The IDRO identifier as `CC-XXX`: the DXP's, or the register's for a CPO absent from it. */
  idroId: string;
  /** The location party ID as `CC-XXX`, for the alternative ID categories. */
  locationPartyId: string | null;
  registerKey: string | null;
  dxp: { legalName: string | null; tradingName: string | null } | null;
  register: { name: string; legalName: string | null; alternativePartyIds: string[] } | null;
  evidence: { dxpObservationKeys: string[]; registerObservationKey: string | null };
  nameComparisons: NameComparison[];
  note: string | null;
}

const NOT_IN_DXP_NOTE =
  "Informational: absence from the DXP is not deregistration. The DXP only publishes the CPOs that report infrastructure to it.";
const NAME_NOTE =
  "Informational: names compared after normalizing case, punctuation and legal-form suffixes.";

/**
 * Reconciles what the TII DXP shows with the Irish IDRO register. Pure and
 * deterministic. Reads `ie-tii` CPO records only: homonyms in other
 * registers (gb-evroam:GB:WNI, a tombstone; gb-evroam:GB:EGO, EasyGo) are
 * other holders and never enter the comparison.
 */
export function reconcileIeDxp(input: IeDxpReconciliationInput) {
  const registerByIdroId = new Map(
    input.officialRecords
      .filter(isIeTiiCpoRecord)
      .map((record) => [`${record.countryCode}-${record.partyId}`, record]),
  );
  const alternativesByHolder = new Map<string, Map<string, IdentifierObservation>>();
  for (const observation of input.registerAlternatives) {
    const holder = observation.metadata.idroIssuedEmobilityId;
    if (observation.source.sourceId !== IE_TII_SOURCE_ID || typeof holder !== "string") continue;
    const declared = alternativesByHolder.get(holder) ?? new Map<string, IdentifierObservation>();
    declared.set(`${observation.countryCode}-${observation.partyId}`, observation);
    alternativesByHolder.set(holder, declared);
  }
  const registerView = (record: NormalizedRegistryRecord) => ({
    name: record.organization.name,
    legalName: record.organization.legalName,
    alternativePartyIds: [...(alternativesByHolder.get(record.eMobilityId)?.keys() ?? [])].sort(),
  });

  const dxpByIdroId = new Map<string, IdentifierObservation[]>();
  for (const observation of input.dxpObservations) {
    const idroId = observation.metadata.dxpIdroId;
    if (observation.source.sourceId !== IE_DXP_SOURCE_ID || typeof idroId !== "string") continue;
    const group = dxpByIdroId.get(idroId) ?? [];
    group.push(observation);
    dxpByIdroId.set(idroId, group);
  }

  const items: IeDxpReconciliationItem[] = [];
  for (const [idroId, observations] of dxpByIdroId) {
    const record = registerByIdroId.get(idroId);
    const operator = observations.find((observation) => observation.scheme === "EMI3_OPERATOR_ID");
    const dxp = {
      legalName: stringOrNull(operator?.metadata.dxpLegalEntityName),
      tradingName: stringOrNull(operator?.metadata.dxpTradingName),
    };
    const base = {
      idroId,
      locationPartyId: null,
      registerKey: record?.key ?? null,
      dxp,
      register: record ? registerView(record) : null,
      evidence: {
        dxpObservationKeys: operator ? [operator.key] : [],
        registerObservationKey: null,
      },
      nameComparisons: [],
      note: null,
    };
    items.push({ ...base, category: record ? "IDRO_ID_CONFIRMED" : "IDRO_ID_NOT_IN_REGISTER" });

    for (const location of observations.filter((o) => o.scheme === "OCPI_PARTY_ID")) {
      const locationPartyId = `${location.countryCode}-${location.partyId}`;
      if (locationPartyId === idroId) continue;
      const declared = record
        ? alternativesByHolder.get(record.eMobilityId)?.get(locationPartyId)
        : undefined;
      items.push({
        ...base,
        category: declared ? "ALTERNATIVE_ID_CORROBORATED" : "ALTERNATIVE_ID_UNDECLARED",
        locationPartyId,
        evidence: {
          dxpObservationKeys: [location.key],
          registerObservationKey: declared?.key ?? null,
        },
      });
    }

    const nameComparisons = record ? compareNames(dxp, record) : [];
    if (nameComparisons.length > 0) {
      items.push({ ...base, category: "NAME_DIFFERS", nameComparisons, note: NAME_NOTE });
    }
  }

  for (const [idroId, record] of registerByIdroId) {
    if (dxpByIdroId.has(idroId)) continue;
    items.push({
      category: "REGISTER_CPO_NOT_IN_DXP",
      idroId,
      locationPartyId: null,
      registerKey: record.key,
      dxp: null,
      register: registerView(record),
      evidence: { dxpObservationKeys: [], registerObservationKey: null },
      nameComparisons: [],
      note: NOT_IN_DXP_NOTE,
    });
  }

  items.sort(
    (left, right) =>
      IE_DXP_RECONCILIATION_CATEGORIES.indexOf(left.category) -
        IE_DXP_RECONCILIATION_CATEGORIES.indexOf(right.category) ||
      compareStrings(left.idroId, right.idroId) ||
      compareStrings(left.locationPartyId ?? "", right.locationPartyId ?? ""),
  );
  const counts = Object.fromEntries(
    IE_DXP_RECONCILIATION_CATEGORIES.map((category) => [
      category,
      items.filter((item) => item.category === category).length,
    ]),
  ) as Record<IeDxpReconciliationCategory, number>;

  return {
    generatedAt: input.generatedAt,
    retrievedAt: input.retrievedAt,
    sourceId: input.source.id,
    sourceUrl: input.source.registry.url,
    registerSourceId: IE_TII_SOURCE_ID,
    attribution: {
      notice: input.source.reuse.attributionNotice,
      licence: input.source.reuse.licence?.name ?? null,
      licenceUrl: input.source.reuse.licence?.url ?? null,
    },
    counts,
    items,
  };
}

export type IeDxpReconciliationReport = ReturnType<typeof reconcileIeDxp>;

const LEGAL_FORM_SUFFIXES = new Set([
  "ltd",
  "limited",
  "dac",
  "plc",
  "uc",
  "clg",
  "teo",
  "teoranta",
  "gmbh",
  "inc",
  "llc",
]);

/** Lower case, punctuation folded to spaces, trailing legal-form suffixes dropped. */
export function normalizeOrganizationName(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (words.length > 1 && LEGAL_FORM_SUFFIXES.has(words.at(-1) ?? "")) words.pop();
  return words.join(" ");
}

function compareNames(
  dxp: { legalName: string | null; tradingName: string | null },
  record: NormalizedRegistryRecord,
): NameComparison[] {
  const pairs = [
    ["legalName", dxp.legalName, record.organization.legalName],
    ["tradingName", dxp.tradingName, record.organization.name],
  ] as const;
  return pairs.flatMap(([field, observed, registered]) => {
    if (!observed || !registered) return [];
    const normalizedDxp = normalizeOrganizationName(observed);
    const normalizedRegister = normalizeOrganizationName(registered);
    return normalizedDxp === normalizedRegister
      ? []
      : [{ field, dxp: observed, register: registered, normalizedDxp, normalizedRegister }];
  });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
