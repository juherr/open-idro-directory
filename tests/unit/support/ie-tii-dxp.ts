import { readFile } from "node:fs/promises";
import path from "node:path";
import { createTiiDxpConnector } from "../../../src/connectors/ie-tii-dxp/index.js";
import type { SourceDefinition } from "../../../src/domain/source-definition.js";
import { loadSourceDefinition } from "../../../src/infrastructure/filesystem/source-loader.js";

export const DXP_FIXTURE = path.join("tests", "fixtures", "ie-tii-dxp", "static.json");
export const DXP_RETRIEVED_AT = "2026-12-04T10:00:00.000Z";

/** Parses then normalizes a DXP snapshot with the real connector. */
export async function observeDxp(source: SourceDefinition, body: string) {
  const connector = createTiiDxpConnector();
  const parsed = await connector.parse({ source, body, retrievedAt: DXP_RETRIEVED_AT });
  const normalized = await connector.normalize({
    source,
    records: parsed.records,
    retrievedAt: DXP_RETRIEVED_AT,
  });
  return { parsed, normalized };
}

/** The `ie-tii-dxp` descriptor and the observations of the checked-in fixture. */
export async function loadDxpFixture() {
  const source = await loadSourceDefinition("ie-tii-dxp");
  const { normalized } = await observeDxp(source, await readFile(DXP_FIXTURE, "utf8"));
  return { source, observations: normalized.observations };
}
