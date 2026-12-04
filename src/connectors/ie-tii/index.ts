import { TiiConnector } from "./tii.connector.js";

export {
  IE_TII_SOURCE_ID,
  isIeTiiCpoRecord,
  registerAlternativePartyIdObservations,
} from "./tii.alternative-ids.js";

export function createTiiConnector() {
  return new TiiConnector();
}
