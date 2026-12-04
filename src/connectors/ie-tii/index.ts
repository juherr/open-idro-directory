import { TiiConnector } from "./tii.connector.js";

export { registerAlternativePartyIdObservations } from "./tii.alternative-ids.js";

export function createTiiConnector() {
  return new TiiConnector();
}
