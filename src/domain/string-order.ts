/**
 * Orders strings by UTF-16 code units, independent of the locale. Generated
 * outputs sort with it so their order never depends on the machine.
 */
export function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
