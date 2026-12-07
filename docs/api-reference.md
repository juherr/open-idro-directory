# API Reference

Base path: `/api/v1`.

Disclaimer: Open IDRO Directory is an independent aggregation project. It does not issue e-mobility identifiers and is not an authoritative source. Consumers must refer to the originating IDRO for legal, contractual, or operational verification.

Responses use JSON:

```ts
type SuccessResponse<T> = {
  data: T;
  meta: { datasetReleaseId: string; generatedAt: string; schemaVersion: string };
};
```

Endpoints:

- `GET /api/v1`: root metadata, disclaimer, and links.
- `GET /api/v1/health`: service health and active dataset availability.
- `GET /api/v1/dataset`: active dataset release metadata.
- `GET /api/v1/parties`: party list with `country`, `partyId`, `emobilityId`, `role`, `status`, `authority`, `source`, `hasConflict`, `q`, `cursor`, `limit`.
- `GET /api/v1/parties/{countryCode}/{partyId}`: consolidated party detail.
- `GET /api/v1/parties/{countryCode}/{partyId}/observations`: source claims for a party.
- `GET /api/v1/parties/{countryCode}/{partyId}/conflicts`: diagnostics for a party.
- `GET /api/v1/parties/{countryCode}/{partyId}/non-idrr-observations`: non-IDRR observations of a party, with `source`, `scheme`, `observationType`, `cursor`, `limit`; described below.
- `GET /api/v1/parties/{countryCode}/{partyId}/discrepancies`: discrepancy findings of a party, with `category`, `severity`, `cursor`, `limit`; described below.
- `GET /api/v1/sources`, `/sources/{sourceId}`, `/sources/{sourceId}/parties`, `/sources/{sourceId}/health`.
- `GET /api/v1/conflicts`: global conflict list.
- `GET /api/v1/discrepancies`: discrepancy findings, with `country`, `issuingRegistry`, `observedRegistry`, `category`, `severity`, `cursor`, `limit`; described below.
- `GET /api/v1/stats`: aggregate counts.
- `GET /api/v1/countries/{countryCode}`: country summary, described below.
- `GET /api/v1/resolve/{emobilityId}`: resolves five-character party prefixes, accepting compact or separator forms such as `FR026`, `FR-026`, and `FR*026`.
- `GET /openapi.json` and `GET /docs`.

Pagination uses cursors only. Default `limit` is 50; maximum is 200.

## Issuing Country, Observations, and Issuing Confirmation

A party response keeps three facts apart, and none of them is a claim of legal
validity:

- `issuingCountry`: the identifier's prefix country, which issues it. A listing
  by another country's register never changes it.
- Observations (`/parties/{countryCode}/{partyId}/observations`): every source
  that published the identifier, with its provenance. Several national or
  complementary observations can coexist for one identifier. Each carries
  `observationKind` and `observingJurisdiction`:
  - `ASSIGNMENT`: the register covers the identifier's country;
  - `CROSS_REGISTER_LISTING`: the register lists another country's identifier.
    That neither makes it the issuer nor says anything about the identifier's
    standing with its issuer. Its `authorityLevel` is `SECONDARY`.
  - `observingJurisdiction` is the country of the register that published the
    observation, or `null` for a listing by a register covering several
    countries (Benelux).
  - `upstreamStatus` is the status the register published when the status
    policy rewrote `status` (an `ACTIVE` listing of a country with official
    records is served `UNKNOWN`), and `null` otherwise. Read
    `upstreamStatus ?? status` for what the observing register says. An
    observation rewritten before the field existed (migration `0013`, API
    schema 1.7.0) reads `null` with `status` `UNKNOWN` until a dataset in
    which its source was rebuilt is imported: `upstreamStatus ?? status` then
    returns `UNKNOWN`, not the register's status.
- `roles[].issuing`: what the issuing country's register says about the
  identifier and role, evaluated independently of any listing elsewhere.
  `confirmation` is one of:
  - `CONFIRMED`: an issuing register lists it (`confirmedBy` names them);
  - `NOT_FOUND`: not found in the issuing register, every issuing register
    being current;
  - `SOURCE_STALE` / `SOURCE_UNAVAILABLE`: an issuing register is stale, or
    failed or disabled, so its silence proves nothing;
  - `UNSUPPORTED_ROLE`: the country's registers do not publish this role;
  - `NO_ISSUING_SOURCE`: no authoritative register covers the country.

  `confirmedBy` is empty unless the confirmation is `CONFIRMED`.

  A `CONFIRMED` confirmation also says when and how fresh it is:
  - `confirmedAt`: the latest retrieval among the records that confirm it;
  - `confirmingHealth`: the best health among the confirming registers.
    `CURRENT` means at least one of them is current. `STALE` or `UNAVAILABLE`
    means none is: the confirmation is not current and holds as of
    `confirmedAt` only.

  Both are aggregated independently: with several confirming registers, the
  date and the health may come from different registers.

  Both are `null` unless the confirmation is `CONFIRMED`, and on a
  confirmation imported before the dataset carried them (API schema 1.8.0,
  migration `0014`) until the next scheduled update.

For example, `DK*MON` is published by the Danish register and by the Swedish
national dataset. `GET /api/v1/parties/DK/MON` answers `issuingCountry: "DK"`,
a `preferredName` taken from `dk-fstyr`, and for each role
`issuing: { confirmation: "CONFIRMED", confirmedBy: ["dk-fstyr"] }`. Its
observations list both the `dk-fstyr` `ASSIGNMENT` and the
`se-energimyndigheten` `CROSS_REGISTER_LISTING` with
`observingJurisdiction: "SE"`: the Swedish listing does not imply a Swedish
assignment. That listing is served `status: "UNKNOWN"` with
`upstreamStatus: "ACTIVE"`: Sweden lists it as active, but cannot speak for the
Danish issuer.

`status`, `highestAuthorityLevel` and `hasConflict`, on the party and on each
role, are derived convenience values computed from the observations. They never
replace the observations or the issuing confirmation:

- `highestAuthorityLevel` is the strongest `authorityLevel` among the
  observations, so a party only listed outside its country is `SECONDARY`;
- `preferredName` comes from an assignment by the issuing register before any
  cross-register listing.

### Backward Compatibility (schema 1.4.0)

- The fields are additive: `issuingCountry`, `roles[].issuing`,
  `observationKind` and `observingJurisdiction` are new, and no field was
  removed or renamed. The OpenAPI document now describes the `Party`,
  `PartyRole`, `IssuingConfirmation` and `Observation` components.
- `observationKind` and `observingJurisdiction` are `null` until the first
  import after migration `0006`. `roles[].issuing.confirmation` and
  `roles[].issuing.confirmedBy` are `null` until the first import after it of a
  dataset carrying the issuing block. `null` means unknown, not unconfirmed.
- `highestAuthorityLevel` used to be `AUTHORITATIVE` for every party. It is now
  computed from the observations, so a party only listed outside its country is
  `SECONDARY`. This changes the results of the `?authority=` filter on
  `/parties` and the grouping by authority level in `/stats`.
- `preferredName` now prefers an assignment over a cross-register listing, so a
  party may change name where a listing was more recent than the assignment.

## Non-IDRR Observations

`GET /api/v1/parties/{countryCode}/{partyId}/non-idrr-observations` lists what
non-IDRR observation sources, such as the TII Data Exchange Platform
(`ie-tii-dxp`), report about a party identifier (API schema 1.5.0). These are
not the registry observations of `/observations`: they are never merged into
registry records and change no party status, role, conflict or statistic. The
absence of an observation never implies a deregistration.

Each item is a `NonIdrrObservation`:

- `key`, `scheme`, `countryCode`, `partyId`, `normalizedValue`, `role`,
  `status`, `confidence`;
- `organization`: `name`, `legalName`, `website` as the source reports them;
- `source`: `sourceId`, `name`, `authorityLevel`, `observationType`,
  `sourceRecordId`, `sourceValue`, `sourceUrl`, `evidenceUrl`, `firstSeenAt`,
  `lastSeenAt`;
- `lastObservedAt`: when the source was last read;
- `carriedOver`: `true` when the source was unreadable on the last run and the
  row was kept from an earlier one; such a row is dropped once its
  `lastObservedAt` is more than 30 days older than the run;
- `licence`: `name`, `url` and `attributionNotice` of the observation source,
  carried with each row since such a source is not listed in `/sources`.

Filters: `source`, `scheme` and `observationType`; pagination by `cursor` and
`limit`, in key order. Unlike the other party routes, a well-formed party the
registry does not hold answers `200`, with its observations or an empty list,
rather than `404 PARTY_NOT_FOUND`: an observation may name an identifier no
register holds yet. A malformed identifier answers `422 UNSUPPORTED_IDENTIFIER`
and an unknown filter `400 INVALID_QUERY`. Caching and ETags follow the other
dataset routes.

## Discrepancy Findings

`GET /api/v1/discrepancies` and
`GET /api/v1/parties/{countryCode}/{partyId}/discrepancies` list the findings
of `data/reports/discrepancies.json`: what an issuing register publishes
compared with what another source observes (introduced in API schema 1.6.0).
A finding is not a claim about an identifier's standing. Each item is a
`Discrepancy`, whose fields are listed in `docs/data-model.md` (« Discrepancy
Report »).

- `category`, `confidence`, `reason`, `summary` and `evidence` are served as
  the report wrote them, the sources' timestamps and health states included;
  only `severity` is upper-cased.
- A stale or unavailable issuing source keeps its own category,
  `SOURCE_STALE` or `SOURCE_UNAVAILABLE`: its silence is never presented as a
  removal.
- A finding without an identifier (a malformed row, a source-wide finding) is
  listed on `/discrepancies` only.

Filters on `/discrepancies`: `country`, `issuingRegistry`, `observedRegistry`,
`category` and `severity` (`HIGH`, `MEDIUM`, `LOW` or `INFO`). The party route
takes `category` and `severity`, since its path already names the party. Both
paginate by `cursor` and `limit`, in report order. Like the non-IDRR
observations, a well-formed party the registry does not hold answers `200`
with an empty list rather than `404 PARTY_NOT_FOUND`. A malformed party answers
`422 UNSUPPORTED_IDENTIFIER` and a bad filter `400 INVALID_QUERY`. Caching and
ETags follow the other dataset routes; the indexes behind each filter are in
`docs/api-architecture.md` (« Discrepancy findings »).

## Country Summary

`GET /api/v1/countries/{countryCode}` gathers what the directory knows about one
country. The code is an ISO 3166-1 alpha-2 code and is case-insensitive.

- `authorities`: every authority whose remit includes the country, each with the
  ids of its sources relevant to it. None is designated as _the_ IDRO: where
  several registers cover a country, as EV Roam and TII both do for Ireland,
  compare `sources[].countryObservations.byAuthorityLevel` to see which one is
  authoritative for it.
- `sources`: the sources whose registry declares the country, plus any source
  with identifiers in it. Each is the full `/sources/{sourceId}` payload with
  `countryObservations` (`total` and `byAuthorityLevel`) for that country.
- `coverage`: `status` is `PUBLISHED` when at least one identifier is known for
  the country, otherwise `NO_PUBLISHED_IDENTIFIERS`. `declaredRoles` is the union
  of the roles the declaring registers publish (`null` when not yet imported);
  `publishedRoles` counts the party roles actually present.
- `statistics`: `parties`, `partyRoles`, `observations`, `conflicts`, and
  `countsByStatus` for the country.
- `freshness`: the latest successful retrieval across the country's sources and
  the ids of those that are stale.
- `datasetTimestamp`: generation time of the active dataset.
- `links`: the summary itself and the country-filtered party and conflict lists.

A country with a known IDRO but no published register, such as Cyprus, returns
its authority and its disabled source with `NO_PUBLISHED_IDENTIFIERS`.

The website (`apps/web`), not the API, renders the same summary as HTML at
`/countries/{code}/` (lowercase); see
`docs/decisions/0001-astro-web-frontend.md`.

Errors use the standard error body:

- `422 INVALID_COUNTRY_CODE`: the code is not two letters.
- `404 COUNTRY_NOT_FOUND`: no source covers the country and no identifier
  carries it.

Sources also expose `registry.supportedRoles`, the roles a register declares it
publishes. It is `null` until the first import after migration `0005`.
