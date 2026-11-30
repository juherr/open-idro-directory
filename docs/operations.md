# API Operations

Rollback does not require re-scraping sources. Git contains the canonical dataset history, and D1 keeps at least the active release plus the previous release.

Rollback steps:

1. Identify the previous retained `dataset_releases.id`.
2. Run `UPDATE active_dataset SET dataset_release_id = '<release-id>' WHERE singleton = 1;`.
3. Verify `/api/v1/health`, `/api/v1/dataset`, one known source, and one known party.
4. Redeploy a previous Worker version only if API code changed incompatibly.

Free-tier assumptions verified from Cloudflare documentation on 2026-06-15:

- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/):
  Workers Free has 100,000 requests per day, 10 ms CPU, 128 MB memory, 50
  subrequests per request, and 3 MB Worker size.
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/): D1 Free
  has 10 databases, 500 MB per database, 5 GB storage per account, 50 queries
  per Worker invocation, 100 bound parameters per query, and 30 second maximum
  SQL query duration.

Design implications:

- Use indexed exact lookups and bounded cursor pagination.
- Cap `limit` at 200.
- Avoid runtime scraping and dynamic export generation.
- Cache public GET responses with dataset-versioned ETags.

## Browser Suite

`bun run web:e2e` runs the Playwright scenarios of `tests/e2e/` in headless
Chromium. Playwright runs under Node, not Bun. Install the browser once per
machine with `npx playwright install chromium`.

The suite has two targets, each a Playwright project:

- `legacy`, the frontend of `apps/api`, on `http://127.0.0.1:8788`
  (`E2E_LEGACY_PORT`);
- `astro`, the website of `apps/web`, on `http://127.0.0.1:8789`
  (`E2E_ASTRO_PORT`).

`E2E_TARGETS` (`legacy,astro` by default) selects the targets: their
servers and their projects. Playwright starts every `webServer` whatever
`--project` says, so a run of one target sets `E2E_TARGETS` rather than
`--project` alone; a `--project` outside `E2E_TARGETS` fails with « Project(s)
not found ».

Without `E2E_BASE_URL`, the Playwright `webServer`s build the sites under
test themselves, then stop them at the end of the run:

1. The first selected server deletes `build/e2e/fixture/` and writes the
   fixture of `tests/e2e/fixtures/dataset.ts` there, once per run.
2. It builds the D1 import bundle of that fixture with
   `packages/registry-import`.
3. It applies the migrations and the import to a local D1 persisted in
   `build/e2e/fixture/d1`.
4. `legacy` starts `wrangler dev` against that state. `astro` builds
   `apps/web`, then starts one `wrangler dev` with two configurations,
   `apps/web/dist/server/wrangler.json` then `apps/api/wrangler.jsonc`: the
   website is served on the port and the API runs in the same process as a
   secondary Worker that only the `API` binding reaches, on the same state.
   The binding can therefore never reach another checkout's API through the
   machine-wide dev registry.

Each `wrangler dev` gets an inspector port 1000 above its HTTP port (9788 and
9789 by default), never the 9229 of `api:dev`. Before the scenarios, the
`legacy-fixture` and `astro-fixture` setup projects read the 28 « Voltline »
parties of the fixture through each target's own origin.

The run never reads `data/` and never writes to `build/cloudflare` or to the
`.wrangler/state` that `api:dev` uses. The ports must be free: the suite
refuses to reuse a server it did not start. To run a suite from another
checkout while one is running, give it other ports:
`E2E_LEGACY_PORT=8798 E2E_ASTRO_PORT=8799 bun run web:e2e`. Within one
checkout, the runs share `build/e2e/` (the first server deletes
`build/e2e/fixture/`, D1 included), the report directories and
`apps/web/dist`: run its targets in sequence, or in one invocation, never as
two parallel invocations.

```bash
bun run web:e2e                                                 # both targets
E2E_TARGETS=legacy bun run web:e2e                              # legacy only
E2E_TARGETS=astro bun run web:e2e -- tests/e2e/landing.spec.ts  # one file, one target
bun run web:e2e -- -g "stays in France"                         # one scenario
npx playwright show-report build/e2e/report                     # last HTML report
```

Scenarios of a page the Astro site does not serve yet carry the
`@legacy-pending-astro` tag and run on `legacy` only; scenarios of behaviour
only the Astro site has carry `@astro-only` and run on `astro` only. The tags
live in `tests/e2e/support/tags.ts`, with their reason; `--list` on a project
shows what it runs.

`E2E_TARGETS=astro E2E_BASE_URL=<origin> bun run web:e2e` runs the scenarios
of one target against a site that is already running, and starts no server.
A site is one target, so `E2E_TARGETS` must name exactly one: the config
fails at once otherwise, since the `legacy` project would run its
`@legacy-pending-astro` scenarios on an Astro site, and both projects the
same scenarios on a legacy one. The scenarios assert fixture names and
counts, so that site must serve the same fixture.

CI runs the `legacy` target in the `e2e` job and the `astro` target in the
`e2e-astro` job of `.github/workflows/ci.yml`. When one fails, it uploads the
HTML report and the traces as the `playwright-report` or
`playwright-report-astro` artifact.

`bun run web:e2e:transition` runs the deployment-transition scenarios of
`tests/e2e/transition/` apart from the suite (CI job `e2e-transition`): one
proxy origin on `E2E_TRANSITION_PORT` (8790, servers on the next three ports)
routes each request to `apps/api` or to one of two builds of `apps/web`
following `tests/operations/route-table.ts`, and a returning browser crosses
the cutover, its rollback and a website deploy. It writes `build/e2e/transition/`
and rebuilds `apps/web/dist`, so do not run it beside `web:e2e` in one checkout.

## Partial Source Failures

A registry that cannot be fetched or parsed no longer stops the run. The failing
source keeps the records it was last published with, is marked `stale` in
`data/sources.json` with the reported error and the date it last answered, and is
listed under "Failed sources" at the top of `build/change-summary.md` and of the
pull request body. The sources that answered are still published.

The run only fails when registry validation reports an error, or when every
selected source failed: the two cases where the published result cannot be
trusted.

A stale source is an outage to investigate, not an accepted state. Its records
keep their previous retrieval timestamps and grow older with every run.

## Reading The Change Summary

`build/change-summary.md` reports, per source, what the run changed and what it
found: `Unreadable values` counts the raw values no connector could read, and
`Cross-register listings` counts the identifiers the register publishes for a
country it does not cover, which are published as listings. Unreadable values
are zero for a healthy source; listings are a normal part of some registers. The
values themselves are listed in the per-source details block; the pull-request
body keeps the counts only, so it stays within GitHub's size limit.

A refused value never becomes a record, so nothing in the added/updated/removed
counts would otherwise mention it -- a register could start publishing unreadable
rows and the summary would report no change at all. Listings are records, but
the diff lines only show the ones that changed.

## Cross-Register Listings

`data/reports/out-of-jurisdiction.json` lists the cross-register listings the
published records hold: the identifiers each register publishes for a country
it does not cover, grouped by that register. Every group carries the
organisation behind the register and its landing page, and every identifier
names the registry appointed for its country, so a listing can be compared from
both ends. `firstDetectedAt` and `lastDetectedAt` are the earliest
`source.firstSeenAt` and the latest `source.lastSeenAt` of the identifier's
records in that register; an identifier listed under several roles appears
once.

The report follows the published records. A register that stops listing an
identifier drops it from `data/registry.*` and from the report. Only a full
build writes the report; a run restricted with `--source` leaves it as it was.
Entries recorded before foreign identifiers became listings stay in the
`outOfJurisdiction` bucket of `data/registry-invalid.json`, which no build adds
to any more.

A listing is not a finding against the identifier: the observing register does
not issue it, and the report says nothing about its standing with its issuer.

When raising one of these with a registry operator, describe the identifier and
the registers concerned, not the quality of the organisation's work.

## Source Metadata Only

Run `bun run directory sources` after changing source authority, provenance,
verification, or reuse configuration without fetching or rebuilding registry
records. The command preserves existing source health and retrieval timestamps,
and updates only `data/sources.json`.
