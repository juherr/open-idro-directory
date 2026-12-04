# 0001. Astro web frontend on its own Worker

- Status: Accepted (2026-11-28)
- Issue: #138, epic #137
- Inventory of the frontend it replaces: [`docs/web-migration-inventory.md` at the cutover](https://github.com/juherr/open-idro-directory/blob/77275a919aeba3111aa7bdace7728215fba926f5/docs/web-migration-inventory.md)
- Note (2026-12-01): the legacy frontend of the API Worker was removed in
  #144. The rollback to the Hono frontend described below no longer exists;
  see `docs/operations.md`, "Rollback", for the current one.

## Context

The public website is served today by the API Worker `open-idro-directory-api`
(`apps/api`): static HTML and browser scripts from `apps/api/public`, and
country pages rendered by Hono from D1 under `/countries/*`. The Worker owns the
custom domain `idro.juherr.dev`. Epic #137 moves the website to its own
application without changing the API contract, the public URLs, the FR/EN
behaviour or the SEO tags, and with a tested rollback.

## Decision

### Application and Worker

- `apps/web`, package `@open-idro-directory/web`, built with Astro `^7.4` and
  the official `@astrojs/cloudflare` adapter `^14.4`, which targets Workers
  only. The root `wrangler` moves to `^4.125.0`, the adapter's peer range.
- Worker `open-idro-directory-web`, configured in `apps/web/wrangler.jsonc`
  with a service binding `API` to `open-idro-directory-api`, `workers_dev` on,
  and no `routes`, no custom domain and no deploy workflow until #143.
- The website reads the public API only, never D1. In SSR it calls the `API`
  binding through `import { env } from "cloudflare:workers"`; in the browser it
  fetches the same-origin `/api/v1`.
- No session KV and no Cloudflare Images binding: `session: false` and
  `imageService: "passthrough"` in `apps/web/astro.config.mjs`. The first
  deploy (#143) provisions nothing beyond the `API` binding and the assets.

### Rendering and language

- `output: "static"` by default. The landing page and the explorer are
  prerendered; country pages render on demand (`export const prerender = false`,
  #141).
- Astro i18n routing is off. Country pages keep `?lang=fr`; the landing page and
  the explorer keep choosing their language in the browser.
- No UI framework: native TypeScript in Astro `<script>` tags.

### TypeScript and the `.astro` files

- TypeScript 7 only. `web:typecheck` runs `astro sync && tsc`, so `.astro`
  files are not type-checked today: `astro check` refuses TypeScript 7.0 and
  asks for TypeScript 6.
- Logic lives in `.ts` modules, typed and unit-tested. `.astro` files hold
  markup and thin wiring only. This rule holds for the whole migration stack.
- Follow-up: #146 adopts `@astrojs/ts-content-mapper` once TypeScript 7.1 is GA.

### Same-origin API in development and preview

- On `workers.dev` and in `web:dev` the website Worker owns every path, so it
  forwards `/api/*`, `/docs` and `/openapi.json` to the `API` binding unchanged
  and returns the API response unchanged (`apps/web/src/proxy/api-proxy.ts`).
  A binding failure answers `502` with `Cache-Control: no-store` and no ETag.
- One exception: Astro's `security.checkOrigin` defaults to `true`
  (`astro/dist/core/config/schemas/defaults.js:45`) and its origin check runs
  before on-demand endpoints (`astro/dist/core/app/origin-check.js:72-79`), so
  a cross-origin `POST`, `PUT`, `PATCH` or `DELETE` with a form content type
  gets Astro's `403` instead of the API's answer. We keep the default: the API
  registers only `GET` routes and allows only `GET`, `HEAD` and `OPTIONS`
  (`apps/api/src/http/app.ts:50`), and the proxy only serves `web:dev` and the
  `workers.dev` preview.
- The proxy runs from on-demand catch-all endpoints
  (`apps/web/src/pages/api/[...path].ts`, `docs.ts`, `openapi.json.ts`), not
  from middleware: with prerendered routes only, the adapter builds an
  assets-only Worker in which middleware never runs for `/api/*`
  (`@astrojs/cloudflare` `dist/index.js:169`).
- In production the API's more specific routes win (see below), so the proxy
  is not on the request path.
- Service-binding calls "do not incur additional request fees"; the CPU time of
  both Workers is billed
  ([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)).

### Local development

- `bun run web:dev` runs the API as an auxiliary Worker in the same workerd
  process, on the D1 state of `api:dev` (`apps/api/.wrangler/state`), with the
  inspector on port 9230. `WEB_DEV_LOCAL_API=1`, set by the `dev` script only,
  enables it, so `astro build` never bundles the API.
- Never run two separate `wrangler dev` processes for this: the machine-wide dev
  registry resolved the `API` binding to another checkout's API during the
  probe.

### Cache

- Country pages (#141): page ETag = sha256 of the API ETag of
  `/api/v1/countries/:code`, `WEB_COUNTRY_PAGE_VERSION`, and the path with its
  sorted query. A markup change bumps `WEB_COUNTRY_PAGE_VERSION`. Errors are
  `no-store`, carry no ETag and are never answered `304`. No API change is
  needed: the API ETag already covers the release id and the dataset checksum.
- The page ETag also covers the web Worker deployment id
  (`CF_VERSION_METADATA.id`, the Version Metadata binding). Each deploy rebuilds
  the hashed `/_astro/*` scripts and keeps only those of the release it
  replaces (below), so a `304` to
  a page from an earlier deploy would keep HTML pointing at a missing script
  and leave the search section hidden. `WEB_COUNTRY_PAGE_VERSION` is kept for
  explicit markup bumps. Under `wrangler dev` (4.169.0) the id is a random UUID
  per start, stable within it (measured on two starts), so the local transition
  harness sees two builds as two deployments.
- HTML policy (#143): every successful HTML response the web Worker renders,
  `304` included, carries `HTML_CACHE_CONTROL = "public, max-age=0,
must-revalidate"`, the Workers static assets default the prerendered `/` and
  `/explore/` already get. The deployment-aware ETag only helps when the browser
  asks; with the former `max-age=3600, stale-while-revalidate=86400` a browser
  reused a page for up to an hour, and after a deploy that page could reference
  `/_astro/*` scripts no longer served.
- Hashed `/_astro/*` assets are `public, max-age=31536000, immutable`, declared
  in `apps/web/public/_headers`. The Astro Cloudflare adapter writes the same rule
  when the project has none and skips it when `_headers` already sets
  `Cache-Control` on `/_astro/*`, so the value is not doubled. No `_headers` rule
  may match an HTML path: Cloudflare joins the values of every matching rule.
- Cost: every country page view is one SSR, one `API` binding call and one D1
  read, `304` or not, since the ETag is computed from the API answer. While
  production strips HTML ETags (#164) no `304` is possible, so each view is also
  a full `200` body.
- Carried assets (#168): each web deploy also ships the `/_astro/*` files of
  the release production serves. Before `wrangler deploy`,
  `scripts/ci/carry-web-assets.ts` fetches the served pages (landing,
  explorer, a country page in both languages), follows their scripts and
  stylesheets to every `/_astro/*` file they load, and downloads the ones the
  new build lacks into `dist/client/_astro`, never overwriting a file. A
  version only serves the assets of its own manifest: "Uploading a file does
  not add it to other versions' manifests."
  ([Version skew and static assets](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)).
  Observed on the `workers.dev` preview: the previous build's `/_astro/*`
  answered `404` after a redeploy, and HTML of the previous version reaching
  a location already on the new one lost its scripts (Consequences, version
  skew). Carrying them into the new manifest fixes that direction.
- This reverses an earlier rejection of keeping old `/_astro/*` assets online
  so that long-lived HTML stays valid. That rejection assumed a store outside
  the build with its own retention and cleanup policy. Carrying needs neither:
  production is the store, and only the release being replaced is kept, so
  the set stays bounded at two releases and drops older ones on its own. The
  other argument, old HTML showing an old dataset, no longer holds since every
  HTML response is revalidated (`max-age=0`). Production unreachable or a page
  that does not answer `200` carries nothing, with a workflow warning: a first
  deploy or an outage never blocks a deploy, and a slow one delays it by two
  minutes at most. Production is a store the step does not trust: it carries
  only scripts and stylesheets served with their own media type, without
  following redirects.
- Legacy-script window: a legacy country page may be reused for up to 25 h
  after the cutover (`max-age=3600, stale-while-revalidate=86400`) and loads
  `/shared.js`, `/explorer.js`, `/explorer-core.js` and `/explorer-copy.js`,
  which the web Worker does not serve. The API Worker keeps exact routes for
  them (`LEGACY_TRANSITION_SCRIPTS` in `tests/operations/route-table.ts`) until
  #144, at least 25 h after the cutover.
- Checks: `bun run web:e2e:transition` (cutover, rollback, website deploy,
  version skew with old HTML and new assets, one proxy origin) locally and in
  CI; `bun run ops:deploy-transition -- --base-url <origin> --record <file>`
  before a real deploy and `--verify <file>` after it, which fails when an
  asset of the recorded release no longer answers `200`.

## Domain ownership and rollback

Applied in #143, not before:

- The API keeps its custom domain `idro.juherr.dev`.
- The web Worker gets the route `idro.juherr.dev/_astro/*` before the
  cutover. The legacy pages never request `/_astro/`, so production traffic
  does not change; its first deploy shows on the real platform that a route
  wins over the API's Custom Domain; and at the cutover, a location that
  already serves Astro HTML while another still sends `/*` to the API finds
  the hashed assets on the web Worker anyway.
- The web Worker gets the route `idro.juherr.dev/*`, in a cutover change of
  its own.
- The API gets the more specific routes `idro.juherr.dev/api/*`,
  `idro.juherr.dev/docs` and `idro.juherr.dev/openapi.json`, plus exact routes
  for the four scripts a cached legacy country page loads (`/shared.js`,
  `/explorer.js`, `/explorer-core.js`, `/explorer-copy.js`) until #144.

`tests/operations/route-table.ts` lists these routes, and
`tests/operations/wrangler-routes.test.ts` checks both `wrangler.jsonc` files
against it.

Cloudflare states that routes "take precedence if configured on the same
hostname" as a custom domain, and that "the most specific route pattern wins"
([Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)).
The same page states: "Route pattern matching considers the entire request
URL, including the query parameter string.", and that a pattern must end with
a wildcard to match URLs with query parameters. `routeOwner` in
`tests/operations/route-table.ts` matches the path with its query the same
way.

Consequences of this split:

- API traffic gains no hop and does not depend on the web Worker: a web outage
  never takes the API down. Exception, after the cutover: a query string on an
  exact route (`/docs?...`, `/openapi.json?...`) misses that route and reaches
  the web Worker, whose proxy forwards it to the API through the binding, so
  it is still served but depends on the web Worker. A legacy script with a
  query (`/shared.js?...`, `/explorer.js?...`, `/explorer-core.js?...`,
  `/explorer-copy.js?...`) reaches the web Worker too, which does not serve it
  (404). This limitation is accepted, not fixed: no legacy document requests
  these scripts with a query (`docs/operations.md`, "Checks after the cutover"). `/api/*` ends
  with a wildcard and keeps every `/api/` URL. Before the cutover nothing
  changes: the API's Custom Domain answers every path but `/_astro/*`.
- Rollback = delete the web `/*` route. The API serves the legacy frontend from
  `apps/api/public` again, with no API redeploy. The legacy frontend therefore
  stays in `apps/api` until the rollback window closes (#144). The
  `/_astro/*` route stays attached after a rollback; it is harmless, since the
  legacy pages never request `/_astro/`.
- A deploy replaces the Worker's zone routes with those of its
  configuration: Wrangler sends the whole list in one
  `PUT /accounts/<account>/workers/scripts/<script>/routes` ("PUT will delete
  previous routes on this script"), and the cutover deploy took that path with
  the zone-scoped token (#180). Wrangler falls back to adding routes one by
  one through `POST /zones/<zone>/workers/routes`, never deleting any, only
  when Cloudflare refuses that `PUT` with an authentication error, and makes
  no route call when the configuration has no zone route. Route ids change on
  deploy. Rollback is the explicit deletion of the `/*` route (dashboard, or
  `GET` then `DELETE /zones/<zone>/workers/routes`), with no deploy, then the
  `--expect=legacy` site smoke test, then the revert of the cutover commit.
  In #144, removing the legacy-script routes from the API's configuration
  detaches them at its next deploy; the zone's route list is checked after
  it.
  Wrangler refuses a route already held by another Worker rather than take it
  over (both paths, except that the pre-check is skipped when `workers_dev` is
  on, leaving the answer to the API). The steps are in `docs/operations.md`,
  "Website deployment, cutover and rollback".

## Deployment order

1. API first: `deploy-api.yml` deploys the API Worker with its specific
   routes, which change nothing while the API also holds the custom domain.
2. Web second: `deploy-web.yml` deploys `open-idro-directory-web` to
   `workers.dev` with the route `idro.juherr.dev/_astro/*`, and
   `tests/operations/site-smoke.ts` checks it. Every deploy before the cutover
   also checks production (`site-smoke.ts --expect=legacy --astro-assets-dir`):
   a hashed asset of the build just deployed must answer `200` `immutable`
   there, while the pages stay legacy.
3. Routes last: the cutover change adds `idro.juherr.dev/*` to
   `apps/web/wrangler.jsonc`, and its deploy attaches the route.

Rollback walks back the last step only. The website proxies `/api/*`, `/docs`
and `/openapi.json` on `workers.dev` and in development, and marks those
responses with `X-Open-Idro-Proxy: web`; in production it sees them only with
a query string on `/docs` or `/openapi.json` (see above), and the site smoke
test requires the marker to be absent on the bare paths.

Rolling back code is a separate operation. Each deploy tags the Worker
version with its commit (`wrangler deploy --tag`), and `deploy-scope.ts`
reads the commit Cloudflare serves before deploying: a run whose commit is an
ancestor of it is skipped, so a CI run that finished late never ships an
older build, and an older commit deploys only through `workflow_dispatch`
with `allow_older: true`. The guard fails closed: a failed Wrangler call fails
the run without deploying, and a deployed commit it cannot verify (no tag, a
gradual rollout, a commit missing from or off the history) refuses the run
unless a `workflow_dispatch` sets `allow_unverified: true`. Only a deployment
Cloudflare confirms is absent deploys without a comparison.

## Consequences

- Two Workers to deploy and monitor, each with its own workflow
  (`deploy-api.yml`, `deploy-web.yml`) that deploys only when a change
  concerns it (`scripts/ci/deploy-scope.ts`, against the commit tag of the
  version Cloudflare serves): a data-only registry update redeploys the API,
  never the website.
- A deploy sets the Worker's routes to those of its `wrangler.jsonc`, so
  removing a route from the configuration detaches it at the next deploy, and
  route ids change on deploy; a rollback detaches the `/*` route by explicit
  deletion, without a deploy (`docs/cloudflare-deployment.md`).
- Version skew: after each web deploy, during propagation, an HTML page and
  its `/_astro/*` requests can be served by different versions. Cloudflare
  ([Version skew and static assets](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/)):
  "Until the change reaches every location, locations can use different
  deployment configurations." and "Uploading a file does not add it to other
  versions' manifests." Observed on the preview: a script `404` and an
  uninitialized explorer between 0 and 11 s after a deploy in a 7-minute
  loop, and once about 2 minutes after another deploy. Open tabs are not
  affected (no lazy-loaded chunks); a reload fixes the page. Since #168 the
  carried assets (Cache) cover HTML of the previous version loading its
  scripts from the new one. Known limitation, not covered: new HTML reaching
  a location still on the previous version, whose manifest lacks the new
  scripts (the same 0-11 s window). Covering it needs a two-phase deploy
  (both releases' assets first, the HTML second), which was not adopted:
  two deploys and a propagation wait each time.
- `bun run check` also runs `web:typecheck`, `web:test` and `web:build`.
- The `.astro` markup is not type-checked until #146.
- The legacy frontend in `apps/api` is frozen (fixes only) until #144 removes
  it.

## Alternatives

| Alternative                                                                 | Cost                                                                                                                                                          |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The web Worker takes the domain and forwards the whole API over the binding | CPU billed on both Workers for every API call; a web outage or a bad web deploy takes the public API down; rollback needs a redeploy or a domain reassignment |
| Pin TypeScript 6 and `@astrojs/check` to type-check `.astro` files          | A second TypeScript major in the workspace, about 70 lockfile lines                                                                                           |
| Proxy as Astro middleware                                                   | Never runs: with prerendered routes only the adapter builds an assets-only Worker                                                                             |
| Two `wrangler dev` processes (API and web) in development                   | The machine-wide dev registry can bind `API` to another checkout's API                                                                                        |
| Keep the session KV and Images bindings the adapter adds by default         | Two more resources to provision on the first deploy, both unused                                                                                              |
| Deploy the web Worker to `workers.dev` from #138                            | Every merge deploys before the migration is complete                                                                                                          |
