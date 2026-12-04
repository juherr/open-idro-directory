import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { buildRegistry } from "../../src/application/build-registry.js";
import { refreshSourceMetadata } from "../../src/application/refresh-source-metadata.js";
import {
  loadSourceDefinition,
  loadSourceDefinitions,
} from "../../src/infrastructure/filesystem/source-loader.js";

describe("deterministic generation", () => {
  it("generates byte-identical registry data from the same raw fixture", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "open-idro-serialization-"));
    const sources = (await loadSourceDefinitions()).map((source) =>
      source.id === "fr-afirev"
        ? {
            ...source,
            publication: {
              ...source.publication,
              safety: {
                ...source.publication.safety,
                maxDeletionRatio: 1,
                maxChangeRatio: 1,
              },
            },
          }
        : source,
    );
    try {
      await buildRegistry(sources, {
        sourceId: "fr-afirev",
        generatedAt: "2026-06-14T00:00:00.000Z",
        outputDir,
      });
      const first = await readFile(join(outputDir, "registry.json"), "utf8");
      await buildRegistry(sources, {
        sourceId: "fr-afirev",
        generatedAt: "2026-06-14T00:00:00.000Z",
        outputDir,
      });
      const second = await readFile(join(outputDir, "registry.json"), "utf8");

      expect(second).toBe(first);
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  it("refreshes source metadata without rewriting registry records or health timestamps", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "open-idro-source-metadata-"));
    const [source] = await loadSourceDefinitions();
    if (!source) throw new Error("Expected at least one source definition.");
    const registry = '[{"key":"unchanged"}]\n';
    const health = {
      stale: false,
      recordCount: 12,
      lastAttemptedRetrieval: "2026-07-01T00:00:00.000Z",
      lastSuccessfulRetrieval: "2026-07-01T00:00:00.000Z",
      checksum: "checksum",
      freshness: "current",
      latestErrorSummary: null,
    };
    try {
      await writeFile(join(outputDir, "registry.json"), registry);
      await writeFile(
        join(outputDir, "sources.json"),
        `${JSON.stringify([{ id: source.id, health }], null, 2)}\n`,
      );

      const summaries = await refreshSourceMetadata([source], outputDir);

      expect(summaries[0]?.health).toEqual(health);
      await expect(readFile(join(outputDir, "registry.json"), "utf8")).resolves.toBe(registry);
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  it("leaves observation sources out of the refreshed source metadata", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "open-idro-source-metadata-"));
    // Listed, an observation source would be a second `official: true` source
    // for its country with 0 records, read by the D1 import, the API and the
    // country pages. The loader leaves it out of the registry sources.
    try {
      await writeFile(join(outputDir, "sources.json"), "[]\n");

      const summaries = await refreshSourceMetadata(await loadSourceDefinitions(), outputDir);

      expect(summaries.map((summary) => summary.id)).toContain("ie-tii");
      expect(summaries.map((summary) => summary.id)).not.toContain("ie-tii-dxp");
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  it("rejects an observation source in the refreshed source metadata", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "open-idro-source-metadata-"));
    try {
      await writeFile(join(outputDir, "sources.json"), "[]\n");

      await expect(
        refreshSourceMetadata([await loadSourceDefinition("ie-tii-dxp")], outputDir),
      ).rejects.toThrow(/refreshSourceMetadata takes registry sources only.*ie-tii-dxp/);
      expect(await readFile(join(outputDir, "sources.json"), "utf8")).toBe("[]\n");
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  it("serializes structured Finnish reuse metadata", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "open-idro-finnish-metadata-"));
    const source = (await loadSourceDefinitions()).find(
      (candidate) => candidate.id === "fi-traficom",
    );
    if (!source) throw new Error("Expected the Finnish source definition.");
    const health = {
      stale: false,
      recordCount: 25,
      lastAttemptedRetrieval: "2026-07-24T00:00:00.000Z",
      lastSuccessfulRetrieval: "2026-07-24T00:00:00.000Z",
      checksum: "finnish-checksum",
      freshness: "current",
      latestErrorSummary: null,
    };
    try {
      await writeFile(
        join(outputDir, "sources.json"),
        `${JSON.stringify([{ id: source.id, health }], null, 2)}\n`,
      );

      const [summary] = await refreshSourceMetadata([source], outputDir);

      expect(summary).toMatchObject({
        id: "fi-traficom",
        authority: {
          name: "Finnish Transport and Communications Agency Traficom",
          level: "AUTHORITATIVE",
        },
        publication: { machineReadableUrl: null, verifiedAt: "2026-07-25" },
        official: true,
        reuse: {
          status: "licensed",
          licence: {
            name: "CC BY 4.0",
            url: "https://traficom.fi/en/transport-system/geoinformationsmaterial/use-and-licences-data",
          },
          attributionNotice: expect.stringContaining("Traficom"),
          redistributionAllowed: true,
        },
        health,
      });
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  it("serializes structured Irish reuse metadata", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "open-idro-irish-metadata-"));
    const source = (await loadSourceDefinitions()).find((candidate) => candidate.id === "ie-tii");
    if (!source) throw new Error("Expected the Irish source definition.");
    const health = {
      stale: false,
      recordCount: 26,
      lastAttemptedRetrieval: "2026-07-24T00:00:00.000Z",
      lastSuccessfulRetrieval: "2026-07-24T00:00:00.000Z",
      checksum: "irish-checksum",
      freshness: "current",
      latestErrorSummary: null,
    };
    try {
      await writeFile(
        join(outputDir, "sources.json"),
        `${JSON.stringify([{ id: source.id, health }], null, 2)}\n`,
      );

      const [summary] = await refreshSourceMetadata([source], outputDir);

      expect(summary).toMatchObject({
        id: "ie-tii",
        authority: {
          name: "Transport Infrastructure Ireland",
          level: "AUTHORITATIVE",
        },
        publication: { machineReadableUrl: null, verifiedAt: "2026-12-04" },
        official: true,
        reuse: {
          status: "licensed",
          licence: {
            name: "Government copyright, reproduction with acknowledgement",
            url: "https://www.zevi.ie/terms-conditions",
          },
          attributionNotice:
            "Source: Transport Infrastructure Ireland IDRO public register, published on zevi.ie",
          redistributionAllowed: true,
        },
        health,
      });
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });
});
