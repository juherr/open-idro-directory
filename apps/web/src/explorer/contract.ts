// The integration contract of the explorer component: what a page passes to
// `components/explorer/Explorer.astro`. `/explore/` mounts the global
// explorer (#142); a country page mounts one scoped to its country (#141).
import type { Lang } from "../i18n/lang.ts";

/**
 * Which parties the explorer searches. A country explorer keeps every query
 * in its country and speaks the language of its page (`?lang=fr`); the
 * global one reads the stored or browser language itself.
 */
export type ExplorerScope =
  | { kind: "global" }
  | { kind: "country"; countryCode: string; lang: Lang };

/** The props of `Explorer.astro`. */
export interface ExplorerProps {
  scope: ExplorerScope;
}

/**
 * The data attributes that carry `scope` from the server-rendered markup to
 * the explorer's browser script. The country code is upper-cased, as the
 * API's country filters expect.
 */
export function explorerScopeAttributes(scope: ExplorerScope): Record<string, string> {
  if (scope.kind === "global") return { "data-explorer-scope": "global" };
  return {
    "data-explorer-scope": "country",
    "data-explorer-country": scope.countryCode.toUpperCase(),
    "data-explorer-lang": scope.lang,
  };
}
