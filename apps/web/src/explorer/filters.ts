// The options of the explorer's filter selects, as renderOptions of the
// legacy explorer.js writes them. Pure functions from the selected value,
// the dictionary and the language; every value goes through escapeHtml.
import { escapeHtml } from "../html.ts";
import type { Lang } from "../i18n/lang.ts";
import { countryName } from "../i18n/shared.ts";
import type { ExplorerCommonCopy } from "./copy.ts";
import { statusLabel } from "./core.ts";

/** The countries the select lists before the stats answer, or when they fail (shared.js). */
export const EXPLORER_FALLBACK_COUNTRIES = [
  "DE",
  "ES",
  "AT",
  "PL",
  "FR",
  "NL",
  "BE",
  "LU",
  "GR",
  "CH",
  "PT",
  "DK",
  "SE",
  "SI",
  "FI",
  "IE",
  "LV",
  "LT",
  "HU",
] as const;

const ROLES = ["CPO", "EMSP"] as const;
const STATUSES = ["ACTIVE", "INACTIVE", "RESERVED", "UNKNOWN"] as const;

/** The countries of the stats' counts, else the fallback list. */
export function availableCountryCodes(
  counts: Readonly<Record<string, number>> | null | undefined,
): string[] {
  const codes = Object.keys(counts ?? {});
  return codes.length ? codes : [...EXPLORER_FALLBACK_COUNTRIES];
}

function optionsHtml(
  allLabel: string,
  selected: string,
  options: readonly (readonly [string, string])[],
): string {
  return [
    `<option value="">${escapeHtml(allLabel)}</option>`,
    ...options.map(
      ([value, label]) =>
        `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`,
    ),
  ].join("");
}

/** The options of `#country`, sorted by country name in `lang`. */
export function countryOptionsHtml(
  codes: readonly string[],
  selected: string,
  copy: Pick<ExplorerCommonCopy, "allCountries">,
  lang: Lang,
): string {
  const named = codes.map((code) => [code, countryName(code, lang)] as const);
  named.sort(([, left], [, right]) => left.localeCompare(right, lang));
  return optionsHtml(copy.allCountries, selected, named);
}

/** The options of `#role`; role codes read the same in every language. */
export function roleOptionsHtml(selected: string, copy: Pick<ExplorerCommonCopy, "allRoles">) {
  return optionsHtml(
    copy.allRoles,
    selected,
    ROLES.map((role) => [role, role] as const),
  );
}

/** The options of `#status`, labelled in `lang`. */
export function statusOptionsHtml(
  selected: string,
  copy: Pick<ExplorerCommonCopy, "allStatus">,
  lang: Lang,
): string {
  return optionsHtml(
    copy.allStatus,
    selected,
    STATUSES.map((status) => [status, statusLabel(status, lang)] as const),
  );
}
