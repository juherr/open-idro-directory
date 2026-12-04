import { mkdir } from "node:fs/promises";
import path from "node:path";
import { registerAlternativePartyIdObservations } from "../connectors/ie-tii/index.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import { fromRoot } from "../infrastructure/filesystem/paths.js";
import { reconcileIeDxp, type IeDxpReconciliationReport } from "./ie-dxp-reconciliation.js";
import { buildNonIdrrReports, readOfficialRegistry, writeReport } from "./non-idrr-reports.js";
import { collectObservations, type ObservationLoaderFactory } from "./observation-collection.js";

const IE_DXP_SOURCE_ID = "ie-tii-dxp";
const IE_REGISTER_SOURCE_ID = "ie-tii";
export const IE_DXP_RECONCILIATION_FILE = "ie-dxp-reconciliation.json";

export interface NonIdrrRunOptions {
  sources: SourceDefinition[];
  loaderFor: ObservationLoaderFactory;
  dataDir?: string;
  generatedAt?: string;
}

/**
 * `non-idrr:reports`: reads the observation sources, writes the generic
 * non-IDRR reports, then the IE DXP reconciliation. That report derives from
 * the DXP alone and no snapshot survives a failed retrieval, so it is
 * rewritten only when the DXP was read this run; otherwise the file on disk
 * is left as it is and the DXP is reported stale in source-health.json.
 * It is not rewritten either when registry.json holds no ie-tii CPO record
 * (missing or unreadable file): every DXP CPO would read as unregistered.
 */
export async function runNonIdrrReports(options: NonIdrrRunOptions) {
  const dataDir = options.dataDir ?? fromRoot("data");
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const collection = await collectObservations(options.sources, options.loaderFor);
  const officialRecords = await readOfficialRegistry(dataDir);
  const reports = await buildNonIdrrReports(options.sources, collection, generatedAt, {
    dataDir,
    officialRecords,
  });

  let reconciliation: IeDxpReconciliationReport | null = null;
  let reconciliationSkipped: string | null = null;
  const dxp = options.sources.find((source) => source.id === IE_DXP_SOURCE_ID);
  const dxpRead = dxp !== undefined && collection.succeededSourceIds.includes(dxp.id);
  const hasRegister = officialRecords.some(
    (record) => record.source.registryId === IE_REGISTER_SOURCE_ID && record.role === "CPO",
  );
  if (dxpRead && !hasRegister) {
    reconciliationSkipped = `no ${IE_REGISTER_SOURCE_ID} CPO record in registry.json`;
  } else if (dxp && dxpRead) {
    const dxpObservations = collection.observations.filter(
      (observation) => observation.source.sourceId === dxp.id,
    );
    reconciliation = reconcileIeDxp({
      source: dxp,
      dxpObservations,
      officialRecords,
      registerAlternatives: registerAlternativePartyIdObservations(officialRecords),
      generatedAt,
      retrievedAt: dxpObservations[0]?.source.retrievedAt ?? generatedAt,
    });
    const reportsDir = path.join(dataDir, "reports");
    await mkdir(reportsDir, { recursive: true });
    await writeReport(reportsDir, IE_DXP_RECONCILIATION_FILE, reconciliation);
  }

  return { ...reports, reconciliation, reconciliationSkipped, staleSources: collection.failures };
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
