import { createObservationConnector } from "../connectors/index.js";
import type { ObservationConnectorFactory } from "../connectors/connector.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import { preserveRawSnapshot, rawSnapshotDir } from "../infrastructure/filesystem/raw-snapshot.js";
import { userAgentFor } from "../infrastructure/http/http-client.js";
import { exceedsParseErrorRatio } from "../validation/safety-thresholds.js";
import type { LoadedObservations, ObservationLoaderFactory } from "./observation-collection.js";

export interface ObservationLoadingOptions {
  owner?: string;
  dataDir?: string;
  createConnector?: ObservationConnectorFactory;
  now?: () => Date;
}

/**
 * The loaders of the observation sources that have a connector: each fetches
 * the source, keeps its raw snapshot under `data/raw/<source-id>/`, parses and
 * normalizes it. Any failure throws; `collectObservations` isolates it.
 */
export function createObservationLoaderFactory(
  options: ObservationLoadingOptions = {},
): ObservationLoaderFactory {
  const createConnector = options.createConnector ?? createObservationConnector;
  const rawDir = rawSnapshotDir(options.dataDir);
  const userAgent = userAgentFor(options.owner);
  return (source) => {
    const connector = createConnector(source);
    if (!connector) return undefined;
    return async (target: SourceDefinition): Promise<LoadedObservations> => {
      const retrievedAt = (options.now?.() ?? new Date()).toISOString();
      const results = await connector.fetch({ source: target, retrievedAt, userAgent });
      const records = [];
      const issues: string[] = [];
      for (const result of results) {
        const parsed = await connector.parse({ source: target, body: result.body, retrievedAt });
        // Row errors drop their row; a snapshot that yields nothing but
        // errors (invalid JSON, an unexpected envelope), or more row errors
        // than `safety.maxParseErrorRatio` allows, fails the source, and is
        // not kept over the last snapshot that parsed.
        if (parsed.records.length === 0 && parsed.errors.length > 0) {
          throw new Error(`${target.id}: ${parsed.errors.map((e) => e.message).join("; ")}`);
        }
        if (exceedsParseErrorRatio(target, parsed.records.length, parsed.errors.length)) {
          const totalRows = parsed.records.length + parsed.errors.length;
          const ratio = Number((parsed.errors.length / totalRows).toFixed(3));
          throw new Error(
            `${target.id}: ${parsed.errors.length} parse errors in ${totalRows} rows ` +
              `(ratio ${ratio}) exceed maxParseErrorRatio ${target.publication.safety.maxParseErrorRatio}`,
          );
        }
        await preserveRawSnapshot(result, rawDir);
        records.push(...parsed.records);
        issues.push(...[...parsed.errors, ...parsed.warnings].map((issue) => issue.message));
      }
      const normalized = await connector.normalize({ source: target, records, retrievedAt });
      if (normalized.errors.length > 0) {
        throw new Error(`${target.id}: ${normalized.errors.map((e) => e.message).join("; ")}`);
      }
      return { observations: normalized.observations, issues };
    };
  };
}
