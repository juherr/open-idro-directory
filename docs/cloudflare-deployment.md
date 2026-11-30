# Cloudflare Deployment

The API uses Cloudflare Workers and D1; the website (`apps/web`) is a second
Worker. Production deployment is controlled by two workflows, both behind the
GitHub `production` environment:

- `.github/workflows/deploy-api.yml` deploys `open-idro-directory-api`;
- `.github/workflows/deploy-web.yml` deploys `open-idro-directory-web`.

Both run on a manual dispatch, or after `CI` succeeds on a push to `main`, on
the commit CI validated. Each one first compares that commit with the commit
of its own last successful run (named in the run title) through
`scripts/ci/deploy-scope.ts`, and skips the deploy when nothing relevant
changed. A manual dispatch, a first run or an unknown previous commit always
deploys.

- The website deploys only when a file it is built from changed (an
  allow-list): `apps/web/`, the workspace packages it depends on, the root
  `package.json`, `bun.lock`, `deploy-web.yml` or `scripts/ci/`. A data-only
  registry update never redeploys it.
- The API skips only when every change is web, browser-test or documentation
  only (a deny-list): `apps/web/`, `tests/e2e/`, `docs/`, `deploy-web.yml` and
  root Markdown files. Data merges (`data/**`) always deploy it.

After deploying, each workflow runs `tests/operations/site-smoke.ts`. Its
`--expect` comes from `scripts/ci/production-frontend.ts`: `astro` once
`apps/web/wrangler.jsonc` carries the route `idro.juherr.dev/*`, `legacy`
before.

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

These are the permissions each workflow exercises. They have not been checked
against the token in use: compare them with its permissions in the Cloudflare
dashboard before the first web deploy.

| Permission                                                            | API workflow | Web workflow          |
| --------------------------------------------------------------------- | ------------ | --------------------- |
| Account, Workers Scripts: Edit                                        | yes          | yes                   |
| Account, D1: Edit (migrations and import)                             | yes          | no                    |
| Zone, Workers Routes: Edit, on **All zones** (or the account's zones) | yes          | yes, from the cutover |
| Zone, Zone: Read, for `juherr.dev` (Wrangler resolves `zone_name`)    | yes          | yes, from the cutover |

Wrangler 4.169 publishes zone routes with one call,
`PUT /accounts/<account>/workers/scripts/<script>/routes`, which replaces the
script's whole route set. When the token cannot do that, which is the case of
a token scoped to `juherr.dev` alone rather than all zones, Wrangler falls
back to adding each route through `POST /zones/<zone>/workers/routes` and
**never deletes a route** (`wrangler-dist/cli.js`, `publishRoutes` and
`publishRoutesFallback`). It also skips the route call entirely when the
configuration has no zone route, so removing the last route from a
`wrangler.jsonc` never detaches it: see the rollback in `docs/operations.md`.

## Routing

The API Worker keeps its Cloudflare Custom Domain for `idro.juherr.dev`;
Cloudflare manages the DNS target and certificate for this hostname during
deployment. It also holds zone routes on the same host for `/api/*`, `/docs`,
`/openapi.json` and the four legacy scripts (`tests/operations/route-table.ts`).
A route wins over a Custom Domain on the same hostname, and the most specific
route wins, so these keep the API on its paths once the website holds
`idro.juherr.dev/*`. The website stays on `workers.dev` until that cutover.

## Local setup

```bash
bun install
bun run api:migrate:local
bun run api:build-import
bun run api:import:local
bun run api:dev
```

The API deploy workflow checks formatting, linting, type checking, tests, registry validation, import-bundle checksums, D1 migrations, D1 import, Worker deployment, and smoke tests.
