# Repository Guidelines

## Project Structure & Module Organization

This repository is a TypeScript pipeline for aggregating e-mobility IDRO registry data.

- `src/`: application code, CLI, connectors, domain models, validation, HTTP, filesystem, and serialization.
- `src/connectors/<source-id>/`: one isolated connector per upstream registry.
- `config/sources/*.yaml`: source descriptors, provenance URLs, roles, and safety thresholds.
- `data/`: generated registry exports (`registry.json`, `registry.csv`, `sources.json`, `stats.json`).
- `data/raw/`: raw snapshots; most are ignored except tracked fixtures required by the project.
- `tests/unit/` and `tests/integration/`: Vitest suites.
- `tests/fixtures/`: deterministic source fixtures.
- `docs/`: architecture, data model, source policy, and source onboarding notes.
- `apps/api/`: read-only Cloudflare Worker (Hono + D1) serving `/api/v1`, `/docs` and `/openapi.json`; any other path answers a JSON 404 `ROUTE_NOT_FOUND`. Tests in `apps/api/tests/`. See `docs/api-architecture.md`.
- `apps/web/`: the Astro website on its own Worker (`open-idro-directory-web`, `@astrojs/cloudflare`), which serves `idro.juherr.dev`: the landing page, the explorer and the country pages (epic #137). It reads the public API only, through the `API` service binding in SSR and same-origin `/api/v1` in the browser, never D1; on `workers.dev` and in `web:dev` it proxies `/api/*`, `/docs` and `/openapi.json` to that binding. Tests in `apps/web/tests/`. See `docs/decisions/0001-astro-web-frontend.md`.
- `docs/decisions/`: architecture decision records.
- `packages/registry-import/`: builds the D1 import bundle from `data/` (see `docs/d1-import.md`); `packages/registry-model/`: the registry types it shares; `packages/api-client/`: the typed client of the public API that `apps/web` uses.

## Build, Test, and Development Commands

Use Bun as the package manager.

- `bun install --frozen-lockfile`: install dependencies as CI does. If it fails, `bun.lock` is out of sync with `package.json`: regenerate it with `bun install` and commit it on its own, rather than leaving a rewritten lockfile in the tree.
- `bun run build`: run TypeScript compilation.
- `bun run test`: run Vitest once.
- `bun run check`: run VitePlus format/lint/type checks, pipeline and API tests, the API type check, registry validation, the D1 import bundle build, then the web type check, tests and build.
- `bun run directory fetch --source <id>`: fetch one source snapshot.
- `bun run directory build`: normalize enabled sources and write `data/`.
- `bun run directory update --source <id>`: fetch, build, validate, and write a change report. The sources the run did not rebuild keep their published records and health.
- `bun run directory validate`: validate generated registry data.
- `bun run directory:non-idrr`: read the enabled observation sources (live fetch, e.g. the TII DXP) and rewrite `data/reports/` (non-IDRR reports, `ie-dxp-reconciliation.json`, `source-health.json`); a failing source turns `stale` and the command still exits 0. Run it locally only with `git status --short data` empty (commit or set aside your own changes first, never discard them), then undo only what it wrote: restore the files it rewrote (`git restore --source=HEAD -- <those paths>`), delete the files it created, and do not commit them.
- `bun run api:test` / `bun run api:typecheck`: API tests and type check.
- `bun run api:build-import` only writes the bundle (`build/cloudflare/`); it exits 0 even when `import.sql` would fail on D1. To prove an import change, apply `apps/api/migrations/*.sql` then `import.sql` to a scratch SQLite database under `.context/`.
- `bun run api:migrate:local`, `bun run api:import:local`, then `bun run api:dev`: run the Worker locally on a D1 database loaded from `data/`; `bun run api:smoke:local` checks it.
- `bun run web:dev`: run the website with `astro dev`, with this checkout's API as an auxiliary Worker in the same process, on the local D1 state of `api:dev` (load it with `api:migrate:local` and `api:import:local` first). Do not start `api:dev` or another `wrangler dev` next to it to serve the `API` binding: the machine-wide dev registry can bind it to another checkout's API.
- `bun run web:build` / `bun run web:test` / `bun run web:typecheck`: build the website, run its tests, and type-check it (`astro sync && tsc`).
- `bun run web:e2e`: run the Playwright browser suite (`tests/e2e/`, Chromium, under Node) against the website of apps/web, built and served on a fixture D1 on port `E2E_ASTRO_PORT` (8789); see `docs/operations.md`.
- `bun run web:e2e:transition`: run the website-deploy scenario (`tests/e2e/transition/`) through one proxy origin on ports 8790-8793 (`E2E_TRANSITION_PORT`); it rebuilds `apps/web/dist`, so never beside `web:e2e` in one checkout.
- `bun run ops:deploy-transition -- --base-url <origin> --record <file>` before a website deploy, then `--verify <file>` after it: check that returning browsers get revalidated HTML and every referenced `/_astro/*` asset.
- A local `bun run directory update` (to preview a change report) rewrites tracked files in `data/` and `build/change-summary.md` and creates `build/change-summary-pr.md`. Run it only with `git status --short data build` empty (commit or set aside your own changes first, never discard them), then undo only what it wrote before committing: restore the files it rewrote (`git restore --source=HEAD -- <those paths>`) and delete `build/change-summary-pr.md`.
- `bunx vp fmt --check <file>`: check the formatting of a docs-only change; `vp check` on Markdown files alone fails with "No files found to lint".

The Irish `ie-tii` connector parses a PDF register and requires `pdftotext`
from Poppler (`brew install poppler` on macOS, `apt-get install poppler-utils`
on Ubuntu).

## Coding Style & Naming Conventions

The project uses TypeScript ESM and VitePlus for formatting, linting, and type checks. Keep code ASCII unless an upstream fixture or organization name requires Unicode. Prefer small connector-specific modules: `<name>.connector.ts`, `<name>.parser.ts`, and `<name>.types.ts`. Source IDs use lowercase kebab-case, for example `dk-fstyr`.

Run `bunx vp check --fix` or `bun run format` before committing when formatting fails.

Before changing caching in `apps/api`, read the caching part of `docs/api-architecture.md`: handlers run before any cache header so an error is never cached or answered `304`, errors carry `Cache-Control: no-store` and no ETag, and ETags cover the release id and the dataset checksum (`datasetValidator`).

In `apps/web`, logic lives in `.ts` modules, typed and unit-tested; `.astro` files hold markup and thin wiring only. `web:typecheck` does not type-check `.astro` files: `astro check` refuses TypeScript 7 (follow-up #146). Do not import Astro's virtual modules (`astro:middleware`, `astro:*`) from type-checked `.ts` files: CI runs `vp check` on a fresh checkout, before `astro sync` generates `.astro/`, so their types are missing there; import types from the `astro` package instead (for example `MiddlewareHandler`).

## Testing Guidelines

Tests use Vitest. Add focused unit tests for every parser and normalizer, with fixtures under `tests/fixtures/<source-id>/`. Cover malformed rows, duplicate identifiers, role mapping, source URLs, and generated key formats. Run `bun run test` for tests only, or `bun run check` before finalizing.

API tests live in `apps/api/tests/`. Run one file with `bun run api:test -- tests/<file>` and pair it with `bun run api:typecheck`: Vitest does not type-check, so a type error otherwise surfaces only in `bun run check`.

The fake D1 of `apps/api/tests/support/api-fixtures.ts` matches SQL strings and cannot filter: test filters and pagination on the migrated SQLite of `tests/support/sqlite-d1.ts`, and give every new query a case in `tests/query-plans.test.ts`, which fails on a full scan. A malformed party answers `422 UNSUPPORTED_IDENTIFIER`, a bad query parameter `400 INVALID_QUERY`. An API schema bump changes `SCHEMA_VERSION` (`apps/api/src/domain/constants.ts`), `API_SCHEMA_VERSION` (`packages/registry-import/src/types.ts`) and the pin in `apps/api/tests/issuing.test.ts`.

Browser scenarios live in `tests/e2e/*.spec.ts` and run with `bun run web:e2e` (once per machine: `npx playwright install chromium`), not in `bun run check`; CI runs them in the `e2e` job. They read the fixture of `tests/e2e/fixtures/dataset.ts`, never `data/`, and assert visible text and roles rather than CSS classes. Run one file with `bun run web:e2e -- tests/e2e/<file>`; when another suite may be running, set another `E2E_ASTRO_PORT` value. `E2E_BASE_URL` points the suite at a site you started yourself, which must serve that fixture: `E2E_BASE_URL=<origin> bun run web:e2e`.

A fixture captured verbatim from an upstream response must be listed in `fmt.ignorePatterns` in `vite.config.ts`. Formatting rewrites escaping and quoting, so a formatted capture stops matching what the source actually serves and the parser is then tested against something that does not exist.

PDF connectors (`ie-tii`, `pt-mobie`) are tested on `{ "text": ... }` fixtures instead of PDFs. The `ie-tii` ones hold the verbatim `pdftotext -layout` output, whose column positions are the test data, so they are listed in `fmt.ignorePatterns`. Before trusting a layout fixture captured on macOS, compare it with Ubuntu's `poppler-utils`, the version CI installs.

## Commit & Pull Request Guidelines

Commits must follow Conventional Commits, enforced by commitlint. Use messages such as `feat: add Danish IDRO registry support` or `fix: preserve registry source URLs`.

Pull requests should describe the source, provenance URL, data format, generated record counts, safety implications, and validation results. Link related issues when available. Include screenshots only for UI changes.

## Source & Data Safety

The generated datasets in `data/` are published by the scheduled update workflow, not by hand: a code or connector change should not carry a full `data/` rebuild, whose diff is dominated by refreshed timestamps. When a change alters a source descriptor, run `bun run directory sources` to refresh `data/sources.json` metadata without rebuilding records, and let the next scheduled run republish the datasets.

A descriptor change also needs `bun run docs:sync` (README sources table) and updates to the tests that pin the published catalog: `tests/unit/source-definition.test.ts`, `tests/unit/serialization.test.ts` and `packages/registry-import/src/bundle.test.ts`. A change consumers can see in `data/`, `sources.json` or the API gets a `CHANGELOG.md` `[Unreleased]` entry.

Before changing a source URL, follow the authority's `homepageUrl` (`config/authorities/<id>.yaml`) to the page that links the current edition: the issue or the previous descriptor may name a superseded file. Name that listing page in the descriptor `notes`.

Prefer official APIs or downloads before HTML parsing. Preserve upstream provenance in each record. Do not weaken safety thresholds to bypass failures; investigate stale sources, mass changes, and fallback pages. Read `docs/adding-a-source.md` and `docs/source-policy.md` before adding a new registry.

A descriptor whose `registry.observationType` is not `OFFICIAL_ASSIGNMENT` or `OFFICIAL_DIRECTORY_ENTRY` is an observation source (`isRegistrySource`): it never enters the registry build, `sources.json` or the README table, and is read only by `directory:non-idrr` through `createObservationConnector`. Its observations reach D1 only through `data/reports/non-idrr-observations.json`, imported into the `non_idrr_observations` table, never merged into parties, observations, conflicts or the release statistics. The loader keeps the two kinds apart: `loadSourceDefinitions()` returns the registers only and `loadObservationSourceDefinitions()` the observation sources, so consumers of the registers do not filter the catalog themselves; `loadSourceCatalog()` returns both from one scan and `loadSourceDefinition(id)` finds either kind. The pipeline boundaries enforce it (`assertRegistrySources`, `assertObservationSources`): `buildRegistry`, `fetchSources`, `refreshSourceMetadata` and the README table throw on an observation source, `collectObservations` on a register, so a test passes each the right kind. The loader fails an observation source whose parse error ratio exceeds `safety.maxParseErrorRatio`; its connector must also reject an empty feed as a parse error, as `ie-tii-dxp` does, so a 200 with no data never rewrites a report.

`data/reports/non-idrr-observations.json` is the non-IDRR snapshot: written by `src/application/non-idrr-observation-snapshot.ts`, validated at D1 import by the zod contract in `packages/registry-model`. A shape change updates both; the producer test `writes snapshots the D1 import's contract accepts` fails otherwise. A source that fails a run keeps its previous observations (`carriedOver`) and is listed in each report's `staleSources`: an entry missing under a stale source is not a resolution.
