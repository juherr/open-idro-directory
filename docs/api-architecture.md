# API Architecture

The public API is a read-only Cloudflare Worker backed by Cloudflare D1. Git remains the canonical data history: source descriptors, raw snapshots, normalized datasets, reports, schemas, and changes are produced in the repository first. D1 is a disposable read model rebuilt from the generated Git artifacts.

The Worker never fetches or scrapes upstream registries. The pipeline remains:

```text
IDRO and secondary sources -> GitHub data pipeline -> data/* -> D1 import bundle -> Worker API
```

The API exposes consolidated parties and source-specific observations. A party is a computed view keyed by `countryCode + partyId`; observations are source claims and are not destructively merged. Conflicts are diagnostics and do not decide which source is correct.

The implementation lives under `apps/api`. Shared schemas are exposed through `packages/registry-model`, and import-bundle generation lives in `packages/registry-import`.

Every response includes dataset metadata and the disclaimer that this project is not an issuing authority.

## Routes and caching

The Worker serves the Hono app alone: `/api/*`, `/docs` and `/openapi.json`.
Any other path answers a JSON 404 `ROUTE_NOT_FOUND`. The website, its landing
page, explorer and country pages included, is the Astro Worker of `apps/web`
(see [ADR 0001](decisions/0001-astro-web-frontend.md)); the legacy frontend
this Worker served before was removed in #144.

A dataset response gets its headers only once its handler has succeeded
(`withDataset` in `src/http/app.ts`), so an error is never cached or answered
`304`. A success carries `Cache-Control`, `X-Dataset-Release`, and an ETag
derived from the request URL, the dataset release id and its checksum
(`datasetValidator`): a new release is never answered with a stale `304`. Every
error carries `Cache-Control: no-store` and no ETag, so it is neither cached
nor revalidated into a `304`.

The website in `apps/web` caches its HTML on its own terms: every page it
renders, the country pages included, carries `Cache-Control: public, max-age=0,
must-revalidate` (`HTML_CACHE_CONTROL` in `apps/web/src/country/cache.ts`), the
Workers static assets default its prerendered pages already get. A browser
therefore revalidates the page on every use and never keeps HTML that points at
`/_astro/*` scripts a later deploy removed. The country page ETag also covers
the web Worker deployment id, so a page from an earlier deploy is answered with
a `200`. The hashed `/_astro/*` assets are `public, max-age=31536000,
immutable` through `apps/web/public/_headers`, which must never match an HTML
path. Errors stay `no-store` without an ETag. The API's own caching above does
not change; see [ADR 0001](decisions/0001-astro-web-frontend.md), § Cache.

## D1 Read Budget

D1 bills every row a query reads, index entries included, and the free tier
stops at 5,000,000 rows read a day: past it, every query fails with error 7500
until midnight UTC, so the whole API answers `500` (#174). The database holds
one release, so a query searched on `dataset_release_id` alone reads the whole
release (about 6.4k parties, 8.7k roles and 8.7k observations).

Request-path queries search an index on a narrower column (`party_key`,
`country_code`), so they read rows in proportion to one party or one country.
`apps/api/tests/query-plans.test.ts` checks their `EXPLAIN QUERY PLAN` on the
migrated schema and fails when one falls back to the whole release. Rows read on
the published dataset of 2026-11-23, measured on a local D1 (miniflare reports
the same `rows_read` as production):

| Request                                           |                                               Rows read |
| ------------------------------------------------- | ------------------------------------------------------: |
| party detail (`/api/v1/parties/{cc}/{id}`)        |                                                about 10 |
| explorer page (list of 25 and one detail per row) | about 800; up to 6.4k for a search that matches nothing |
| country page (`/api/v1/countries/fr`)             |                   4.5k (`de`, the largest country: 16k) |
| landing statistics (`/api/v1/stats`)              |                   2 (60.5k for a release without stats) |

The landing and the explorer call `/api/v1/stats` for every new visitor. Its
aggregations read the whole release, 60.5k rows a call, which held the free
tier to about 80 visitors a day. The import computes these statistics once
(`packages/registry-import/src/stats.ts`) and stores them on the release row,
`dataset_releases.stats_json` (migration 0008). The endpoint serves that copy
from the active release it already reads: 2 rows a call, with the same body,
headers and ETag. The landing then costs no more than `/api/v1`: the D1 quota
would cover 2.5 million calls a day, so the 100,000 Worker requests a day of
Workers Free bind first, and the country pages and the explorer pages set what
remains of the D1 budget (about 1,100 country pages or 6,000 explorer pages a
day). The column writes no
extra row on import (3 rows for the release insert, with or without it).

A release imported before migration 0008 has no stored copy, and the endpoint
falls back to the aggregations. In production the Deploy API job applies the
migrations, imports the dataset, then deploys the Worker, so the Worker that
reads the column only goes live once the import has filled it. The fallback
therefore serves only local databases loaded before the migration, and a
rollback to an older commit, whose import leaves the column NULL.
`apps/api/tests/release-stats.test.ts` checks that both paths answer the
same body on the browser fixture and on `data/`; `query-plans.test.ts` fails
when the stored path reads any release table.

Some reads stay release-wide because no index narrows them: the `q` text
search (`LIKE '%x%'`, bounded by its `LIMIT` only when enough rows match), and
the country conflict count (`party_key LIKE ?`, no conflicts are published
yet). Before adding a query to a request path, check its plan, and add it to
`query-plans.test.ts`. A new index costs one written row per table row on every
import, so drop the ones it makes redundant.
