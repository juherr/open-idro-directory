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
- Keep D1 rows read per request small: the free tier stops at 5,000,000 rows
  read a day, and past it every API request fails with D1 error 7500 until
  midnight UTC. See the D1 read budget in
  [API architecture](api-architecture.md#d1-read-budget).

To see which queries spend the D1 quota, list the day's most expensive ones:

```bash
cd apps/api && bunx wrangler d1 insights open-idro-directory --time-period 1d --sort-by reads
```

Smoke loops, preview probes and browser suites aimed at production or at the
website preview read the production D1 through the API or its service binding,
and spend the same daily quota as visitors. Run repeated checks against a local
D1 (`bun run api:dev`, `bun run web:dev`) and keep the ones against production
to a few requests.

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

Besides the page scenarios, three files check the parity of the two targets
before the cutover (#143): `site-http.spec.ts` (content types, redirects,
`X-Dataset-Release`, the 404 of an unknown path, the head of each page, and
every internal link of the pages), `explorer-parity.spec.ts` (URL state,
identifier resolution, loading, empty and failed states, the browser
language, the keyboard path) and `accessibility.spec.ts` (a structural audit
through roles: language, one `h1`, landmarks, image alternatives, named
controls).

`tests/operations/frontend-perf.ts` compares the page loads of running
sites in headless Chromium: HTML TTFB and total, JS and CSS bytes, the
requests that finished OK, HTTP errors (status 400 or more), network
failures and the time to the first explorer row, as median and p90 over cold
runs, printed as a Markdown table. It has no thresholds, starts no server
and aborts the Google Fonts requests, which it counts apart. A failed request
makes a page look faster, so a run with an HTTP error or a network failure
counts as failed: the `Failed runs` column shows it in bold, and the script
names those rows on stderr and exits 1 after printing the table. Compare sites
serving the same data: the two targets started with the `webServer`
commands of `tests/e2e/support/targets.ts`, or two deployments.

```bash
bun tests/operations/frontend-perf.ts --legacy http://127.0.0.1:8818 \
  --astro http://127.0.0.1:8819 --runs 15
bun tests/operations/frontend-perf.ts --base-url https://<site> --runs 5
```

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

## Website deployment, cutover and rollback

`idro.juherr.dev` moves from the legacy frontend served by the API Worker
(`open-idro-directory-api`, `apps/api/public`) to the Astro website Worker
(`open-idro-directory-web`, `apps/web`) in #143. The topology is in
`docs/decisions/0001-astro-web-frontend.md`, the route table in
`tests/operations/route-table.ts`, the workflows and token scopes in
`docs/cloudflare-deployment.md`.

The site smoke test checks which frontend answers a host and that the API
paths bypass the website, whose proxy marks every response it forwards with
`X-Open-Idro-Proxy: web`:

```bash
bun tests/operations/site-smoke.ts --base-url <origin> --expect=astro|legacy [--allow-proxy] \
  [--astro-assets-dir <dir>]
```

It exits 0 when every check passes, 1 when one fails, 2 on a usage error.
`--allow-proxy` is for the `workers.dev` preview, where the website proxies
the API through its service binding. `--astro-assets-dir` names the `_astro`
directory of the build just deployed (`apps/web/dist/client/_astro`): the
first `.js` or `.css` file by name must answer `200`, with `Cache-Control`
containing `immutable` and a JavaScript or CSS content type. A directory with
no such file is a usage error. With `--expect=astro`, on the preview as in
production, the `/countries/fr/` canonical must be exactly
`https://idro.juherr.dev/countries/fr/` and its `hreflang` alternates must
share that origin and path: the website never publishes its own
`workers.dev` origin.

### Deployment order

1. **API routes.** Merge the change that adds the API's zone routes
   (`/api/*`, `/docs`, `/openapi.json` and the four legacy scripts) to
   `apps/api/wrangler.jsonc`. `deploy-api.yml` deploys it; the routes point at
   the Worker that already serves the host, so nothing changes for visitors.
   Check that the routes are listed on the API Worker (dashboard, Workers &
   Pages > `open-idro-directory-api` > Settings > Domains & Routes) and that
   `bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=legacy`
   passes.
2. **Website preview and `/_astro/*`.** `deploy-web.yml` deploys the website
   to `workers.dev` and attaches its only production route,
   `idro.juherr.dev/_astro/*`. The legacy pages never request `/_astro/`, so
   visitors see no change. Set the `WEB_PREVIEW_URL` variable to the URL its
   first deploy prints, then check
   `bun tests/operations/site-smoke.ts --base-url "$WEB_PREVIEW_URL" --expect=astro --allow-proxy`.
   Every deploy before the cutover then checks that the route wins over the
   API's Custom Domain: `deploy-web.yml` runs
   `bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=legacy --astro-assets-dir apps/web/dist/client/_astro`,
   so a hashed asset of the build it deployed must answer `200` with
   `immutable` on the production host, while the pages stay legacy. To check
   by hand:

   ```bash
   curl -s "$WEB_PREVIEW_URL/" | grep -o '/_astro/[^"]*\.js' | head -1
   curl -sSI https://idro.juherr.dev/_astro/<hash>.js   # 200, cache-control: ... immutable
   bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=legacy
   ```

   Record the deploy-transition probe before a second preview deploy and
   verify it after (`bun tests/operations/deploy-transition.ts --record`, then
   `--verify`; see its usage): a page loaded before a deploy must keep working
   after it, outside the version-skew window below.

3. **Cutover.** Only at the GO, merge the cutover change, which adds the
   `idro.juherr.dev/*` entry to the routes of `apps/web/wrangler.jsonc` and
   nothing else:

   ```jsonc
   "routes": [
     { "pattern": "idro.juherr.dev/_astro/*", "zone_name": "juherr.dev" },
     { "pattern": "idro.juherr.dev/*", "zone_name": "juherr.dev" },
   ],
   ```

   Keep `"workers_dev": true`: with a route, Wrangler would otherwise turn the
   preview off. `deploy-web.yml` deploys it, smoke-tests the preview, then
   production with `--expect=astro`. `tests/operations/wrangler-routes.test.ts`
   accepts these entries and refuses any other route on the website.

### Routes are added, never removed

The deploy token holds Zone, Workers Routes: Edit on the zone `juherr.dev`
only, not on All zones. Wrangler 4.169 first tries to replace the Worker's
whole route set (`PUT /accounts/<account>/workers/scripts/<script>/routes`);
with this token it falls back to adding each route through
`POST /zones/<zone>/workers/routes` and never deletes one
(`publishRoutesFallback`, `wrangler-dist/cli.js:60370-60421`). It also skips
the route call when the configuration has no zone route (`triggersDeploy`,
`cli.js:60899`). So a deploy adds routes and never removes any: removing a
route from a `wrangler.jsonc` detaches nothing. A route goes only through an
explicit deletion, in the dashboard (Workers & Pages > the Worker > Settings >
Domains & Routes) or through the API (see the rollback below).

### Checks after the cutover

- `bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=astro`
  passes: the pages come from Astro, the country page HTML is
  `public, max-age=0, must-revalidate`, and no API path carries the proxy
  marker.
- A query string moves an exact route to the website. Cloudflare matches a
  route against the whole URL, query included, and an exact pattern matches
  only the URL without one, so `/docs?...` and `/openapi.json?...` reach the
  website, which forwards them to the API through its binding with the proxy
  marker: they are still served, but depend on the website. A legacy script
  with a query (`/shared.js?...`, `/explorer.js?...`, `/explorer-core.js?...`,
  `/explorer-copy.js?...`) reaches the website too, which does not serve it and
  answers 404. This is a known limitation, not a defect to fix: no legacy
  document requests these scripts with a query (`apps/api/public/index.html`,
  `apps/api/public/explore/index.html`, `apps/api/src/http/pages/country-page.ts`
  and the imports of `apps/api/public/explorer.js` load them bare). `/api/*`
  ends with a wildcard, so the API keeps every `/api/` URL, query or not.
- The website never sees an API request. Run
  `bunx wrangler tail open-idro-directory-web --format pretty` (from
  `apps/web`, with a token that can read the Worker), request
  `/api/v1/health`, `/docs` and `/openapi.json` on `https://idro.juherr.dev`,
  and check that the tail logs zero invocations for these paths while the
  pages (`/`, `/countries/fr/`) do appear.
- **Monitoring.** Both Workers have Workers observability enabled
  (`observability.enabled`). In the dashboard, Workers & Pages > each Worker >
  Observability, watch the request count, the error rate and the 5xx of both
  Workers for the first day: the website's requests should replace the API's
  page requests, and the API should keep its `/api/*` volume.

### Browser-cache window

- A legacy country page cached before the cutover may be reused for up to 25 h
  (`max-age=3600, stale-while-revalidate=86400`). It loads `/shared.js`,
  `/explorer.js`, `/explorer-core.js` and `/explorer-copy.js`, which the
  website does not serve, so the API keeps exact routes for them until #144.
- Astro HTML is always revalidated (`public, max-age=0, must-revalidate`), so
  after a rollback a browser fetches the legacy page again at once.
- The legacy scripts' routes and the legacy frontend can go with #144, no
  earlier than 25 h after the cutover and once no rollback is expected:
  remove the routes from `apps/api/wrangler.jsonc` and from the route table
  together, then delete the four script routes of `open-idro-directory-api`
  explicitly, as in the rollback below. Removing them from the configuration
  is not enough: the next deploy leaves them attached.

### Version skew after a website deploy

Known limitation. After each website deploy, while the deploy propagates,
an HTML page and the `/_astro/*` requests it makes can be served by
different versions of the website. Cloudflare,
[Version skew and static assets](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/):
"Until the change reaches every location, locations can use different
deployment configurations." and "Uploading a file does not add it to other
versions' manifests." A script requested from a version that does not have
it answers `404`.

Observed on the `workers.dev` preview: a script `404` and an explorer left
uninitialized between 0 and 11 s after a deploy, in a loop that ran for
7 minutes, and once about 2 minutes after another deploy. Tabs already open
are not affected, since the build has no lazy-loaded chunks; a reload fixes
the page. Mitigations (carrying the previous build's assets, a two-phase
deploy) are tracked in #168.

### Rollback

Rollback walks back the cutover only; the API needs no redeploy, since it
still holds the Custom Domain and serves the legacy frontend. To put an older
build of either Worker back instead, see "Rolling back code" below.

Rollback is always the explicit deletion of the `idro.juherr.dev/*` route.
Reverting the cutover commit does **not** remove it: deploys add routes and
never remove any (see "Routes are added, never removed"). The
`idro.juherr.dev/_astro/*` route stays attached after a rollback; it is
harmless, since the legacy pages never request `/_astro/`.

1. **Delete the website route.** In the dashboard: Workers & Pages >
   `open-idro-directory-web` > Settings > Domains & Routes, remove
   `idro.juherr.dev/*` only. Through the API instead, with a token holding
   Zone, Workers Routes: Edit on `juherr.dev` (and Zone: Read to look the zone
   up):

   ```bash
   zone_id=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
     "https://api.cloudflare.com/client/v4/zones?name=juherr.dev" | jq -r '.result[0].id')
   curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
     "https://api.cloudflare.com/client/v4/zones/$zone_id/workers/routes" \
     | jq '.result[] | select(.pattern == "idro.juherr.dev/*")'
   curl -s -X DELETE -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
     "https://api.cloudflare.com/client/v4/zones/$zone_id/workers/routes/<route id>"
   ```

   Check that the route listed belongs to `open-idro-directory-web` (`script`)
   before deleting it. Leave the API's routes and the website's
   `idro.juherr.dev/_astro/*` alone.

2. **Verify** that the legacy frontend answers again:
   `bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=legacy`.
3. **Revert the cutover commit** on `main`, so that the next `deploy-web.yml`
   run does not attach `idro.juherr.dev/*` again. That run still posts
   `idro.juherr.dev/_astro/*`, which is already attached, and deletes nothing.

### Rolling back code

Each deploy tags the Worker version with its commit, and the next run of
`deploy-api.yml` or `deploy-web.yml` reads the commit Cloudflare serves (see
`docs/cloudflare-deployment.md`). A run whose commit is an ancestor of the
deployed one is skipped with a notice, before any migration or import: CI
runs can finish out of order, and a late one must not ship an older build over
a newer one. This also skips a manual dispatch of an older commit.

To deploy an older commit on purpose, dispatch the workflow with
`allow_older` on a ref that points at that commit, from the Actions tab (Run
workflow, tick `allow_older`) or with:

```bash
gh workflow run deploy-web.yml --ref <branch or tag> -f allow_older=true   # or deploy-api.yml
```

The run uses the workflow file of that ref, so the ref must already declare
the `allow_older` input. For the API, an older commit also re-runs its D1
migrations and imports its dataset. A rollback in the Cloudflare dashboard or
a manual `wrangler deploy` needs no flag, but the next run then compares
against what Cloudflare serves.

### When the deploy guard refuses or fails

The guard fails closed, before any migration, import or deploy:

- **`Cannot read the commit Cloudflare serves`**: Wrangler failed (an API
  error, a timeout, an unexpected answer). Nothing was deployed. Re-run the
  workflow once Cloudflare answers; no input bypasses it.
- **`Cannot verify the deployed commit`**: the active version carries no
  commit tag (a manual `wrangler deploy` without `--tag`), a gradual rollout
  splits the traffic, or the deployed commit is missing from the clone or off
  `main`'s history. Check what Cloudflare serves (`bunx wrangler deployments
status` from `apps/api` or `apps/web`), then dispatch the workflow with
  `allow_unverified` on the commit to deploy:

  ```bash
  gh workflow run deploy-api.yml --ref main -f allow_unverified=true   # or deploy-web.yml
  ```

  A run without the input, manual or not, still refuses.

**First run after merging #170.** The production versions deployed before
the guard carry no commit tag, so the first automatic run of each workflow
refuses. Dispatch it once per workflow with `allow_unverified: true`, Deploy
API first, then Deploy web; those runs tag the versions they deploy, and every
later run is verified.

This is a code rollback. Rolling back the cutover stays the deletion of the
`idro.juherr.dev/*` route above: deploying an older website does not detach
a route.
