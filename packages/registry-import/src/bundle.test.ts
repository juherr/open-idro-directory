import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { E2E_FIXTURE, writeE2eDataset } from "../../../tests/e2e/fixtures/dataset.js";
import {
  buildImportBundle,
  computeImportFingerprint,
  DISCREPANCY_KEY_WIDTH,
  type ImportBundle,
  toConflicts,
  toDiscrepancies,
  toImportSql,
  toObservations,
  toRegistryRows,
  writeImportBundle,
} from "./bundle.js";
import { computeReleaseStats } from "./stats.js";

describe("Cloudflare import bundle", () => {
  it("builds deterministic active-release rows from generated data", async () => {
    const bundle = await buildImportBundle();
    expect(bundle.release.record_count).toBe(bundle.observations.length);
    expect(bundle.manifest.files["observations.ndjson"]?.rows).toBe(bundle.observations.length);
    expect(bundle.countryStats.length).toBeGreaterThan(0);
    expect(bundle.manifest.files["country-stats.ndjson"]?.rows).toBe(bundle.countryStats.length);
    expect(bundle.countryStats[0]?.dataset_release_id).toBe(bundle.release.id);
    expect(bundle.parties.length).toBeGreaterThan(0);
    expect(bundle.observations[0]?.dataset_release_id).toBe(bundle.release.id);
    expect(bundle.sources.every((source) => source.reuse_status.length > 0)).toBe(true);
    expect(bundle.sources).not.toContainEqual(
      expect.objectContaining({ license_status: expect.anything() }),
    );
    expect(bundle.sources).toContainEqual(
      expect.objectContaining({
        id: "fi-traficom",
        reuse_status: "licensed",
        reuse_licence_name: "CC BY 4.0",
        reuse_licence_url:
          "https://traficom.fi/en/transport-system/geoinformationsmaterial/use-and-licences-data",
        reuse_attribution_notice: expect.stringContaining("Traficom"),
        reuse_redistribution_allowed: 1,
      }),
    );
    expect(bundle.sources).toContainEqual(
      expect.objectContaining({
        id: "ie-tii",
        reuse_status: "licensed",
        reuse_licence_name: "Government copyright, reproduction with acknowledgement",
        reuse_licence_url: "https://www.zevi.ie/terms-conditions",
        reuse_attribution_notice:
          "Source: Transport Infrastructure Ireland IDRO public register, published on zevi.ie",
        reuse_redistribution_allowed: 1,
      }),
    );
  });

  it("carries the roles each registry declares, including CPO-only and disabled ones", async () => {
    const bundle = await buildImportBundle();
    const roles = (id: string) =>
      bundle.sources.find((source) => source.id === id)?.supported_roles_json;

    expect(roles("at-ladestellen")).toBe('["CPO"]');
    expect(roles("cy-ems")).toBe('["CPO","EMSP"]');
  });

  it("reports a disabled source as disabled rather than stale", async () => {
    const bundle = await buildImportBundle();
    const cyprus = bundle.sources.find((source) => source.id === "cy-ems");

    expect(cyprus).toMatchObject({ health_status: "disabled", freshness_status: "disabled" });
  });

  it("emits one authority row per authority and takes levels from the descriptor", async () => {
    const bundle = await buildImportBundle();

    expect(bundle.authorities).toContainEqual(
      expect.objectContaining({
        id: "fi-traficom",
        name: "Finnish Transport and Communications Agency Traficom",
        level: "AUTHORITATIVE",
        homepage_url: expect.stringContaining("traficom.fi"),
      }),
    );

    // Every source resolves to a catalogued authority, and the catalog is not
    // simply one row per source -- it is keyed on the authority itself.
    const authorityIds = bundle.authorities.map((authority) => authority.id);
    expect(authorityIds).toEqual([...authorityIds].sort());
    expect(bundle.authorities.length).toBeLessThanOrEqual(bundle.sources.length);

    const finland = bundle.sources.find((source) => source.id === "fi-traficom");
    expect(finland).toMatchObject({
      authority_id: "fi-traficom",
      authority_level: "AUTHORITATIVE",
      observation_type: "OFFICIAL_ASSIGNMENT",
    });
    for (const source of bundle.sources) {
      expect(authorityIds).toContain(source.authority_id);
    }
  });

  it("carries a non-authoritative level that the old boolean could not express", () => {
    // The five-level taxonomy only differs from the old boolean when a source is
    // not AUTHORITATIVE. No published source is, so this uses a synthetic one --
    // reinstating `official ? "AUTHORITATIVE" : "SECONDARY"` fails here.
    const directory = {
      id: "eu-eafo",
      authority: { id: "eu-eafo", level: "SUPRANATIONAL_DIRECTORY", jurisdictions: ["FR"] },
      registry: { observationType: "OFFICIAL_DIRECTORY_ENTRY", jurisdictions: ["FR"] },
    } as never;
    const record = {
      key: "eu-eafo:FR:ABC:CPO",
      countryCode: "FR",
      partyId: "ABC",
      eMobilityId: "FRABC",
      role: "CPO",
      status: "ACTIVE",
      organization: { name: null, legalName: null, website: null },
      source: {
        registryId: "eu-eafo",
        official: true,
        sourceRecordId: null,
        sourceUrl: "https://example.org/register",
        sourceValue: "FRABC",
        firstSeenAt: "2026-01-01T00:00:00.000Z",
        lastSeenAt: "2026-01-01T00:00:00.000Z",
        retrievedAt: "2026-01-01T00:00:00.000Z",
      },
      metadata: {},
    } as never;

    const [observation] = toObservations([record], [directory], "release-1");

    expect(observation?.authority_level).toBe("SUPRANATIONAL_DIRECTORY");
    expect(observation?.observation_type).toBe("OFFICIAL_DIRECTORY_ENTRY");
  });

  it("takes observation authority levels from the descriptor, not from a boolean", async () => {
    const bundle = await buildImportBundle();
    const sourceById = new Map(bundle.sources.map((source) => [source.id, source]));

    // Regression guard: observation rows used to hardcode
    // `official ? "AUTHORITATIVE" : "SECONDARY"`, collapsing the five-level
    // taxonomy. Records covered by their source's authority must now carry the
    // level and observation type that source actually declares.
    for (const observation of bundle.observations) {
      const source = sourceById.get(observation.source_id);
      expect(source).toBeDefined();
      if (observation.authority_level === "SECONDARY") continue;
      expect(observation.authority_level).toBe(source?.authority_level);
      expect(observation.observation_type).toBe(source?.observation_type);
    }

    // EV Roam is authoritative for GB but only cross-registers IE identifiers,
    // so the per-record downgrade must survive the descriptor lookup.
    const evroamIe = bundle.observations.filter(
      (observation) => observation.source_id === "gb-evroam" && observation.country_code === "IE",
    );
    expect(evroamIe.length).toBeGreaterThan(0);
    for (const observation of evroamIe) {
      expect(observation.authority_level).toBe("SECONDARY");
      expect(observation.observation_type).toBe("OFFICIAL_DIRECTORY_ENTRY");
    }
  });

  it("writes D1 remote-compatible import SQL", async () => {
    await writeImportBundle();

    const sql = await readFile("build/cloudflare/import.sql", "utf8");
    expect(sql).not.toMatch(/\bBEGIN\s+TRANSACTION\b/i);
    expect(sql).not.toMatch(/\bSAVEPOINT\b/i);
    expect(sql).not.toMatch(/\bCOMMIT\b/i);
    expect(
      sql.startsWith(
        [
          "DELETE FROM active_dataset;",
          "DELETE FROM conflicts;",
          "DELETE FROM non_idrr_observations;",
          "DELETE FROM discrepancies;",
          "DELETE FROM observations;",
          "DELETE FROM party_roles;",
          "DELETE FROM parties;",
          "DELETE FROM sources;",
          "DELETE FROM authorities;",
          "DELETE FROM country_stats;",
          "DELETE FROM dataset_releases;",
        ].join("\n"),
      ),
    ).toBe(true);
    expect(sql).toContain("INSERT INTO active_dataset");
    expect(/INSERT INTO sources \([^)]*\bsupported_roles_json\b/.test(sql)).toBe(true);
  });

  it("imports the generated SQL into a database migrated with every migration", async () => {
    const bundle = await buildImportBundle();
    const db = await migratedDatabase();

    db.exec(toImportSql(bundle));

    const count = db.prepare("SELECT COUNT(*) AS count FROM observations").get() as {
      count: number;
    };
    expect(count.count).toBe(bundle.observations.length);
    const discrepancies = db.prepare("SELECT COUNT(*) AS count FROM discrepancies").get() as {
      count: number;
    };
    expect(discrepancies.count).toBe(bundle.discrepancies.length);
    // The committed dataset predates the observation and issuing blocks: the
    // kind is derived from the source, the confirmation stays NULL.
    const kinds = db
      .prepare("SELECT DISTINCT observation_kind AS kind FROM observations ORDER BY kind")
      .all() as Array<{ kind: string | null }>;
    expect(kinds.map((row) => row.kind)).not.toContain(null);
  });

  it("builds a bundle from another data directory into another output directory", async () => {
    const workDir = await mkdtemp(resolve(tmpdir(), "registry-import-"));
    try {
      const dataDir = resolve(workDir, "data");
      const outputDir = resolve(workDir, "bundle");
      const records = await writeE2eDataset(dataDir);

      const bundle = await buildImportBundle({ dataDir });
      await writeImportBundle(bundle, { outputDir });

      expect(bundle.observations).toHaveLength(records.length);
      expect(bundle.sources.map((source) => source.id).sort()).toEqual([
        "cy-ems",
        "de-bdew",
        "fr-afirev",
      ]);
      const sql = await readFile(resolve(outputDir, "import.sql"), "utf8");
      expect(sql).toContain("Shared Mobility Germany");
      const db = await migratedDatabase();
      db.exec(sql);
      const parties = db
        .prepare("SELECT country_code AS country, COUNT(*) AS count FROM parties GROUP BY 1")
        .all() as Array<{ country: string; count: number }>;
      expect(Object.fromEntries(parties.map((row) => [row.country, row.count]))).toEqual({
        DE: 2,
        FR: E2E_FIXTURE.voltlineCount + 3,
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});

describe("import fingerprint", () => {
  const commitA = { sha: "a".repeat(40), ref: "main" };
  const commitB = { sha: "b".repeat(40), ref: "main" };

  async function withE2eData<T>(run: (dataDir: string) => Promise<T>): Promise<T> {
    const workDir = await mkdtemp(resolve(tmpdir(), "registry-import-fingerprint-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      return await run(dataDir);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  it("is the same for the same data built at two commits", async () => {
    const [a, b] = await withE2eData(async (dataDir) => [
      await buildImportBundle({ dataDir, commit: commitA }),
      await buildImportBundle({ dataDir, commit: commitB }),
    ]);

    expect(a.release.id).not.toBe(b.release.id);
    expect(a.release.git_commit_sha).not.toBe(b.release.git_commit_sha);
    expect(a.release.import_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(b.release.import_fingerprint).toBe(a.release.import_fingerprint);
    expect(a.manifest.importFingerprint).toBe(a.release.import_fingerprint);
    expect(computeImportFingerprint(a)).toBe(a.release.import_fingerprint);
  });

  it("changes when a record of the dataset changes", async () => {
    const [before, after] = await withE2eData(async (dataDir) => {
      const before = await buildImportBundle({ dataDir, commit: commitA });
      const path = resolve(dataDir, "registry.json");
      const records = JSON.parse(await readFile(path, "utf8")) as Array<{
        organization: { name: string };
      }>;
      records[0]!.organization.name = "Renamed operator";
      await writeFile(path, JSON.stringify(records));
      return [before, await buildImportBundle({ dataDir, commit: commitA })];
    });

    expect(after.release.import_fingerprint).not.toBe(before.release.import_fingerprint);
  });

  // Each change below alters a row the import writes, or the statistics it
  // derives, without touching the release identity.
  const changes: Array<[string, (bundle: ImportBundle) => ImportBundle]> = [
    [
      "a source",
      (bundle) => ({
        ...bundle,
        sources: bundle.sources.map((row, index) =>
          index === 0 ? { ...row, name: `${row.name} (renamed)` } : row,
        ),
      }),
    ],
    [
      "an authority",
      (bundle) => ({
        ...bundle,
        authorities: bundle.authorities.map((row, index) =>
          index === 0 ? { ...row, notes: "changed" } : row,
        ),
      }),
    ],
    [
      "a party",
      (bundle) => ({
        ...bundle,
        parties: bundle.parties.map((row, index) =>
          index === 0 ? { ...row, preferred_name: "Renamed party" } : row,
        ),
      }),
    ],
    [
      "the conflicts",
      (bundle) => ({
        ...bundle,
        conflicts: [
          {
            key: "conflict-1",
            party_key: bundle.parties[0]!.key,
            role: "CPO",
            conflict_type: "NAME_MISMATCH",
            severity: "LOW",
            summary: "names differ",
            details_json: "{}",
            source_ids_json: "[]",
            detected_at: "2026-12-01T00:00:00.000Z",
            dataset_release_id: bundle.release.id,
          },
        ],
      }),
    ],
    [
      "the non-IDRR observations",
      (bundle) => ({
        ...bundle,
        nonIdrrObservations: [
          {
            ...({} as ImportBundle["nonIdrrObservations"][number]),
            key: "ie-tii-dxp:EMI3_OPERATOR_ID:IE:ESB:CPO:site-1",
            dataset_release_id: bundle.release.id,
          },
        ],
      }),
    ],
    [
      "the discrepancies",
      (bundle) => ({
        ...bundle,
        discrepancies: [
          {
            ...({} as ImportBundle["discrepancies"][number]),
            key: "000001",
            dataset_release_id: bundle.release.id,
          },
        ],
      }),
    ],
    [
      "the statistics (an observation's role)",
      (bundle) => ({
        ...bundle,
        observations: bundle.observations.map((row, index) =>
          index === 0 ? { ...row, role: row.role === "CPO" ? "EMSP" : "CPO" } : row,
        ),
      }),
    ],
    [
      "the country statistics",
      (bundle) => ({
        ...bundle,
        countryStats: bundle.countryStats.map((row, index) =>
          index === 0 ? { ...row, stats_json: row.stats_json.replace(/\d+/, "999") } : row,
        ),
      }),
    ],
    [
      "the generation time",
      (bundle) => ({
        ...bundle,
        release: { ...bundle.release, generated_at: "2030-01-01T00:00:00.000Z" },
      }),
    ],
    [
      "the importer version",
      (bundle) => ({ ...bundle, release: { ...bundle.release, importer_version: "9.9.9" } }),
    ],
    [
      "the schema version",
      (bundle) => ({ ...bundle, release: { ...bundle.release, schema_version: "9.9.9" } }),
    ],
  ];

  it.each(changes)("changes when %s changes", async (_, change) => {
    const bundle = await withE2eData((dataDir) => buildImportBundle({ dataDir, commit: commitA }));

    expect(computeImportFingerprint(change(bundle))).not.toBe(bundle.release.import_fingerprint);
  });

  it("is stored on the active release by the import SQL", async () => {
    const bundle = await withE2eData((dataDir) => buildImportBundle({ dataDir, commit: commitA }));
    const db = await migratedDatabase();

    db.exec(toImportSql(bundle));

    const row = db
      .prepare(
        "SELECT r.import_fingerprint AS fingerprint FROM active_dataset a " +
          "JOIN dataset_releases r ON r.id = a.dataset_release_id",
      )
      .get() as { fingerprint: string | null };
    expect(row.fingerprint).toBe(bundle.release.import_fingerprint);
  });
});

describe("non-IDRR observations", () => {
  const dxpSource = {
    sourceId: "ie-tii-dxp",
    name: "TII DXP",
    authorityLevel: "SECONDARY",
    observationType: "INFRASTRUCTURE_OBSERVATION",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    attributionNotice: "Source: Transport Infrastructure Ireland DXP",
    status: "stale",
    lastObservedAt: "2026-11-30T08:00:00.000Z",
  };

  function dxpObservation(overrides: {
    key: string;
    countryCode: string | null;
    partyId: string;
    carriedOver: boolean;
    sourceId?: string;
  }) {
    return {
      key: overrides.key,
      scheme: "EMI3_OPERATOR_ID",
      countryCode: overrides.countryCode,
      partyId: overrides.partyId,
      normalizedValue: `${overrides.countryCode ?? ""}${overrides.partyId}`,
      role: "CPO",
      status: "UNKNOWN",
      organization: {
        name: "ESB eCars",
        legalName: "ESB",
        website: "https://esb.ie",
      },
      source: {
        sourceId: overrides.sourceId ?? "ie-tii-dxp",
        authorityLevel: "SECONDARY",
        observationType: "INFRASTRUCTURE_OBSERVATION",
        sourceRecordId: "site-1",
        sourceValue: "IE*ESB",
        sourceUrl: "https://dxp.example.org/feed",
        evidenceUrl: "https://dxp.example.org/site-1",
        firstSeenAt: "2026-11-01T08:00:00.000Z",
        lastSeenAt: "2026-11-30T08:00:00.000Z",
        retrievedAt: "2026-11-30T08:00:00.000Z",
      },
      confidence: { score: 0.6, reasons: ["operator id in a public feed"] },
      metadata: {},
      carriedOver: overrides.carriedOver,
    };
  }

  const snapshot = {
    generatedAt: "2026-12-01T08:00:00.000Z",
    sources: [dxpSource],
    observations: [
      dxpObservation({
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:IE:ESB:CPO:site-1",
        countryCode: "IE",
        partyId: "ESB",
        carriedOver: true,
      }),
      dxpObservation({
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:ZZ:XYZ:CPO:site-2",
        countryCode: null,
        partyId: "XYZ",
        carriedOver: false,
      }),
    ],
  };

  async function withDataset<T>(
    observationSnapshot: unknown,
    run: (dataDir: string) => Promise<T>,
  ): Promise<T> {
    const workDir = await mkdtemp(resolve(tmpdir(), "registry-import-non-idrr-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      if (observationSnapshot !== undefined) {
        await mkdir(resolve(dataDir, "reports"), { recursive: true });
        await writeFile(
          resolve(dataDir, "reports/non-idrr-observations.json"),
          JSON.stringify(observationSnapshot),
        );
      }
      return await run(dataDir);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  it("maps each snapshot observation to a row with its source's licence", async () => {
    const bundle = await withDataset(snapshot, (dataDir) => buildImportBundle({ dataDir }));

    expect(bundle.nonIdrrObservations).toEqual([
      {
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:IE:ESB:CPO:site-1",
        dataset_release_id: bundle.release.id,
        party_key: "IE:ESB",
        scheme: "EMI3_OPERATOR_ID",
        country_code: "IE",
        party_id: "ESB",
        normalized_value: "IEESB",
        role: "CPO",
        status: "UNKNOWN",
        organization_name: "ESB eCars",
        organization_legal_name: "ESB",
        organization_website: "https://esb.ie",
        source_id: "ie-tii-dxp",
        source_name: "TII DXP",
        authority_level: "SECONDARY",
        observation_type: "INFRASTRUCTURE_OBSERVATION",
        source_record_id: "site-1",
        source_value: "IE*ESB",
        source_url: "https://dxp.example.org/feed",
        evidence_url: "https://dxp.example.org/site-1",
        first_seen_at: "2026-11-01T08:00:00.000Z",
        last_seen_at: "2026-11-30T08:00:00.000Z",
        last_observed_at: "2026-11-30T08:00:00.000Z",
        carried_over: 1,
        confidence: 0.6,
        licence: "CC BY 4.0",
        licence_url: "https://creativecommons.org/licenses/by/4.0/",
        attribution_notice: "Source: Transport Infrastructure Ireland DXP",
      },
      expect.objectContaining({
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:ZZ:XYZ:CPO:site-2",
        carried_over: 0,
      }),
    ]);
    expect(bundle.manifest.files["non-idrr-observations.ndjson"]?.rows).toBe(2);
  });

  it("leaves party_key NULL for an observation without a country code", async () => {
    const bundle = await withDataset(snapshot, (dataDir) => buildImportBundle({ dataDir }));
    const db = await migratedDatabase();

    db.exec(toImportSql(bundle));

    const rows = db
      .prepare(
        "SELECT key, party_key, country_code, carried_over FROM non_idrr_observations ORDER BY key",
      )
      .all();
    expect(rows).toEqual([
      {
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:IE:ESB:CPO:site-1",
        party_key: "IE:ESB",
        country_code: "IE",
        carried_over: 1,
      },
      {
        key: "ie-tii-dxp:EMI3_OPERATOR_ID:ZZ:XYZ:CPO:site-2",
        party_key: null,
        country_code: null,
        carried_over: 0,
      },
    ]);
  });

  it("builds a bundle with no rows when the snapshot is absent", async () => {
    await withDataset(undefined, async (dataDir) => {
      const outputDir = resolve(dataDir, "../bundle");
      const bundle = await buildImportBundle({ dataDir });
      await writeImportBundle(bundle, { outputDir });

      expect(bundle.nonIdrrObservations).toEqual([]);
      expect(bundle.manifest.files["non-idrr-observations.ndjson"]?.rows).toBe(0);
      const sql = await readFile(resolve(outputDir, "import.sql"), "utf8");
      expect(sql).toContain("DELETE FROM non_idrr_observations;");
      expect(sql).not.toContain("INSERT INTO non_idrr_observations");
      expect(await readFile(resolve(outputDir, "non-idrr-observations.ndjson"), "utf8")).toBe("");
    });
  });

  it("fails instead of importing no rows when the snapshot is corrupt", async () => {
    await withDataset(snapshot, async (dataDir) => {
      const path = resolve(dataDir, "reports/non-idrr-observations.json");
      const content = await readFile(path, "utf8");
      await writeFile(path, content.slice(0, content.length / 2));

      await expect(buildImportBundle({ dataDir })).rejects.toThrow(SyntaxError);
    });
  });

  it("fails instead of importing an observation as fresh when carriedOver is missing", async () => {
    const [first, ...rest] = snapshot.observations;
    const { carriedOver: _omitted, ...withoutCarriedOver } = first!;
    const malformed = { ...snapshot, observations: [withoutCarriedOver, ...rest] };

    await expect(
      withDataset(malformed, (dataDir) => buildImportBundle({ dataDir })),
    ).rejects.toThrow(/observations\.0\.carriedOver/);
  });

  it("fails when a snapshot field has the wrong type", async () => {
    const [first, ...rest] = snapshot.observations;
    const malformed = {
      ...snapshot,
      observations: [{ ...first!, confidence: { score: "0.6" } }, ...rest],
    };

    await expect(
      withDataset(malformed, (dataDir) => buildImportBundle({ dataDir })),
    ).rejects.toThrow(/observations\.0\.confidence\.score/);
  });

  it("fails when the snapshot has no observations list", async () => {
    const { observations: _omitted, ...malformed } = snapshot;

    await expect(
      withDataset(malformed, (dataDir) => buildImportBundle({ dataDir })),
    ).rejects.toThrow(/Malformed non-IDRR observation snapshot: observations/);
  });

  it("fails when the snapshot has no generatedAt", async () => {
    const { generatedAt: _omitted, ...malformed } = snapshot;

    await expect(
      withDataset(malformed, (dataDir) => buildImportBundle({ dataDir })),
    ).rejects.toThrow(/Malformed non-IDRR observation snapshot: generatedAt/);
  });

  it("fails when the snapshot generatedAt is not an ISO datetime", async () => {
    const malformed = { ...snapshot, generatedAt: "yesterday" };

    await expect(
      withDataset(malformed, (dataDir) => buildImportBundle({ dataDir })),
    ).rejects.toThrow(/Malformed non-IDRR observation snapshot: generatedAt/);
  });

  it("leaves registry parties, statistics and the dataset checksum unchanged", async () => {
    const without = await withDataset(undefined, (dataDir) => buildImportBundle({ dataDir }));
    const withObservations = await withDataset(snapshot, (dataDir) =>
      buildImportBundle({ dataDir }),
    );

    expect(withObservations.nonIdrrObservations).toHaveLength(2);
    // The import writes the observations, so only the fingerprint moves.
    expect(withObservations.release).toEqual({
      ...without.release,
      import_fingerprint: expect.not.stringMatching(`^${without.release.import_fingerprint}$`),
    });
    expect(withObservations.parties).toEqual(without.parties);
    expect(withObservations.partyRoles).toEqual(without.partyRoles);
    expect(withObservations.observations).toEqual(without.observations);
    expect(withObservations.sources).toEqual(without.sources);
    expect(withObservations.conflicts).toEqual(without.conflicts);
    expect(computeReleaseStats(withObservations)).toEqual(computeReleaseStats(without));
  });

  it("rejects an observation whose source the snapshot does not describe", async () => {
    const orphan = {
      ...snapshot,
      observations: [
        dxpObservation({
          key: "xx-unknown:EMI3_OPERATOR_ID:IE:ESB:CPO:site-1",
          countryCode: "IE",
          partyId: "ESB",
          carriedOver: false,
          sourceId: "xx-unknown",
        }),
      ],
    };

    await expect(withDataset(orphan, (dataDir) => buildImportBundle({ dataDir }))).rejects.toThrow(
      /xx-unknown/,
    );
  });
});

describe("discrepancies", () => {
  const removedEvidence = [
    {
      recordKey: "benelux-idro:PL:XYZ:CPO",
      registryId: "benelux-idro",
      retrievedAt: "2026-11-30T08:00:00.000Z",
      lastSeenAt: "2026-11-29T08:00:00.000Z",
      firstSeenAt: "2026-01-01T08:00:00.000Z",
      role: "CPO",
      status: "ACTIVE",
      organizationName: "Acme Energy",
      sourceValue: "PL*XYZ",
    },
  ];
  const unavailableEvidence = [
    {
      // The evidence is stored as the file writes it: key order, and a field
      // the import contract does not know, included.
      healthState: "UNAVAILABLE",
      futureField: { nested: true },
      registryId: "pl-eipa",
      recordKey: null,
      lastSeenAt: "2026-11-01T08:00:00.000Z",
      retrievedAt: null,
    },
  ];
  const report = {
    generatedAt: "2026-12-01T08:00:00.000Z",
    summary: { totalFindings: 2 },
    countries: [
      {
        countryCode: "PL",
        issuingRegistryIds: ["pl-eipa"],
        pairs: [
          {
            issuingRegistryId: "pl-eipa",
            observedRegistryId: "benelux-idro",
            findings: [
              {
                category: "NOT_FOUND_IN_ISSUING_REGISTER",
                severity: "high",
                confidence: "medium",
                countryCode: "PL",
                issuingRegistryId: "pl-eipa",
                observedRegistryId: "benelux-idro",
                identifier: {
                  countryCode: "PL",
                  partyId: "XYZ",
                  role: "CPO",
                  eMobilityId: "PL*XYZ",
                },
                issuingConfirmation: "NOT_FOUND",
                summary: "PL*XYZ is listed by benelux-idro but not by pl-eipa.",
                evidence: removedEvidence,
              },
            ],
          },
          {
            issuingRegistryId: "pl-eipa",
            observedRegistryId: "pl-eipa",
            findings: [
              {
                category: "SOURCE_UNAVAILABLE",
                severity: "medium",
                confidence: "high",
                countryCode: "PL",
                issuingRegistryId: "pl-eipa",
                observedRegistryId: "pl-eipa",
                identifier: null,
                issuingConfirmation: null,
                reason: "SOURCE_UNAVAILABLE",
                summary: "pl-eipa could not be read; its last retrieval is kept.",
                evidence: unavailableEvidence,
              },
            ],
          },
        ],
      },
    ],
  };

  async function withDataset<T>(
    discrepancyReport: unknown,
    run: (dataDir: string) => Promise<T>,
  ): Promise<T> {
    const workDir = await mkdtemp(resolve(tmpdir(), "registry-import-discrepancies-"));
    try {
      const dataDir = resolve(workDir, "data");
      await writeE2eDataset(dataDir);
      if (discrepancyReport !== undefined) {
        await mkdir(resolve(dataDir, "reports"), { recursive: true });
        await writeFile(
          resolve(dataDir, "reports/discrepancies.json"),
          typeof discrepancyReport === "string"
            ? discrepancyReport
            : JSON.stringify(discrepancyReport),
        );
      }
      return await run(dataDir);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  it("maps each finding to a row keyed by its ordinal in the report", async () => {
    const bundle = await withDataset(report, (dataDir) => buildImportBundle({ dataDir }));

    expect(bundle.discrepancies).toEqual([
      {
        key: "000001",
        dataset_release_id: bundle.release.id,
        party_key: "PL:XYZ",
        country_code: "PL",
        party_id: "XYZ",
        role: "CPO",
        e_mobility_id: "PL*XYZ",
        category: "NOT_FOUND_IN_ISSUING_REGISTER",
        severity: "HIGH",
        confidence: "medium",
        issuing_registry_id: "pl-eipa",
        observed_registry_id: "benelux-idro",
        issuing_confirmation: "NOT_FOUND",
        reason: null,
        summary: "PL*XYZ is listed by benelux-idro but not by pl-eipa.",
        evidence_json: JSON.stringify(removedEvidence),
      },
      {
        key: "000002",
        dataset_release_id: bundle.release.id,
        party_key: null,
        country_code: "PL",
        party_id: null,
        role: null,
        e_mobility_id: null,
        category: "SOURCE_UNAVAILABLE",
        severity: "MEDIUM",
        confidence: "high",
        issuing_registry_id: "pl-eipa",
        observed_registry_id: "pl-eipa",
        issuing_confirmation: null,
        reason: "SOURCE_UNAVAILABLE",
        summary: "pl-eipa could not be read; its last retrieval is kept.",
        evidence_json: JSON.stringify(unavailableEvidence),
      },
    ]);
    expect(bundle.manifest.files["discrepancies.ndjson"]?.rows).toBe(2);
  });

  it("imports the rows, evidence and source timestamps verbatim", async () => {
    const bundle = await withDataset(report, (dataDir) => buildImportBundle({ dataDir }));
    const db = await migratedDatabase();

    db.exec(toImportSql(bundle));

    const rows = db
      .prepare(
        "SELECT key, party_key, category, severity, evidence_json FROM discrepancies ORDER BY key",
      )
      .all();
    expect(rows).toEqual([
      {
        key: "000001",
        party_key: "PL:XYZ",
        category: "NOT_FOUND_IN_ISSUING_REGISTER",
        severity: "HIGH",
        evidence_json: JSON.stringify(removedEvidence),
      },
      {
        key: "000002",
        party_key: null,
        category: "SOURCE_UNAVAILABLE",
        severity: "MEDIUM",
        evidence_json: JSON.stringify(unavailableEvidence),
      },
    ]);
  });

  it("builds a bundle with no rows when the report is absent", async () => {
    await withDataset(undefined, async (dataDir) => {
      const outputDir = resolve(dataDir, "../bundle");
      const bundle = await buildImportBundle({ dataDir });
      await writeImportBundle(bundle, { outputDir });

      expect(bundle.discrepancies).toEqual([]);
      expect(bundle.manifest.files["discrepancies.ndjson"]?.rows).toBe(0);
      const sql = await readFile(resolve(outputDir, "import.sql"), "utf8");
      expect(sql).toContain("DELETE FROM discrepancies;");
      expect(sql).not.toContain("INSERT INTO discrepancies");
      expect(await readFile(resolve(outputDir, "discrepancies.ndjson"), "utf8")).toBe("");
    });
  });

  it("fails instead of importing no rows when the report is corrupt", async () => {
    const content = JSON.stringify(report);

    await expect(
      withDataset(content.slice(0, content.length / 2), (dataDir) =>
        buildImportBundle({ dataDir }),
      ),
    ).rejects.toThrow(SyntaxError);
  });

  it("fails when a finding does not match the contract", async () => {
    const malformed = structuredClone(report) as typeof report & {
      countries: Array<{ pairs: Array<{ findings: Array<Record<string, unknown>> }> }>;
    };
    malformed.countries[0]!.pairs[1]!.findings[0]!.category = "REMOVED";

    await expect(
      withDataset(malformed, (dataDir) => buildImportBundle({ dataDir })),
    ).rejects.toThrow(
      /Malformed discrepancy report: countries\.0\.pairs\.1\.findings\.0\.category/,
    );
  });

  it("fails when the report holds more findings than its keys can order", () => {
    const country = report.countries[0]!;
    const pair = country.pairs[0]!;
    // One shared finding, repeated one past the last ordinal the keys hold.
    const oversized = {
      ...report,
      countries: [
        {
          ...country,
          pairs: [
            {
              ...pair,
              findings: Array.from(
                { length: 10 ** DISCREPANCY_KEY_WIDTH },
                () => pair.findings[0]!,
              ),
            },
          ],
        },
      ],
    };

    expect(() => toDiscrepancies(oversized, "release")).toThrow(
      `Discrepancy report holds ${10 ** DISCREPANCY_KEY_WIDTH} findings`,
    );
  });

  it("changes the import fingerprint, and nothing else, when only the report changes", async () => {
    const commit = { sha: "a".repeat(40), ref: "main" };
    const changed = structuredClone(report);
    changed.countries[0]!.pairs[0]!.findings[0]!.evidence[0]!.lastSeenAt =
      "2026-11-30T08:00:00.000Z";
    const before = await withDataset(report, (dataDir) => buildImportBundle({ dataDir, commit }));
    const after = await withDataset(changed, (dataDir) => buildImportBundle({ dataDir, commit }));

    expect(after.release.import_fingerprint).not.toBe(before.release.import_fingerprint);
    expect(after.release).toEqual({
      ...before.release,
      import_fingerprint: after.release.import_fingerprint,
    });
    expect(after.parties).toEqual(before.parties);
    expect(after.observations).toEqual(before.observations);
    expect(computeReleaseStats(after)).toEqual(computeReleaseStats(before));
  });
});

describe("issuing confirmation and observation kinds", () => {
  const dkFstyr = summary("dk-fstyr", ["DK"]);
  const seEnergimyndigheten = summary("se-energimyndigheten", ["SE"]);
  const beneluxIdro = summary("benelux-idro", ["BE", "NL", "LU"]);
  const plEipa = summary("pl-eipa", ["PL"]);
  const gbEvroam = summary("gb-evroam", ["GB"], ["GB", "IE"]);
  const fiTraficom = summary("fi-traficom", ["FI"]);
  const sources = [dkFstyr, seEnergimyndigheten, beneluxIdro, plEipa, gbEvroam, fiTraficom];

  const monConfirmed = { country: "DK", confirmation: "CONFIRMED", confirmedBy: ["dk-fstyr"] };
  const dkMon = [
    record("dk-fstyr", "DK", "MON", {
      name: "Monta ApS",
      official: true,
      retrievedAt: "2026-01-01T00:00:00.000Z",
      observation: { kind: "ASSIGNMENT", observingJurisdiction: "DK" },
      issuing: monConfirmed,
    }),
    // Retrieved later than the Danish assignment: a newest-first tie-break
    // alone would take the Swedish listing's name.
    record("se-energimyndigheten", "DK", "MON", {
      name: "Monta AB",
      official: false,
      retrievedAt: "2026-02-01T00:00:00.000Z",
      observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "SE" },
      issuing: monConfirmed,
    }),
  ];

  it("keeps a Swedish listing of DK*MON apart from the Danish assignment", () => {
    const rows = toRegistryRows(dkMon, sources, "release-1");

    expect(rows.observations).toEqual([
      expect.objectContaining({
        source_id: "dk-fstyr",
        observation_kind: "ASSIGNMENT",
        observing_jurisdiction: "DK",
        authority_level: "AUTHORITATIVE",
        observation_type: "OFFICIAL_ASSIGNMENT",
      }),
      expect.objectContaining({
        source_id: "se-energimyndigheten",
        observation_kind: "CROSS_REGISTER_LISTING",
        observing_jurisdiction: "SE",
        authority_level: "SECONDARY",
        observation_type: "OFFICIAL_DIRECTORY_ENTRY",
      }),
    ]);
    expect(rows.partyRoles).toEqual([
      expect.objectContaining({
        party_key: "DK:MON",
        role: "CPO",
        issuing_confirmation: "CONFIRMED",
        issuing_confirmed_by_json: '["dk-fstyr"]',
        highest_authority_level: "AUTHORITATIVE",
        observation_count: 2,
      }),
    ]);
    expect(rows.parties).toEqual([
      expect.objectContaining({
        key: "DK:MON",
        preferred_name: "Monta ApS",
        highest_authority_level: "AUTHORITATIVE",
        observation_count: 2,
      }),
    ]);
  });

  it("keeps a Polish listing of NL*TNM apart from the Benelux assignment", () => {
    const issuing = { country: "NL", confirmation: "CONFIRMED", confirmedBy: ["benelux-idro"] };
    const rows = toRegistryRows(
      [
        record("pl-eipa", "NL", "TNM", {
          official: false,
          observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "PL" },
          issuing,
        }),
        record("benelux-idro", "NL", "TNM", {
          official: true,
          observation: { kind: "ASSIGNMENT", observingJurisdiction: "NL" },
          issuing,
        }),
      ],
      sources,
      "release-1",
    );

    expect(
      rows.observations.map((row) => [
        row.source_id,
        row.observation_kind,
        row.observing_jurisdiction,
        row.authority_level,
      ]),
    ).toEqual([
      ["benelux-idro", "ASSIGNMENT", "NL", "AUTHORITATIVE"],
      ["pl-eipa", "CROSS_REGISTER_LISTING", "PL", "SECONDARY"],
    ]);
    expect(rows.partyRoles[0]).toMatchObject({
      issuing_confirmation: "CONFIRMED",
      issuing_confirmed_by_json: '["benelux-idro"]',
      highest_authority_level: "AUTHORITATIVE",
    });
    expect(rows.parties[0]?.highest_authority_level).toBe("AUTHORITATIVE");
  });

  it("rates an identifier only listed outside its country as secondary", () => {
    // No source covers Norway: the Swedish listing is the only observation.
    const rows = toRegistryRows(
      [
        record("se-energimyndigheten", "NO", "ABC", {
          official: false,
          observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "SE" },
          issuing: { country: "NO", confirmation: "NO_ISSUING_SOURCE", confirmedBy: [] },
        }),
      ],
      sources,
      "release-1",
    );

    expect(rows.partyRoles).toEqual([
      expect.objectContaining({
        party_key: "NO:ABC",
        issuing_confirmation: "NO_ISSUING_SOURCE",
        issuing_confirmed_by_json: "[]",
        highest_authority_level: "SECONDARY",
      }),
    ]);
    expect(rows.parties[0]?.highest_authority_level).toBe("SECONDARY");
  });

  it("derives the kind of a record published without the blocks", () => {
    const rows = toRegistryRows(
      [
        record("fi-traficom", "FI", "ABC", { official: true }),
        record("gb-evroam", "IE", "XYZ", { official: false }),
      ],
      sources,
      "release-1",
    );

    expect(
      rows.observations.map((row) => [
        row.source_id,
        row.observation_kind,
        row.observing_jurisdiction,
        row.authority_level,
      ]),
    ).toEqual([
      ["fi-traficom", "ASSIGNMENT", "FI", "AUTHORITATIVE"],
      ["gb-evroam", "CROSS_REGISTER_LISTING", "GB", "SECONDARY"],
    ]);
    expect(rows.partyRoles.map((row) => [row.party_key, row.issuing_confirmation])).toEqual([
      ["FI:ABC", null],
      ["IE:XYZ", null],
    ]);
    expect(rows.partyRoles.every((row) => row.issuing_confirmed_by_json === null)).toBe(true);
    expect(rows.parties.map((row) => [row.key, row.highest_authority_level])).toEqual([
      ["FI:ABC", "AUTHORITATIVE"],
      ["IE:XYZ", "SECONDARY"],
    ]);
  });

  it("falls back on the official flag for a register sources.json does not describe", () => {
    const rows = toRegistryRows(
      [
        record("retired-register", "FI", "OLD", { official: true }),
        record("retired-register", "FI", "LST", { official: false }),
      ],
      sources,
      "release-1",
    );

    expect(
      rows.observations.map((row) => [
        row.party_key,
        row.observation_kind,
        row.observing_jurisdiction,
        row.authority_level,
        row.observation_type,
      ]),
    ).toEqual([
      ["FI:LST", null, null, "SECONDARY", "OFFICIAL_DIRECTORY_ENTRY"],
      ["FI:OLD", null, null, "AUTHORITATIVE", "OFFICIAL_ASSIGNMENT"],
    ]);
  });

  it("keeps the block a record of a register sources.json does not describe carries", () => {
    const rows = toRegistryRows(
      [
        record("retired-register", "FI", "OLD", {
          official: true,
          observation: { kind: "CROSS_REGISTER_LISTING", observingJurisdiction: "SE" },
        }),
      ],
      sources,
      "release-1",
    );

    expect(
      rows.observations.map((row) => [
        row.party_key,
        row.observation_kind,
        row.observing_jurisdiction,
        row.authority_level,
        row.observation_type,
      ]),
    ).toEqual([
      ["FI:OLD", "CROSS_REGISTER_LISTING", "SE", "SECONDARY", "OFFICIAL_DIRECTORY_ENTRY"],
    ]);
  });

  it("ignores an authority level the schema does not know when ranking", () => {
    const legacy = {
      ...(summary("legacy-register", ["FI"]) as object),
      authority: { id: "legacy-register", level: "LEGACY_LEVEL", jurisdictions: ["FI"] },
    } as never;
    const rows = toRegistryRows(
      [
        record("fi-traficom", "FI", "ABC", {
          official: true,
          observation: { kind: "ASSIGNMENT", observingJurisdiction: "FI" },
        }),
        record("legacy-register", "FI", "ABC", {
          official: true,
          observation: { kind: "ASSIGNMENT", observingJurisdiction: "FI" },
        }),
      ],
      [...sources, legacy],
      "release-1",
    );

    expect(rows.observations.map((row) => row.authority_level).sort()).toEqual([
      "AUTHORITATIVE",
      "LEGACY_LEVEL",
    ]);
    expect(rows.partyRoles[0]?.highest_authority_level).toBe("AUTHORITATIVE");
    expect(rows.parties[0]?.highest_authority_level).toBe("AUTHORITATIVE");
  });

  // The Swedish listing of DK*MON as the status policy publishes it: UNKNOWN,
  // with the ACTIVE its register published kept in the observation block.
  const rewrittenDkMon = [
    ...dkMon.filter((item: { source: { official: boolean } }) => item.source.official),
    record("se-energimyndigheten", "DK", "MON", {
      name: "Monta AB",
      official: false,
      status: "UNKNOWN",
      observation: {
        kind: "CROSS_REGISTER_LISTING",
        observingJurisdiction: "SE",
        status: "ACTIVE",
      },
      issuing: monConfirmed,
    }),
  ];

  it("keeps the upstream status of a policy-rewritten listing, NULL otherwise", () => {
    const rows = toRegistryRows(rewrittenDkMon, sources, "release-1");

    expect(
      rows.observations.map((row) => [row.source_id, row.status, row.upstream_status]),
    ).toEqual([
      ["dk-fstyr", "ACTIVE", null],
      ["se-energimyndigheten", "UNKNOWN", "ACTIVE"],
    ]);
  });

  it("round-trips the upstream status through the migrated schema", async () => {
    const bundle = await buildImportBundle();
    const rows = toRegistryRows(rewrittenDkMon, sources, bundle.release.id);
    const db = await migratedDatabase();

    db.exec(toImportSql({ ...bundle, ...rows, conflicts: [] }));

    expect(
      db
        .prepare(
          "SELECT source_id, status, upstream_status FROM observations WHERE party_key = 'DK:MON' ORDER BY source_id",
        )
        .all(),
    ).toEqual([
      { source_id: "dk-fstyr", status: "ACTIVE", upstream_status: null },
      { source_id: "se-energimyndigheten", status: "UNKNOWN", upstream_status: "ACTIVE" },
    ]);
  });

  it("round-trips the new columns through the migrated schema", async () => {
    const bundle = await buildImportBundle();
    const rows = toRegistryRows(dkMon, sources, bundle.release.id);
    const db = await migratedDatabase();

    db.exec(toImportSql({ ...bundle, ...rows, conflicts: [] }));

    expect(
      db
        .prepare(
          "SELECT issuing_confirmation, issuing_confirmed_by_json, highest_authority_level FROM party_roles WHERE party_key = 'DK:MON'",
        )
        .get(),
    ).toEqual({
      issuing_confirmation: "CONFIRMED",
      issuing_confirmed_by_json: '["dk-fstyr"]',
      highest_authority_level: "AUTHORITATIVE",
    });
    expect(
      db
        .prepare(
          "SELECT source_id, observation_kind, observing_jurisdiction FROM observations WHERE party_key = 'DK:MON' ORDER BY source_id",
        )
        .all(),
    ).toEqual([
      { source_id: "dk-fstyr", observation_kind: "ASSIGNMENT", observing_jurisdiction: "DK" },
      {
        source_id: "se-energimyndigheten",
        observation_kind: "CROSS_REGISTER_LISTING",
        observing_jurisdiction: "SE",
      },
    ]);
  });

  it("carries when and how fresh a confirmation is", () => {
    const issuing = {
      ...monConfirmed,
      confirmedAt: "2026-01-01T00:00:00.000Z",
      confirmingHealth: "STALE",
    };
    const rows = toRegistryRows(
      [record("dk-fstyr", "DK", "MON", { official: true, issuing })],
      sources,
      "release-1",
    );

    expect(rows.partyRoles[0]).toMatchObject({
      issuing_confirmation: "CONFIRMED",
      issuing_confirmed_at: "2026-01-01T00:00:00.000Z",
      issuing_confirming_health: "STALE",
    });
  });

  it("leaves the confirmation date and health NULL when nothing confirms", () => {
    const rows = toRegistryRows(
      [
        record("se-energimyndigheten", "NO", "ABC", {
          official: false,
          issuing: { country: "NO", confirmation: "NO_ISSUING_SOURCE", confirmedBy: [] },
        }),
        record("fi-traficom", "FI", "ABC", { official: true }),
      ],
      sources,
      "release-1",
    );

    expect(
      rows.partyRoles.map((row) => [
        row.party_key,
        row.issuing_confirmed_at,
        row.issuing_confirming_health,
      ]),
    ).toEqual([
      ["FI:ABC", null, null],
      ["NO:ABC", null, null],
    ]);
  });

  it("leaves them NULL for a confirmation published before they existed", () => {
    const rows = toRegistryRows(dkMon, sources, "release-1");

    expect(rows.partyRoles[0]).toMatchObject({
      issuing_confirmation: "CONFIRMED",
      issuing_confirmed_at: null,
      issuing_confirming_health: null,
    });
  });

  it("round-trips the confirmation date and health through the migrated schema", async () => {
    const bundle = await buildImportBundle();
    const issuing = {
      ...monConfirmed,
      confirmedAt: "2026-02-01T00:00:00.000Z",
      confirmingHealth: "CURRENT",
    };
    const rows = toRegistryRows(
      [record("dk-fstyr", "DK", "MON", { official: true, issuing })],
      sources,
      bundle.release.id,
    );
    const db = await migratedDatabase();

    db.exec(toImportSql({ ...bundle, ...rows, conflicts: [] }));

    expect(
      db
        .prepare(
          "SELECT issuing_confirmed_at, issuing_confirming_health FROM party_roles WHERE party_key = 'DK:MON'",
        )
        .get(),
    ).toEqual({
      issuing_confirmed_at: "2026-02-01T00:00:00.000Z",
      issuing_confirming_health: "CURRENT",
    });
  });
});

describe("conflict rows", () => {
  const ieTii = summary("ie-tii", ["IE"]);
  const plEipa = summary("pl-eipa", ["PL"]);
  const official = record("ie-tii", "IE", "CKE", { official: true });
  const conflict = (category: string, sourceId: string, observationKey: string) => ({
    category,
    sourceId,
    observationKey,
    officialKey: "ie-tii:IE:CKE:CPO",
    message: `${category} from ${sourceId}`,
  });

  it("imports only conflicts raised by a source sources.json describes", () => {
    // ie-tii-dxp is an observation source: it stays out of sources.json, and
    // two of its conflicts can share one observationKey (#183, #184).
    const rows = toConflicts(
      {
        generatedAt: "2026-12-04T00:00:00.000Z",
        conflicts: [
          conflict("OCPI_VS_EMI3_CONFUSION", "ie-tii-dxp", "ie-tii-dxp:IE:CKE:CPO"),
          conflict("IDENTIFIER_HOLDER_MISMATCH", "ie-tii-dxp", "ie-tii-dxp:IE:CKE:CPO"),
          conflict("IDENTIFIER_HOLDER_MISMATCH", "pl-eipa", "pl-eipa:IE:CKE:CPO"),
        ],
      },
      [official],
      [ieTii, plEipa],
      "release-1",
    );

    expect(rows.map((row) => [row.key, row.conflict_type])).toEqual([
      ["pl-eipa:IE:CKE:CPO", "IDENTIFIER_HOLDER_MISMATCH"],
    ]);
  });
});

async function migratedDatabase() {
  const migrationsDir = resolve(import.meta.dirname, "../../../apps/api/migrations");
  const db = new DatabaseSync(":memory:");
  for (const file of (await readdir(migrationsDir))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    db.exec(await readFile(resolve(migrationsDir, file), "utf8"));
  }
  return db;
}

function summary(id: string, jurisdictions: string[], authorityJurisdictions = jurisdictions) {
  return {
    id,
    authority: { id, level: "AUTHORITATIVE", jurisdictions: authorityJurisdictions },
    registry: { observationType: "OFFICIAL_ASSIGNMENT", jurisdictions },
  } as never;
}

function record(
  registryId: string,
  countryCode: string,
  partyId: string,
  options: {
    official: boolean;
    name?: string;
    retrievedAt?: string;
    status?: string;
    observation?: { kind: string; observingJurisdiction: string | null; status?: string };
    issuing?: {
      country: string;
      confirmation: string;
      confirmedBy: string[];
      confirmedAt?: string;
      confirmingHealth?: string;
    };
  },
) {
  const retrievedAt = options.retrievedAt ?? "2026-01-01T00:00:00.000Z";
  return {
    key: `${registryId}:${countryCode}:${partyId}:CPO`,
    countryCode,
    partyId,
    eMobilityId: `${countryCode}${partyId}`,
    role: "CPO",
    status: options.status ?? "ACTIVE",
    organization: { name: options.name ?? `${partyId} Ltd`, legalName: null, website: null },
    source: {
      registryId,
      official: options.official,
      sourceRecordId: null,
      sourceUrl: "https://example.org/register",
      sourceValue: `${countryCode}*${partyId}`,
      firstSeenAt: retrievedAt,
      lastSeenAt: retrievedAt,
      retrievedAt,
      ...(options.observation ? { observation: options.observation } : {}),
    },
    metadata: {},
    ...(options.issuing ? { issuing: options.issuing } : {}),
  } as never;
}
