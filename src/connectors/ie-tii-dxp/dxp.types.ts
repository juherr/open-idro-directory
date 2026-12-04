import type { SourceObservation } from "../connector.js";

/**
 * One CPO of the DXP `/ocpi/static` feed, reduced to the fields this project
 * reads. Location owners and suboperators are third parties (schools,
 * pharmacies, clubs) and are deliberately absent.
 */
export interface DxpCpoRecord extends SourceObservation {
  /** The IDRO identifier as `CC-XXX`, whatever separator the feed used. */
  idroId: string;
  countryCode: string;
  partyId: string;
  legalEntityName: string | null;
  tradingName: string | null;
  /** Distinct `CC-XXX` country code and party ID pairs of the locations, sorted. */
  locationPartyIds: string[];
  /** Distinct `operator.website` values of the locations, sorted. */
  websites: string[];
  raw: { idro_id: string; legal_entity_name: string | null; trading_name: string | null };
}
