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

The suite runs against the website of `apps/web`, served on
`http://127.0.0.1:8789` (`E2E_ASTRO_PORT`).

Without `E2E_BASE_URL`, the Playwright `webServer` builds the site under
test itself, then stops it at the end of the run:

1. It deletes `build/e2e/fixture/` and writes the fixture of
   `tests/e2e/fixtures/dataset.ts` there, once per run.
2. It builds the D1 import bundle of that fixture with
   `packages/registry-import`.
3. It applies the migrations and the import to a local D1 persisted in
   `build/e2e/fixture/d1`.
4. It builds `apps/web`, then starts one `wrangler dev` with two
   configurations, `apps/web/dist/server/wrangler.json` then
   `apps/api/wrangler.jsonc`: the website is served on the port and the API
   runs in the same process as a secondary Worker that only the `API` binding
   reaches, on the same state. The binding can therefore never reach another
   checkout's API through the machine-wide dev registry.

`wrangler dev` gets an inspector port 1000 above its HTTP port (9789 by
default), never the 9229 of `api:dev`. Before the scenarios, the `fixture`
setup project reads the 28 « Voltline » parties of the fixture through the
site's own origin.

The run never reads `data/` and never writes to `build/cloudflare` or to the
`.wrangler/state` that `api:dev` uses. The port must be free: the suite
refuses to reuse a server it did not start. To run a suite from another
checkout while one is running, give it another port:
`E2E_ASTRO_PORT=8799 bun run web:e2e`. Within one checkout, the runs share
`build/e2e/` (the server deletes `build/e2e/fixture/`, D1 included), the
report directories and `apps/web/dist`: run them in sequence, never as two
parallel invocations.

```bash
bun run web:e2e                                         # the whole suite
bun run web:e2e -- tests/e2e/landing.spec.ts            # one file
bun run web:e2e -- -g "stays in France"                 # one scenario
npx playwright show-report build/e2e/report             # last HTML report
```

Besides the page scenarios, three files check the HTTP surface and the
behaviour the website took over from the legacy frontend of `apps/api`
(removed in #144): `site-http.spec.ts` (content types, redirects,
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
serving the same data: a site started with the `webServer` command of
`tests/e2e/support/targets.ts`, or deployments.

```bash
bun tests/operations/frontend-perf.ts --astro http://127.0.0.1:8819 --runs 15
bun tests/operations/frontend-perf.ts --base-url https://<site> --runs 5
```

`E2E_BASE_URL=<origin> bun run web:e2e` runs the scenarios against a site
that is already running, and starts no server. The scenarios assert fixture
names and counts, so that site must serve the same fixture.

CI runs the suite in the `e2e` job of `.github/workflows/ci.yml`. When it
fails, it uploads the HTML report and the traces as the `playwright-report`
artifact.

`bun run web:e2e:transition` runs the website-deploy scenario of
`tests/e2e/transition/` apart from the suite (CI job `e2e-transition`): one
proxy origin on `E2E_TRANSITION_PORT` (8790, servers on the next three ports)
routes each request to `apps/api` or to one of two builds of `apps/web`
following `tests/operations/route-table.ts`, and a returning browser crosses
a deploy of the website from one build to the other. It writes `build/e2e/transition/`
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

`idro.juherr.dev` is served by the Astro website Worker
(`open-idro-directory-web`, `apps/web`) since the cutover of #143; the API
Worker (`open-idro-directory-api`) keeps the Custom Domain and the routes of
`/api/*`, `/docs` and `/openapi.json`. The legacy frontend the API Worker
served before was removed in #144. The topology is in
`docs/decisions/0001-astro-web-frontend.md`, the route table in
`tests/operations/route-table.ts`, the workflows and token scopes in
`docs/cloudflare-deployment.md`.

The site smoke test checks that the Astro website answers the pages of a host
and that the API paths bypass the website, whose proxy marks every response
it forwards with `X-Open-Idro-Proxy: web`:

```bash
bun tests/operations/site-smoke.ts --base-url <origin> [--expect=astro] [--allow-proxy] \
  [--astro-assets-dir <dir>]
```

It exits 0 when every check passes, 1 when one fails, 2 on a usage error.
`--allow-proxy` is for the `workers.dev` preview, where the website proxies
the API through its service binding. `--astro-assets-dir` names the `_astro`
directory of the build just deployed (`apps/web/dist/client/_astro`): the
first `.js` or `.css` file by name must answer `200`, with `Cache-Control`
containing `immutable` and a JavaScript or CSS content type. A directory with
no such file is a usage error. `--expect=astro`, its only value, is still
accepted for the callers that pass it. On the preview as in production, the
`/countries/fr/` canonical must be exactly
`https://idro.juherr.dev/countries/fr/` and its `hreflang` alternates must
share that origin and path: the website never publishes its own
`workers.dev` origin.

### Routes and deploy checks

The API Worker keeps the Custom Domain `idro.juherr.dev` and the zone routes
`/api/*`, `/docs` and `/openapi.json` (`apps/api/wrangler.jsonc`). The
website holds `idro.juherr.dev/*` and `idro.juherr.dev/_astro/*`
(`apps/web/wrangler.jsonc`), and keeps `"workers_dev": true`: with a route,
Wrangler would otherwise turn the preview off.
`tests/operations/wrangler-routes.test.ts` refuses any route of either Worker
that the route table does not list.

`deploy-web.yml` builds the website, carries the `/_astro/*` files of the
release production serves into the build ("Version skew after a website
deploy" below), deploys it, smoke-tests the `workers.dev` preview
(`WEB_PREVIEW_URL`, with `--allow-proxy`), then production with
`--astro-assets-dir` on a copy of the build's own `_astro` taken before the
carry, so a hashed asset of the build it deployed, not a carried one, must
answer `200` with `immutable` on the production host.
`deploy-api.yml` runs the same smoke test against `API_BASE_URL` after its
deploy. To check by hand:

```bash
curl -s "$WEB_PREVIEW_URL/" | grep -o '/_astro/[^"]*\.js' | head -1
curl -sSI https://idro.juherr.dev/_astro/<hash>.js   # 200, cache-control: ... immutable
bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=astro
```

Record the deploy-transition probe before a website deploy and verify it
after (`bun run ops:deploy-transition -- --base-url <origin> --record <file>`,
then `--verify <file>`; see its usage): a page loaded before a deploy must
keep working after it, outside the version-skew window below. `--verify`
fails when an `/_astro/*` asset the recorded pages referenced no longer
answers `200`: the deploy did not carry it.

### A deploy replaces the Worker's routes

`wrangler deploy` (4.125 to 4.169, same route code) publishes the zone routes
of a `wrangler.jsonc` in one call that carries the whole list,
`PUT /accounts/<account>/workers/scripts/<script>/routes`, with Wrangler's
own comment "PUT will delete previous routes on this script"
(`publishRoutes`, `packages/deploy-helpers/src/triggers/publish-routes.ts` in
`cloudflare/workers-sdk`). Wrangler sends no per-route `DELETE`. The deploy
of the cutover (Deploy Web run 46598049118, Wrangler 4.169.0) took this path
with the zone-scoped token: its log does not carry the fallback message
below.

- **A route removed from a `wrangler.jsonc` is detached by the next deploy**
  of that Worker, per that comment; the replacement itself happens in
  Cloudflare. Two exceptions: a configuration with no zone route left makes
  no route call, so the attached routes stay (`triggersDeploy`,
  `routesOnly.length > 0`); and when Cloudflare refuses the `PUT` with an
  authentication error (code 10000), Wrangler logs "The current
  authentication token does not have 'All Zones' permissions", then only adds
  the missing patterns one by one (`POST /zones/<zone>/workers/routes`),
  leaving every other route attached (`publishRoutesFallback`).
- **Route ids change on deploy.** During that cutover deploy, all nine route
  ids of `idro.juherr.dev` changed (#180), including those of patterns that
  were already attached. Wrangler's source does not show whether Cloudflare
  deletes and recreates the routes behind the `PUT`, nor whether a request
  can miss a route in between: that happens server-side. Never keep a route
  id across a deploy; look it up by pattern when you need it ("Deleting a
  route" below).

To detach a route without a deploy, delete it in the dashboard (Workers &
Pages > the Worker > Settings > Domains & Routes) or through the API
("Deleting a route" below).

### Checks after the cutover

- `bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=astro`
  passes: the pages come from Astro, the country page HTML is
  `public, max-age=0, must-revalidate`, and no API path carries the proxy
  marker.
- A query string moves an exact route to the website. Cloudflare matches a
  route against the whole URL, query included, and an exact pattern matches
  only the URL without one, so `/docs?...` and `/openapi.json?...` reach the
  website, which forwards them to the API through its binding with the proxy
  marker: they are still served, but depend on the website. `/api/*` ends
  with a wildcard, so the API keeps every `/api/` URL, query or not.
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

Astro HTML is always revalidated (`public, max-age=0, must-revalidate`), so
after a website deploy or a code rollback a browser fetches the new page at
once; only the hashed `/_astro/*` assets are cached as immutable.

A country page the legacy frontend served before the cutover could be reused
for up to 25 h (`max-age=3600, stale-while-revalidate=86400`), and loads
`/shared.js`, `/explorer.js`, `/explorer-core.js` and `/explorer-copy.js`
from the API. Since #144 the API answers them with a JSON 404, so #144 is
deployed no earlier than 25 h after the cutover.

### Version skew after a website deploy

After each website deploy, while the deploy propagates, an HTML page and the `/_astro/*` requests it makes can be served by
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
the page.

**Carried assets (#168).** Before `wrangler deploy`, the "Carry the served
release's assets" step of `deploy-web.yml` runs
`scripts/ci/carry-web-assets.ts`: it fetches `/`, `/explore/`,
`/countries/fr/` and `/countries/fr/?lang=en` on production, follows their
scripts and stylesheets (relative chunk imports included) to every
`/_astro/*` file they load, and downloads the ones the new build lacks into
`apps/web/dist/client/_astro`, never overwriting a file. HTML of the previous
release served during propagation then finds its scripts on the new
version. Only scripts and stylesheets are carried, and only when served with
the media type of their extension (`text/javascript` or
`application/javascript` for `.js`, `text/css` for `.css`), so an error page
answered `200` never ships as a script. Redirects are not followed. Each
request gives up after 10 s and the whole step after 2 minutes, keeping
what it downloaded by then. The step never fails the deploy: production
unreachable or a page that does not answer `200` carries nothing, an asset
that does not answer `200` or fails one of these checks is skipped, each
with a `::warning::` in the run; the log ends with the number of files
carried. To see what a deploy would carry, from a
fresh `bun run web:build`:

```bash
bun scripts/ci/carry-web-assets.ts --origin https://idro.juherr.dev \
  --client-dir apps/web/dist/client --dry-run
```

`0 to carry` means production serves the same scripts as the local build.

Known limitation: new HTML reaching a location still on the previous
version can still miss its scripts in that window, since the previous
version's manifest cannot gain the new files. Covering it needs a two-phase
deploy (both releases' assets first, the HTML second), not adopted.
`bun run web:e2e:transition` covers the carried direction (HTML of build A,
every `/_astro/*` from build B), with build B carrying build A's scripts
through this same script, run against build A's local server.

### Rollback

Since #144 there is no other frontend to fall back to: the API Worker no
longer serves pages. A rollback puts an older version of the website, of the
API or of both back in place: without a deploy or a D1 import ("Rolling back
a version without a deploy" below), or by deploying an older commit
("Rolling back code"). Never roll back by deleting the website's
`idro.juherr.dev/*` route alone; the legacy frontend comes back only with the
API version that still holds it, as described in the first of those sections.

**A detached website route is an outage.** Without `idro.juherr.dev/*`, every
page request falls through to the API's Custom Domain, which answers
`/`, `/explore/` and `/countries/<code>/` with a JSON 404
`ROUTE_NOT_FOUND`. If the route was deleted, attach it again on
`open-idro-directory-web` in the dashboard (Workers & Pages >
`open-idro-directory-web` > Settings > Domains & Routes), or dispatch
`deploy-web.yml` by hand on `main`. A manual dispatch deploys the deployed
commit or a newer one; an older commit is skipped with a `Skipped:` notice
and the run still passes, and the guard refuses to deploy when it cannot read
or verify the deployed commit ("When the deploy guard refuses or fails"
below). The deploy sets the website's routes to those of
`apps/web/wrangler.jsonc` ("A deploy replaces the Worker's routes"), which
attaches `idro.juherr.dev/*` again. Then check
`bun tests/operations/site-smoke.ts --base-url https://idro.juherr.dev --expect=astro`.

### Deleting a route

To detach a route without a deploy, delete it. In the dashboard: Workers &
Pages > the Worker > Settings > Domains & Routes. Through the API instead,
with a token holding Zone, Workers Routes: Edit on `juherr.dev` (and Zone:
Read to look the zone up):

```bash
zone_id=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/zones?name=juherr.dev" | jq -r '.result[0].id')
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/zones/$zone_id/workers/routes" \
  | jq '.result[] | select(.pattern == "<pattern>")'
curl -s -X DELETE -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/zones/$zone_id/workers/routes/<route id>"
```

Check that the route listed belongs to the expected Worker (`script`) before
deleting it. The lookup reads the route id at deletion time, from the pattern,
so the id churn of a deploy ("A deploy replaces the Worker's routes") does
not affect it; only an id copied before a deploy may no longer exist.

**After deploying #144.** The API Worker no longer declares the four routes
that kept the legacy scripts on it after the cutover:
`idro.juherr.dev/shared.js`, `/explorer.js`, `/explorer-core.js` and
`/explorer-copy.js`. The API deploy's `PUT` should detach them ("A deploy
replaces the Worker's routes"); list the zone's routes as above and delete any
of them still on `open-idro-directory-api`, for instance after a deploy that
fell back to adding routes. While attached they still reach the API, which
answers them with a JSON 404 `ROUTE_NOT_FOUND`. Deploying an API build older
than #144 attaches them again.

The repository checks the routes of both `wrangler.jsonc` files, not the
routes attached in Cloudflare, so check those after the deletion:

- The zone's route list holds exactly the five routes of
  `tests/operations/route-table.ts`, each on its Worker:

  ```bash
  curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/zones/$zone_id/workers/routes" \
    | jq -r '.result[] | select(.pattern | startswith("idro.juherr.dev")) | "\(.pattern) \(.script)"' | sort
  ```

- Without a token, from the answers: `curl -si https://idro.juherr.dev/shared.js`
  is the website's HTML 404 (`Content-Type: text/html`) once the route is
  gone, where the API answered a JSON 404 `ROUTE_NOT_FOUND`. Repeat it for the
  other three scripts, then run the site smoke test
  (`--expect=astro`).

### Skipped D1 imports

The import rewrites every D1 table, about 177,600 rows written per run. After
the migrations, `deploy-api.yml` compares the import fingerprint of the active
release with the bundle's (`scripts/ci/import-scope.ts`, see
`docs/d1-import.md`) and skips `import:remote` when they match: the step
"Decide the import scope" logs `Skip the import: the active release already
holds this dataset (fingerprint <sha256>).` and the import step shows as
skipped. A code-only deploy then keeps the previous release: its id
(`<generatedAt>-<sha12>`) and `git_commit_sha` name the commit of the last
import, not the deployed commit, which the Worker's tag names.

The step imports when the fingerprints differ, when the active release has no
fingerprint, when there is no active release, and when the query fails (fail
closed). To import anyway, for example to repair the database by hand, dispatch
the workflow with `force_import`:

```bash
gh workflow run deploy-api.yml --ref main -f force_import=true
```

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
migrations and imports its dataset unless the active release already holds it
("Skipped D1 imports" below). Either way, the deploy sets the Worker's routes
to those of that commit's `wrangler.jsonc` ("A deploy replaces the Worker's
routes"). A rollback in the Cloudflare dashboard or
a manual `wrangler deploy` needs no flag, but the next run then compares
against what Cloudflare serves.

### Rolling back a version without a deploy

`wrangler rollback` puts an earlier version of a Worker back at 100% of its
traffic, without a build, a migration or a D1 import: Cloudflare,
[Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/):
"Resources connected to your Worker will not be changed during a rollback."
It is the fastest way back, and the only one that does not re-import the
dataset into D1. Every deploy tags its version with its commit, so list the
versions and pick the one tagged with the commit to restore:

```bash
cd apps/api   # or apps/web
bunx wrangler versions list
bunx wrangler rollback <version id> --message "<reason>"
```

- The version runs against today's D1 schema: roll back only to a version that
  still reads it. Migrations add, so a version from before a migration usually
  does, but check the migrations between the two commits.
- Routes stay as they are: a rollback changes the code that answers them,
  not the routes themselves.
- Cloudflare keeps the 100 most recent versions; a version older than 30 days
  may be deleted and can no longer be restored.
- The deploy guard reads the version's commit tag, so the next workflow run
  of a newer commit deploys as usual.

The last versions that served the legacy frontend carry the commit
`77275a919aeba3111aa7bdace7728215fba926f5` (#173). To bring the legacy
frontend back in an emergency, roll `open-idro-directory-api` back to its
version with that tag, then delete the website's `idro.juherr.dev/*` route
("Deleting a route"): every page falls through to the API's Custom Domain,
which serves the legacy pages and their scripts again. Revert the commits of
#144 on `main` before the next deploy, or it ships the API without its
frontend again; the next website deploy attaches `idro.juherr.dev/*` again.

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

Deploying an older website does not detach a route: an older build still
holds `idro.juherr.dev/*`, and the API keeps its own routes.
