# Cloudflare Deployment

The API uses Cloudflare Workers and D1; the website (`apps/web`) is a second
Worker. Production deployment is controlled by two workflows, both behind the
GitHub `production` environment:

- `.github/workflows/deploy-api.yml` deploys `open-idro-directory-api`;
- `.github/workflows/deploy-web.yml` deploys `open-idro-directory-web`.

Both run on a manual dispatch, or after `CI` succeeds on a push to `main`, on
the commit CI validated. Each deploy tags the Worker version with its commit
(`wrangler deploy --tag <sha>`). The next run reads that tag back from
Cloudflare (`scripts/ci/deployed-commit.ts`): `wrangler deployments status
--json` gives the version serving 100% of the traffic, and `wrangler versions
view <id> --json` its `workers/tag` annotation. The deployed commit is
therefore what Cloudflare actually serves, whichever run, manual deploy or
dashboard rollback put it there. `scripts/ci/deploy-scope.ts` then compares
the commit to deploy with it, before any migration, import or deploy, and
inside the workflow's concurrency group (`api-deploy`, `web-deploy`):

- a commit that is an ancestor of the deployed one (a CI run that finished
  late) is skipped with a notice, unless the run is a `workflow_dispatch` with
  `allow_older: true` (a code rollback, see `docs/operations.md`, "Rolling
  back code");
- otherwise the deploy is skipped when nothing relevant changed since the
  deployed commit, and a manual dispatch always deploys;
- a Worker that Cloudflare confirms has no deployment (API error code 10007 or
  10090 on its deployments, which Wrangler itself reads as "Worker not found",
  or Wrangler's `The Worker <name> has no deployments.`) deploys, with a
  notice: it is the first deploy;
- any other Wrangler failure or unexpected output is a read error: the guard
  step fails with an `::error::` and nothing is deployed, whatever the
  dispatch inputs. Re-run the workflow once Cloudflare answers;
- a deployed commit that cannot be verified refuses the run: the guard step
  fails with an `::error::` naming `allow_unverified`. That covers an active
  version without a commit tag (a manual `wrangler deploy` without `--tag`, or
  the versions deployed before this mechanism), a gradual rollout splitting
  the traffic between versions, a commit missing from the clone, and one that
  has diverged from the commit to deploy. Only a `workflow_dispatch` with
  `allow_unverified: true` deploys over it.

The guard fails closed because an out-of-order deploy is worst for the API,
whose D1 migrations and import run before the Worker deploy: every step after
the guard is gated on its `deploy` output and on its success, which
`tests/unit/deploy-workflows.test.ts` checks for both workflows.

What counts as relevant depends on the Worker:

- The website deploys only when a file it is built from changed (an
  allow-list): `apps/web/`, the workspace packages it depends on, the root
  `package.json`, `bun.lock`, `deploy-web.yml` or `scripts/ci/`. A data-only
  registry update never redeploys it.
- The API skips only when every change is web, test or documentation only (a
  deny-list): `apps/web/`, `tests/e2e/`, `tests/unit/`, `tests/fixtures/`,
  `tests/integration/`, `apps/api/tests/`, `packages/api-client/tests/`, the
  `*.test.ts` files of `packages/registry-import/src/`, `docs/`,
  `deploy-web.yml` and root Markdown files. None of them reaches the Worker
  bundle or the D1 import. A change to `apps/api/tests/smoke-local.ts` alone,
  which the deploy job runs, waits for the next deploy; `tests/operations/`
  (deploy tooling) always deploys. Data merges (`data/**`) always deploy it.

After deploying, each workflow runs `tests/operations/site-smoke.ts
--expect=astro`: the pages must come from the Astro website and the API paths
from the API Worker. `deploy-web.yml` checks the `workers.dev` preview, then
production with `--astro-assets-dir` on a copy of the build's own `_astro`,
taken before the step that carries the served release's assets into it
(#168, `docs/operations.md`), which requires one hashed script or stylesheet
of the build it deployed to answer `200`, `immutable`, with a JavaScript or
CSS content type.

Required secrets:

- `CLOUDFLARE_API_TOKEN`: the token both workflows use (see the scopes below).
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account identifier.

Required environment variables:

- `API_BASE_URL`: deployed Worker URL used by smoke tests. Temporary production
  testing uses `https://idro.juherr.dev`.
- `WEB_PREVIEW_URL`: the `workers.dev` URL of `open-idro-directory-web`
  (`https://open-idro-directory-web.<account subdomain>.workers.dev`), printed
  by its first deploy. The web workflow smoke-tests it after every deploy and
  fails, after deploying, while it is unset.

## API token scopes

These are the permissions each workflow exercises. The token in use holds
Workers Routes: Edit scoped to the zone `juherr.dev`; compare the other rows
with its permissions in the Cloudflare dashboard before the first web deploy.

| Permission                                                         | API workflow | Web workflow |
| ------------------------------------------------------------------ | ------------ | ------------ |
| Account, Workers Scripts: Edit                                     | yes          | yes          |
| Account, D1: Edit (migrations and import)                          | yes          | no           |
| Zone, Workers Routes: Edit, on the zone `juherr.dev` only          | yes          | yes          |
| Zone, Zone: Read, for `juherr.dev` (Wrangler resolves `zone_name`) | yes          | yes          |

Reading the deployed commit needs nothing more: Cloudflare's OpenAPI schema
(`cloudflare/api-schemas`, `x-api-token-group`) lists "Workers Scripts Write"
among the groups accepted by `GET
/accounts/<account>/workers/scripts/<script>/deployments` and `GET
.../versions/<version_id>`, which these two Wrangler commands read.

**Deploys replace the Worker's routes.** Wrangler (4.125 to 4.169) publishes
the zone routes of a `wrangler.jsonc` in one call carrying the whole list,
`PUT /accounts/<account>/workers/scripts/<script>/routes`, which its source
comments as "PUT will delete previous routes on this script" (`publishRoutes`
in `cloudflare/workers-sdk`). The cutover deploy (Deploy Web run 46598049118)
took this path with the token above, and all nine route ids of
`idro.juherr.dev` changed (#180): never keep a route id across a deploy.
Whether a request can miss a route while Cloudflare applies the `PUT` is not
visible from Wrangler. Wrangler adds routes one by one through
`POST /zones/<zone>/workers/routes`, never deleting any
(`publishRoutesFallback`), only when Cloudflare refuses the `PUT` with an
authentication error, which it logs ("does not have 'All Zones'
permissions"); it makes no route call when the configuration has no zone
route. So removing a route from a `wrangler.jsonc` detaches it at the next
deploy, except in those two cases (`docs/operations.md`, "A deploy replaces
the Worker's routes"). After deploying #144, check that the API's four
legacy-script routes (`/shared.js`, `/explorer.js`, `/explorer-core.js`,
`/explorer-copy.js`) are gone, and delete any left
(`GET`/`DELETE /zones/<zone_id>/workers/routes`, `docs/operations.md`,
"Deleting a route"). Never delete the website's `idro.juherr.dev/*`, nor
remove it from `apps/web/wrangler.jsonc`: the API's Custom Domain would then
answer every page with a JSON 404 (`docs/operations.md`, "Rollback").

## Routing

The API Worker keeps its Cloudflare Custom Domain for `idro.juherr.dev`;
Cloudflare manages the DNS target and certificate for this hostname during
deployment. It also holds zone routes on the same host for `/api/*`, `/docs`,
and `/openapi.json` (`tests/operations/route-table.ts`). The website holds
`idro.juherr.dev/*` and `idro.juherr.dev/_astro/*`. A route wins over a Custom
Domain on the same hostname, and the most specific route wins, so the API
keeps its paths and the website serves every other one. A path no route
claims would reach the API's Custom Domain, which answers a JSON 404
`ROUTE_NOT_FOUND` outside `/api/*`, `/docs` and `/openapi.json`.

Cloudflare matches a route against the whole URL, query string included, and
a pattern without a trailing wildcard matches only the URL without a query
([Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)).
`/docs?...` and `/openapi.json?...` therefore reach the website, whose proxy
forwards them to the API through its binding. `/api/*` ends with a wildcard and stays on the API
with any query. `routeOwner` in `tests/operations/route-table.ts` matches the
same way.

## Local setup

```bash
bun install
bun run api:migrate:local
bun run api:build-import
bun run api:import:local
bun run api:dev
```

The API deploy workflow checks formatting, linting, type checking, tests, registry validation, import-bundle checksums, D1 migrations, D1 import, Worker deployment, and smoke tests.
