# D1 Import

`packages/registry-import` builds a deterministic import bundle under `build/cloudflare`.

Generated files:

- `release.json`
- `authorities.ndjson`
- `sources.ndjson`
- `parties.ndjson`
- `party-roles.ndjson`
- `observations.ndjson`
- `conflicts.ndjson`
- `non-idrr-observations.ndjson`
- `country-stats.ndjson` (one row per country, from migration 0011)
- `discrepancies.ndjson` (one row per discrepancy finding, from migration 0012)
- `manifest.json`
- `checksums.sha256`
- `import.sql`

The bundle reads `data/registry.json`, `data/sources.json`, `data/stats.json`, and non-IDRR reports. Every registry record becomes an observation. An assignment by the register of the identifier's country carries its source's authority level and observation type; a listing of another country's identifier is `SECONDARY` and `OFFICIAL_DIRECTORY_ENTRY`. Parties and role projections are computed during import generation, not at request time: `highest_authority_level` is the strongest level among a party's or role's observations, and the preferred name comes from an assignment before any listing.

## Import fingerprint (migration 0010)

`apps/api/migrations/0010_release_import_fingerprint.sql` adds
`dataset_releases.import_fingerprint`. The bundle computes it
(`computeImportFingerprint` in `packages/registry-import/src/bundle.ts`) as the
sha256 of `import.sql` rendered with neutral values for the release identity:
the release id (on the release row, in every row's `dataset_release_id` and in
`active_dataset`), its commit and the fingerprint itself. Everything else the
import writes counts: every row of every table, the stored statistics, the
generation time, the Git ref, the schema version and the importer version. The
same `data/` built at two commits therefore has the same fingerprint, and any
change the import would write gives another one. The release row and
`manifest.json` (`importFingerprint`) carry it.

The API deploy reads the fingerprint of the active release after the
migrations (`scripts/ci/import-scope.ts`) and skips `import:remote` when it
matches the bundle's. A skipped import keeps the active release, so its id and
`git_commit_sha` name the commit of the last import, not the deployed one; the
deployed commit is the Worker's tag (`docs/cloudflare-deployment.md`). The
deploy imports when the fingerprints differ, when the active release has none
(any release imported before migration 0010), when there is no active
release, when the query fails, and when a dispatch sets `force_import`; see
`docs/operations.md`. A new table or column filled by `toImportSql` changes
the fingerprint, so the first deploy after it imports on its own.

To run the decision against the local database of `api:dev`:

```bash
bun run api:build-import
bun scripts/ci/import-scope.ts --local
```

## Non-IDRR observations (migration 0009)

`apps/api/migrations/0009_non_idrr_observations.sql` adds the
`non_idrr_observations` table. The bundle fills it from
`data/reports/non-idrr-observations.json`, the snapshot `directory:non-idrr`
writes, one row per observation keyed by its observation key; when the file
is absent the table is emptied and nothing else changes. A present file is
validated first against `nonIdrrObservationImportSnapshotSchema`
(`packages/registry-model`): invalid JSON or a malformed snapshot (a missing
`carriedOver` or `generatedAt`, a field of the wrong type) fails the bundle build, listing the
offending paths, since the import replaces the whole table. These rows are kept
apart from the registry: they feed no party, role, observation, conflict,
release statistic or dataset checksum, and the absence of an observation never
implies a deregistration.

- `party_key` is `CC:PID` like `parties.key`, `NULL` when the observation has
  no country code. There is no foreign key to `parties` or `sources`: an
  observation may name an identifier the registry does not hold.
- `source_name`, `licence`, `licence_url` and `attribution_notice` come from
  the snapshot's `sources` entry of the observation's source, since an
  observation source has no row in `sources`. An observation whose source has
  no entry fails the bundle build.
- `carried_over` is `1` when the source could not be read in the run and the
  observation was taken from the previous snapshot; `last_observed_at` is its
  `source.retrievedAt`, the date of the run that last read it.
- `idx_non_idrr_observations_party (dataset_release_id, party_key, key)`
  serves a keyset listing per party.

## Discrepancy findings (migration 0012)

`apps/api/migrations/0012_discrepancies.sql` adds the `discrepancies` table.
The bundle fills it from `data/reports/discrepancies.json` (`toDiscrepancies`
in `packages/registry-import/src/bundle.ts`), one row per finding; the report
itself is described in `docs/data-model.md` (« Discrepancy Report »). When the
file is absent the table is emptied and nothing else changes. A present file
is validated first against `discrepancyImportReportSchema`
(`packages/registry-model`): a report that fails the contract fails the
bundle build, since the import replaces the whole table.

- `key` is the finding's 6-digit zero-padded ordinal in report order
  (countries, then pairs, then findings), since the report has no natural key;
  `ORDER BY key` is report order. The bundle build throws on a report of more
  than 999,999 findings, which would no longer order as text.
- `party_key` is `CC:PID` like `parties.key`, `NULL` for a finding without an
  identifier. There is no foreign key to `parties`: a finding may name an
  identifier the registry does not hold.
- The rows reference `dataset_releases` with `ON DELETE CASCADE`, so the
  import of a commit before #120, which does not write this table, can still
  replace the release.
- Every index starts with `dataset_release_id` and ends with `key`: country,
  severity, category, issuing registry, observed registry, the registry pair
  and party. `docs/api-architecture.md` maps them to the API filters.
- The import fingerprint covers the table: it hashes the rendered `import.sql`,
  which holds every row.

## Upstream status (migration 0013)

`apps/api/migrations/0013_observation_upstream_status.sql` adds the nullable
`observations.upstream_status`: the record's `source.observation.status`, the
status its register published when the status policy rewrote `status`. It is
`NULL` on every other row, and on every row until the first import of a
dataset rebuilt with the field: the import does not derive it from
`metadata.statusPolicy`. The API serves it as `Observation.upstreamStatus`.

## Confirmation date and health (migration 0014)

`apps/api/migrations/0014_issuing_confirmed_at.sql` adds two nullable columns
to `party_roles`:

- `issuing_confirmed_at`: the role's `issuing.confirmedAt`, the latest
  `source.retrievedAt` among the records that confirm it;
- `issuing_confirming_health`: `issuing.confirmingHealth`, the best health
  (`CURRENT`, `STALE`, `UNAVAILABLE`) among the confirming registers.

Both are set only when `issuing_confirmation` is `CONFIRMED`. They are `NULL`
on every row until the first import after the migration, and stay `NULL` for
a confirmation published before the dataset carried them: the import copies
them from the issuing block and never derives them. The API serves them as
`roles[].issuing.confirmedAt` and `roles[].issuing.confirmingHealth`, `null`
meanwhile.

## Migration 0006

`apps/api/migrations/0006_issuing_confirmation.sql` adds four nullable columns:

- `party_roles.issuing_confirmation`: the record's `issuing.confirmation`, per
  role, since the confirmation depends on it;
- `party_roles.issuing_confirmed_by_json`: `issuing.confirmedBy` as a JSON
  array;
- `observations.observation_kind`: `ASSIGNMENT` or `CROSS_REGISTER_LISTING`;
- `observations.observing_jurisdiction`: the country of the register that
  published the observation.

The issuing country is `parties.country_code`, already present. All four columns
are `NULL` until the first import after the migration, and the confirmation
columns also stay `NULL` when the imported dataset predates the issuing block.
The API answers `null` for them meanwhile. Until that import,
`highest_authority_level` keeps the value the previous import wrote
(`AUTHORITATIVE` for every party); see the backward-compatibility notes in
`docs/api-reference.md`.

Commands:

```bash
bun run api:build-import
bun run --cwd packages/registry-import verify
bun run api:import:local
```

Failed checksum, row-count, uniqueness, or foreign-key checks must block activation. The generated SQL imports a release and then updates `active_dataset` in the same transaction.
