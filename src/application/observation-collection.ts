import type { IdentifierObservation } from "../domain/identifier-observation.js";
import { assertObservationSources, type SourceDefinition } from "../domain/source-definition.js";
import { validateObservations } from "../validation/observation-validator.js";

/** What one observation source yielded when it could be read. */
export interface LoadedObservations {
  observations: IdentifierObservation[];
  /**
   * The messages of the rows the source rejected without failing (row
   * errors under its parse error ratio) and of its parse warnings.
   */
  issues: string[];
}

/**
 * Reads one observation source end to end: fetch, parse and normalize. The
 * port the non-IDRR reports collect through; adapters wrap a connector.
 */
export type ObservationLoader = (source: SourceDefinition) => Promise<LoadedObservations>;

/** The loader of a source, or `undefined` when none is wired for it. */
export type ObservationLoaderFactory = (source: SourceDefinition) => ObservationLoader | undefined;

export interface ObservationCollection {
  /** The observations of every source that was read this run. */
  observations: IdentifierObservation[];
  /**
   * The sources read this run, in source order. A report derived from one
   * source alone is rewritten only when that source is listed here: nothing
   * is kept from a failed retrieval to derive it again.
   */
  succeededSourceIds: string[];
  /** The latest error of each source that could not be read, by source id. */
  failures: Record<string, string>;
  /** The row issues of each source read this run, by source id. */
  rowIssues: Record<string, string[]>;
}

export const emptyObservationCollection: ObservationCollection = {
  observations: [],
  succeededSourceIds: [],
  failures: {},
  rowIssues: {},
};

/**
 * Reads every enabled observation source, one at a time. A source with no
 * loader, whose loader throws, or whose observations fail validation is
 * recorded in `failures` and contributes nothing: it was not read, so it
 * turns stale rather than disappearing from the reports. The others
 * are still read. Never throws for a source's sake, so one upstream outage
 * cannot fail the run; it throws only when handed a registry source.
 */
export async function collectObservations(
  sources: readonly SourceDefinition[],
  loaderFor: ObservationLoaderFactory,
): Promise<ObservationCollection> {
  assertObservationSources(sources, "collectObservations");
  const observations: IdentifierObservation[] = [];
  const succeededSourceIds: string[] = [];
  const failures: Record<string, string> = {};
  const rowIssues: Record<string, string[]> = {};
  for (const source of sources) {
    if (!source.publication.enabled) continue;
    try {
      const load = loaderFor(source);
      if (!load) throw new Error(`No observation connector for ${source.id}`);
      const loaded = await load(source);
      const errors = validateObservations(loaded.observations).filter(
        (issue) => issue.severity === "error",
      );
      if (errors.length > 0) throw new Error(errors.map((issue) => issue.message).join("; "));
      observations.push(...loaded.observations);
      succeededSourceIds.push(source.id);
      rowIssues[source.id] = loaded.issues;
    } catch (error) {
      failures[source.id] = error instanceof Error ? error.message : String(error);
    }
  }
  return { observations, succeededSourceIds, failures, rowIssues };
}
