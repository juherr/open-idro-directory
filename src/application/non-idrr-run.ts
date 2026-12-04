import {
  IE_TII_SOURCE_ID,
  isIeTiiCpoRecord,
  registerAlternativePartyIdObservations,
} from "../connectors/ie-tii/index.js";
import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import { fromRoot } from "../infrastructure/filesystem/paths.js";
import {
  IE_DXP_SOURCE_ID,
  reconcileIeDxp,
  type IeDxpReconciliationReport,
} from "./ie-dxp-reconciliation.js";
import { buildNonIdrrObservationSnapshot } from "./non-idrr-observation-snapshot.js";
import {
  buildNonIdrrReports,
  readNonIdrrObservationSnapshot,
  readOfficialRegistry,
  writeNonIdrrObservationSnapshot,
  writeReport,
} from "./non-idrr-reports.js";
import {
  collectObservations,
  type ObservationCollection,
  type ObservationLoaderFactory,
} from "./observation-collection.js";

const IE_DXP_RECONCILIATION_FILE = "ie-dxp-reconciliation.json";

export interface NonIdrrRunOptions {
  /**
   * The registers: they scope each observation to the official records of
   * its jurisdiction and are listed in source-health.json. Never read.
   */
  registrySources: SourceDefinition[];
  /** The observation sources read this run. */
  observationSources: SourceDefinition[];
  loaderFor: ObservationLoaderFactory;
  dataDir?: string;
  generatedAt?: string;
}

/**
 * `non-idrr:reports`: reads the observation sources, carries a failed
 * source's observations over from the previous snapshot, writes the generic
 * non-IDRR reports built from fresh and carried observations, the new
 * snapshot (non-idrr-observations.json), then the IE DXP reconciliation.
 * That report derives from fresh DXP observations alone, so it is rewritten
 * only when the DXP was read this run; otherwise the file on disk is left
 * as it is and the DXP is reported stale in source-health.json.
 * It is not rewritten either when registry.json holds no ie-tii CPO record
 * (missing or unreadable file): every DXP CPO would read as unregistered.
 */
export async function runNonIdrrReports(options: NonIdrrRunOptions) {
  const dataDir = options.dataDir ?? fromRoot("data");
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const previous = await readNonIdrrObservationSnapshot(dataDir);
  const collection = await collectObservations(options.observationSources, options.loaderFor);
  const officialRecords = await readOfficialRegistry(dataDir);
  const snapshot = buildNonIdrrObservationSnapshot({
    observationSources: options.observationSources,
    collection,
    previous,
    generatedAt,
  });
  const catalog = [...options.registrySources, ...options.observationSources];
  const reports = await buildNonIdrrReports(catalog, collection, generatedAt, {
    dataDir,
    officialRecords,
    carriedObservations: snapshot.observations.filter((observation) => observation.carriedOver),
  });
  await writeNonIdrrObservationSnapshot(dataDir, snapshot);
  const reconciliation = await writeIeDxpReconciliation({
    observationSources: options.observationSources,
    collection,
    officialRecords,
    dataDir,
    generatedAt,
  });
  return { ...reports, ...reconciliation, staleSources: collection.failures };
}

async function writeIeDxpReconciliation(context: {
  observationSources: readonly SourceDefinition[];
  collection: ObservationCollection;
  officialRecords: readonly NormalizedRegistryRecord[];
  dataDir: string;
  generatedAt: string;
}): Promise<{
  reconciliation: IeDxpReconciliationReport | null;
  reconciliationSkipped: string | null;
}> {
  const { collection, officialRecords, generatedAt } = context;
  const dxp = context.observationSources.find((source) => source.id === IE_DXP_SOURCE_ID);
  if (!dxp || !collection.succeededSourceIds.includes(dxp.id)) {
    return { reconciliation: null, reconciliationSkipped: null };
  }
  if (!officialRecords.some(isIeTiiCpoRecord)) {
    return {
      reconciliation: null,
      reconciliationSkipped: `no ${IE_TII_SOURCE_ID} CPO record in registry.json`,
    };
  }
  const dxpObservations = collection.observations.filter(
    (observation) => observation.source.sourceId === dxp.id,
  );
  const reconciliation = reconcileIeDxp({
    source: dxp,
    dxpObservations,
    officialRecords,
    registerAlternatives: registerAlternativePartyIdObservations(officialRecords),
    generatedAt,
    retrievedAt: dxpObservations[0]?.source.retrievedAt ?? generatedAt,
  });
  await writeReport(context.dataDir, IE_DXP_RECONCILIATION_FILE, reconciliation);
  return { reconciliation, reconciliationSkipped: null };
}

export type NonIdrrRunResult = Awaited<ReturnType<typeof runNonIdrrReports>>;

/** The one-line summary `non-idrr:reports` prints. */
export function formatNonIdrrSummary(result: NonIdrrRunResult) {
  const stale = Object.entries(result.staleSources).map(
    ([sourceId, error]) => `${sourceId} stale (${error})`,
  );
  const reconciliation = result.reconciliation
    ? `IE DXP reconciliation: ${Object.entries(result.reconciliation.counts)
        .map(([category, count]) => `${category}=${count}`)
        .join(", ")}`
    : result.reconciliationSkipped
      ? `IE DXP reconciliation not rewritten (${result.reconciliationSkipped})`
      : "IE DXP reconciliation not rewritten";
  return (
    [
      `Generated non-IDRR reports with ${result.additions.length} addition(s), ${result.conflicts.length} conflict(s), and ${result.overlap.length} overlap record(s)`,
      reconciliation,
      ...stale,
    ].join("; ") + "."
  );
}
