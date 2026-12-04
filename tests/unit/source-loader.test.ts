import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi, type Mock } from "vitest";
import {
  loadObservationSourceDefinitions,
  loadSourceDefinition,
  loadSourceDefinitions,
} from "../../src/infrastructure/filesystem/source-loader.js";

const descriptor = (id: string, observationType = "OFFICIAL_ASSIGNMENT") => `
id: ${id}
name: Example register
authorityId: xx-authority
registry:
  url: https://example.org/register
  observationType: ${observationType}
  supportedRoles: [CPO]
publication:
  connector: ${id}
  machineReadableUrl: null
  refreshSchedule: weekly
  enabled: false
  verifiedAt: null
reuse:
  status: unspecified
  legalBasis: null
  licence: null
  attributionNotice: null
  redistributionAllowed: null
  notes: null
`;

const authority = `
id: xx-authority
name: Example authority
level: AUTHORITATIVE
jurisdictions:
  - XX
homepageUrl: https://example.org
`;

/** Loads the loader module against a temporary `config/` tree. */
async function withConfig(
  files: Record<string, string>,
  run: (
    loader: typeof import("../../src/infrastructure/filesystem/source-loader.js"),
    fromRoot: Mock<(...segments: string[]) => string>,
  ) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "open-idro-loader-"));
  try {
    await mkdir(join(root, "config", "sources"), { recursive: true });
    await mkdir(join(root, "config", "authorities"), { recursive: true });
    await writeFile(join(root, "config", "authorities", "xx-authority.yaml"), authority);
    for (const [file, content] of Object.entries(files)) {
      await writeFile(join(root, "config", "sources", file), content);
    }

    const fromRoot = vi.fn((...segments: string[]) => join(root, ...segments));
    vi.resetModules();
    vi.doMock("../../src/infrastructure/filesystem/paths.js", () => ({ fromRoot }));
    await run(await import("../../src/infrastructure/filesystem/source-loader.js"), fromRoot);
  } finally {
    vi.doUnmock("../../src/infrastructure/filesystem/paths.js");
    vi.resetModules();
    await rm(root, { recursive: true, force: true });
  }
}

describe("loadSourceDescriptors", () => {
  it("rejects the same source id declared in two files", async () => {
    await withConfig(
      {
        "a-example.yaml": descriptor("xx-example"),
        "b-example.yaml": descriptor("xx-example"),
      },
      async ({ loadSourceDescriptors }) => {
        await expect(loadSourceDescriptors()).rejects.toThrow(/Duplicate source id xx-example/);
      },
    );
  });

  it("rejects a register and an observation source sharing an id", async () => {
    await withConfig(
      {
        "a-example.yaml": descriptor("xx-example"),
        "b-example.yaml": descriptor("xx-example", "INFRASTRUCTURE_OBSERVATION"),
      },
      async ({ loadSourceDefinitions, loadObservationSourceDefinitions }) => {
        await expect(loadSourceDefinitions()).rejects.toThrow(/Duplicate source id xx-example/);
        await expect(loadObservationSourceDefinitions()).rejects.toThrow(
          /Duplicate source id xx-example/,
        );
      },
    );
  });
});

describe("the split source catalog", () => {
  it("partitions the catalog from one scan of config/sources", async () => {
    await withConfig(
      {
        "a-register.yaml": descriptor("xx-register"),
        "b-observation.yaml": descriptor("xx-observation", "INFRASTRUCTURE_OBSERVATION"),
      },
      async ({ loadSourceCatalog }, fromRoot) => {
        const catalog = await loadSourceCatalog();

        expect(catalog.registrySources.map((source) => source.id)).toEqual(["xx-register"]);
        expect(catalog.observationSources.map((source) => source.id)).toEqual(["xx-observation"]);
        const sourceScans = fromRoot.mock.calls.filter(
          (segments) => segments.join("/") === "config/sources",
        );
        expect(sourceScans).toHaveLength(1);
      },
    );
  });

  it("returns registry sources only from loadSourceDefinitions", async () => {
    const sources = await loadSourceDefinitions();

    expect(sources.map((source) => source.id)).not.toContain("ie-tii-dxp");
    expect(sources.map((source) => source.id)).toContain("ie-tii");
  });

  it("returns observation sources only from loadObservationSourceDefinitions", async () => {
    const sources = await loadObservationSourceDefinitions();

    expect(sources.map((source) => source.id)).toEqual(["ie-tii-dxp"]);
  });

  it("finds a source of either kind by id", async () => {
    await expect(loadSourceDefinition("ie-tii-dxp")).resolves.toMatchObject({
      id: "ie-tii-dxp",
    });
    await expect(loadSourceDefinition("ie-tii")).resolves.toMatchObject({ id: "ie-tii" });
    await expect(loadSourceDefinition("xx-missing")).rejects.toThrow(/Unknown source: xx-missing/);
  });
});
