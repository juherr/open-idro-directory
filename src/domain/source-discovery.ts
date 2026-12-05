/**
 * The contract between the connectors that discover a register's current
 * edition and the change report that reads what they found.
 */

/** The record metadata key holding the Irish register's "Last Updated" date. */
export const TII_REGISTER_DATE_KEY = "tiiRegisterDate";

/**
 * The suffix of the warning code a connector reports when it could not
 * discover its current file and fetched the descriptor URL instead.
 */
export const DISCOVERY_FAILED_SUFFIX = "_DISCOVERY_FAILED";

/** The discovery-failure warning code for a connector's prefix, e.g. `TII_REGISTER`. */
export function discoveryFailedCode(prefix: string): string {
  return `${prefix}${DISCOVERY_FAILED_SUFFIX}`;
}

/** Whether a warning code reports a discovery fallback. */
export function isDiscoveryFailedCode(code: string): boolean {
  return code.endsWith(DISCOVERY_FAILED_SUFFIX);
}
