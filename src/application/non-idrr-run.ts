import { mkdir } from "node:fs/promises";
import path from "node:path";
import { registerAlternativePartyIdObservations } from "../connectors/ie-tii/index.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import { fromRoot } from "../infrastructure/filesystem/paths.js";
import { reconcileIeDxp, type IeDxpReconciliationReport } from "./ie-dxp-reconciliation.js";
import { buildNonIdrrReports, readOfficialRegistry, writeReport } from "./non-idrr-reports.js";
import { collectObservations, type ObservationLoaderFactory } from "./observation-collection.js";

const IE_DXP_SOURCE_ID = "ie-tii-dxp";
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
  const dxp = options.sources.find((source) => source.id === IE_DXP_SOURCE_ID);
  if (dxp && collection.succeededSourceIds.includes(dxp.id)) {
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

  return { ...reports, reconciliation, staleSources: collection.failures };
}
