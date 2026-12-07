# Data Model

The normalized record key is:

```text
registryId + ":" + countryCode + ":" + partyId + ":" + role
```

`countryCode` is uppercase ISO 3166-1 alpha-2. `partyId` is uppercased for AFIREV because its public prefixes are alphanumeric uppercase IDs. `eMobilityId` is `countryCode + partyId` without separators.

Organizations are not used as identifiers. Similar names are not merged. Source-specific fields are preserved in `metadata`.

## Identifier Validity

A published record must carry a valid eMI3 identifier:

- `countryCode` matches `^[A-Z]{2}$`;
- `partyId` matches `^[A-Z0-9]{3}$` -- exactly three characters, as assigned by
  eMI3 and ISO 15118;
- `eMobilityId` matches `^[A-Z]{2}[A-Z0-9]{3}$`.

These patterns live in `src/domain/emi3-identifier.ts` and are the single source
of truth for the zod schemas, the record validator, and the generated JSON
Schemas.

A row can be kept out of the datasets for two reasons, and
`data/registry-invalid.json` reports both:

- `records`: rows a connector normalized into a record whose identifier then
  failed the rule, with their reason codes (`INVALID_COUNTRY`,
  `INVALID_PARTY_ID`).
- `rows`: raw upstream values a connector could not split into a country code
  and a party ID at all, so they never became a record. Each carries its
  `registryId`, the connector issue `code`, the rejected `sourceValue`, and the
  message.

They mean different things: a rejected row is upstream data the pipeline could
not read, an invalid record is data it read and then refused. Both are only
reported for sources whose run was actually ingested -- a source that fails its
safety thresholds republishes its previous records, so its discarded rows would
describe nothing. The same value published twice in one run is one problem, so
it is recorded once. A prefix naming no country at all, such as `ZZ`, is a
rejected row: it is unreadable, not foreign.

A well-formed identifier of a country the register does not cover is not kept
out: it is published as a cross-register listing (see
[Issuing Country And Observing Register](#issuing-country-and-observing-register)).
The file keeps a third bucket, `outOfJurisdiction`, for the entries earlier
builds recorded when such identifiers were refused. No build adds to it any
more; its entries keep their `registryId`, `code`, `sourceValue`,
`countryCode`, message, and history fields, so they stay readable.

### History And Corrections

The file is **append-only**. An identifier a source corrects or drops would
otherwise vanish without trace, so every entry stays and carries:

- `firstDetectedAt` and `lastDetectedAt`: the runs that first and last saw the
  problem in a source snapshot;
- `supersededBy`: the eMobility ID that replaced the rejected identifier
  upstream, or `null` when nothing did.

`supersededBy` is **written by hand** in `data/registry-invalid.json` and carried
over by every later build. Nothing derives it. The replacement is an upstream
re-assignment rather than a truncation, so it cannot be computed from the
rejected identifier: two different rejected values may well map to the same
corrected one. Matching on organisation names is not an option either, since
organisations are not identifiers. A value that is not a valid eMobility ID
fails the build.

Editorial note: describe these entries by identifier and registry, as the data
does. Do not single out a registry operator as having published bad data in
prose -- the goal is a correct directory, not public blame.

Excluded entries never appear in `data/registry.*`. The counters in
`data/stats.json` (`totalInvalidRecords`, `invalidRecordsByReason`,
`invalidRecordsByRegistry`, `totalRejectedRows`, `rejectedRowsByRegistry`)
describe only what the **current** run detected, so a corrected identifier stops
being reported as a live problem while staying in the history. An entry whose
`lastDetectedAt` is older than `generatedAt` is one the sources no longer
publish. `totalOutOfJurisdictionRows`, `outOfJurisdictionByRegistry`, and
`outOfJurisdictionByCountry` count the cross-register listings among the
published records, once per register and identifier, as
`data/reports/out-of-jurisdiction.json` lists them. They do not read the
`outOfJurisdiction` bucket, which no build adds to.

The rule applies to the official registry pipeline only. Complementary
observations use other identifier schemes with their own length rules.

## Authority, Registry, And Publication

A source descriptor separates three identities that were previously conflated in
one flat object:

- **Authority** (`config/authorities/<id>.yaml`): the appointed organisation. It
  carries `level`, `jurisdictions`, and its landing page. An authority is
  described once; every source it operates references it through `authorityId`,
  so the same organisation is never duplicated. A source may instead declare an
  inline `authority` when the organisation backs only that one source.
- **Registry** (`registry` in the source descriptor): the register the authority
  operates. It carries the register `url`, the `observationType` its entries
  represent, and `supportedRoles`. Its optional `jurisdictions` may only narrow
  the authority's scope, never widen it.
- **Publication** (`publication` in the source descriptor): the technical
  resource a connector consumes -- `connector`, `machineReadableUrl`,
  `refreshSchedule`, `enabled`, `verifiedAt`, and safety thresholds. Several
  publications may expose the same registry, so freshness belongs here.

`verifiedAt` records the date of the latest editorial verification; generated
source health metadata records the latest attempted and successful retrievals
independently.

Authoritativeness is expressed by `authority.level`, not by a boolean. Generated
data and API responses still carry a derived `official` field, which is true
exactly when `authority.level === "AUTHORITATIVE"` and the record is an
`ASSIGNMENT` (see below), and is never the source of truth. A null
`machineReadableUrl` means no stable machine-readable publication was found, not
that the registry is absent.

## Issuing Country And Observing Register

A record states two different facts, kept apart:

- the **issuing country** is the record's `countryCode`, read from the
  identifier's prefix. It names the country whose IDRO the identifier belongs
  to, whichever register published it;
- the **observing register** is `source.registryId`: the register the record was
  read from.

`source.observation` says how the two relate:

- `kind: ASSIGNMENT`: the register covers the issuing country (its
  `registry.jurisdictions`, or its authority's jurisdictions when the registry
  does not narrow them). `observingJurisdiction` is the record's `countryCode`.
- `kind: CROSS_REGISTER_LISTING`: the register lists another country's
  identifier. This neither makes the register the issuer nor says anything about
  the identifier's standing with its issuer. `observingJurisdiction` is the
  register's jurisdiction when it covers exactly one country, and `null` when it
  covers several: a Benelux register cannot say which of its countries observed
  the identifier.

`source.official` is true only for an `ASSIGNMENT` from an authoritative source.
A cross-register listing is always `official: false`, and the status policy
reports an `ACTIVE` listing as `UNKNOWN` (`metadata.statusPolicy`) when the
issuing country has official records: the observing register cannot speak for
the issuer. Neither value is a statement about the identifier's legal validity.

The status the register published is kept in `source.observation.status`,
present only on a record the status policy rewrote (`ACTIVE` today); `status`
holds the policy result. Read `status` for the published standing, and
`source.observation.status ?? status` for what the observing register says;
on a record rewritten before the field existed, that fallback returns
`UNKNOWN`, not the register's status, until its source is rebuilt. A record
the policy no longer covers gets its recorded upstream status back, without
`metadata.statusPolicy` nor `source.observation.status`. Records rewritten
before the field existed carry only `metadata.statusPolicy` on an `UNKNOWN`
status. The safety thresholds read that mark as an upstream `ACTIVE` when they
compare a publication with a rebuild, but no build ever writes a
`source.observation.status` inferred from it. A record carried from the
previous publication (its source not rebuilt, or failing) keeps the mark as
published. Ingesting a source does not carry the mark over, so a stale one,
such as on the `gb-evroam` listings the connector itself publishes `UNKNOWN`,
goes on that source's next successful rebuild.
The API serves the field as `upstreamStatus` on each observation
(`observations.upstream_status` in D1, see `docs/d1-import.md`).

The safety thresholds compare records as their register published them, so a
rewrite is never counted as an upstream change. A status conflict
(`CONFLICTING_STATUS`) compares `source.observation.status ?? status`: a
listing `ACTIVE` upstream conflicts with an `INACTIVE` issuing record, while a
status still `UNKNOWN`, such as the one `gb-evroam` writes for the listings it
does not assign, conflicts with nothing.

When a register stops publishing a listing, the record is dropped rather than
kept as a tombstone: a listing records an observation, not an assignment that
could have been withdrawn.

### Reference Scenarios

The scenarios of issue #91, and how each is represented:

1. `PL*XYZ` assigned and listed by the Polish IDRO: a `pl-eipa` record with
   `countryCode: PL`, `kind: ASSIGNMENT`, `observingJurisdiction: PL`,
   `official: true`.
2. `NL*TNM` listed in Poland: a `pl-eipa` record with `countryCode: NL`,
   `kind: CROSS_REGISTER_LISTING`, `observingJurisdiction: PL`,
   `official: false`. The Netherlands stays the issuing country; the Benelux
   register's own `NL*TNM` record, if it publishes one, is a separate record.
3. `DK*MON` observed in Sweden through OCPI: a `se-energimyndigheten` record
   with `countryCode: DK`, `kind: CROSS_REGISTER_LISTING`,
   `observingJurisdiction: SE`, `official: false`. Sweden is the observing
   register, not the issuer.
4. A `PL*...` identifier another public source lists while the Polish register
   does not: that source's listing record exists on its own. Nothing is added
   to or removed from the `pl-eipa` records, and the listing is not refused.
5. Absence from the issuing register is not represented as invalidity: the
   listing stays published, and its `issuing.confirmation` says `NOT_FOUND`
   (not found in the issuing register) only when every issuing register is
   current.
6. A stale, unavailable, unsupported, or failed issuing source changes nothing
   about the listings other registers publish. A failed source republishes its
   own previous records; another register's observation is never removed or
   flagged because of it.

Whether the issuing register confirms an identifier is a separate fact, derived
from these records by the classification rules of #49; it is not stored on the
observation but in the record's `issuing` block (see
[Issuing Confirmation](#issuing-confirmation)).

### Backward Compatibility

- `data/registry.json` and `data/registry.csv` gain rows: the cross-register
  listings that connectors used to refuse, for example `NL*TNM` in `pl-eipa`,
  `DK*MON` in `se-energimyndigheten`, `SE*VGC` in `es-ripree`, and the Irish
  entries of EV Roam (`gb-evroam` now covers `GB` only, so its `IE` entries are
  listings of identifiers Ireland issues).
- A consumer that filters by `countryCode` now also sees the listings other
  registers publish for that country. The two filters that remove them are not
  equivalent. `source.official` keeps only the assignments of authoritative
  sources: a non-authoritative source's record of a country it covers is an
  `ASSIGNMENT` with `official: false`, and this filter drops it.
  `source.observation.kind === "ASSIGNMENT"` keeps every assignment, whatever
  the source's authority, but needs the derivation below for records that
  carry no block.
- Records published before the block existed carry no `source.observation`.
  Derive it from the source's jurisdictions in `data/sources.json`: an
  `ASSIGNMENT` when they include the record's `countryCode`, a
  `CROSS_REGISTER_LISTING` otherwise.
- A cross-register listing a register no longer publishes is dropped from the
  build, not kept as an `INACTIVE` tombstone with `metadata.inactiveReason:
missing-from-official-source`. This also applies to listings an earlier build
  had already tombstoned: the first build with this model removes them. In
  practice this drops the few `IE` entries of `gb-evroam` that EV Roam had
  stopped publishing and that were kept as `INACTIVE` records; their keys no
  longer appear in `data/registry.json`.
- `outOfJurisdiction` in `data/registry-invalid.json` no longer grows; its
  existing entries stay.
- `data/reports/out-of-jurisdiction.json` keeps its shape but now lists the
  published cross-register listings, grouped by the register that lists them
  (see `docs/operations.md`).
- The out-of-jurisdiction counters of `data/stats.json` keep their names but
  now count those listings, not the `outOfJurisdiction` bucket.

## Issuing Confirmation

Every published record carries an `issuing` block saying what the registers
that issue its identifier report about it:

```json
"issuing": { "country": "DK", "confirmation": "NOT_FOUND", "confirmedBy": [] }
```

- `country` is the identifier's own country, the record's `countryCode`.
- `confirmation` is one of the six states below.
- `confirmedBy` lists, sorted and once each, the ids of the issuing registers
  that confirm the identifier. It is empty unless `confirmation` is
  `CONFIRMED`.
- `confirmedAt` and `confirmingHealth` say when and how fresh a confirmation
  is (see [Confirmation Freshness](#confirmation-freshness)). Both are absent
  unless `confirmation` is `CONFIRMED`.

The block is computed per identifier and role (`CC:PID:ROLE`) over all the
records of the build, so every record of the same identifier and role carries
the same block, whichever register published it. `DK*MON` listed by
`se-energimyndigheten` carries the answer of `dk-fstyr`, not of Sweden.

### Issuing Registers

The issuing registers of `CC:PID:ROLE` are the authoritative sources, enabled
or not, whose jurisdictions (the registry's, or the authority's when the
registry does not narrow them) include `CC` and whose `registry.supportedRoles`
include `ROLE`. A register limited to some roles is read through
`supportedRoles` alone: `at-ladestellen` publishes CPOs only, so it is no
issuing register of an Austrian EMSP identifier.

### States And Precedence

The first rule that matches gives the state:

1. `CONFIRMED`: an issuing register holds an `ASSIGNMENT` record of the
   identifier and role that its latest retrieval still listed
   (`source.lastSeenAt` equals `source.retrievedAt`), whatever the record's
   `status` and whatever that register's health. Cross-register listings and
   tombstones of identifiers the register stopped listing never confirm.
2. `NO_ISSUING_SOURCE`: no authoritative source covers the country.
3. `UNSUPPORTED_ROLE`: sources cover the country, but none publishes the
   role.
4. `SOURCE_UNAVAILABLE`: an issuing register is disabled, failed, or of
   unknown health. It outranks a stale one.
5. `SOURCE_STALE`: an issuing register is stale.
6. `NOT_FOUND`: every issuing register is current and none lists the
   identifier.

`NOT_FOUND` reads "not found in the issuing register". It never means the
identifier is invalid: the registers may lag, and the record stays published
whatever its state. None of the states is a statement about legal validity.

### Confirmation Freshness

A `CONFIRMED` block carries two more fields:

```json
"issuing": {
  "country": "DK",
  "confirmation": "CONFIRMED",
  "confirmedBy": ["dk-fstyr"],
  "confirmedAt": "2026-06-15T00:00:00.000Z",
  "confirmingHealth": "CURRENT"
}
```

- `confirmedAt` is the most recent `source.retrievedAt` among the records that
  confirm the identifier: when an issuing register last listed it.
- `confirmingHealth` is the best [health](#source-health) among the confirming
  registers, `CURRENT` before `STALE` before `UNAVAILABLE`. A disabled
  confirming register, or one of unknown health, counts as `UNAVAILABLE`.

The two fields are aggregated independently over every confirming register:
when several registers confirm an identifier, `confirmedAt` and
`confirmingHealth` may come from different registers, and neither describes a
single confirmation.

Only confirming records count: a tombstone or a cross-register listing moves
neither field. A confirmation stands whatever the register's health (rule 1
below), so `confirmingHealth` is what tells a current one apart: `STALE` or
`UNAVAILABLE` means no confirming register is current: the confirmation is not
current, and holds as of `confirmedAt` only.

Both fields are absent from every block whose `confirmation` is not
`CONFIRMED`, and from confirmations published before they existed.

### Source Health

The health of an issuing register is read from the build's result for that
source:

- never retrieved (no `lastSuccessfulRetrieval`): unavailable;
- not stale: current;
- stale, and its last successful retrieval is not the latest attempt: the fetch
  or the build failed, so unavailable;
- stale otherwise: the register answered, but the run reported an error, so
  stale. A source is stale as soon as its run has any error, so a parse,
  normalisation or safety-threshold error on a register that answered all give
  `SOURCE_STALE`.

A source a partial update (`directory update --source <id>`) does not rebuild
keeps the health published in `data/sources.json`, so the update classifies its
identifiers as the last full build did. Updating `se-energimyndigheten` alone
gives `DK*MON` the same block as a full build. A source with no published
health is unavailable, not current.

### CSV And Statistics

`data/registry.csv` carries the block, the observation kind and the upstream
status, then the confirmation date and health, in six columns appended after
`retrievedAt`:

- `issuingCountry`: `issuing.country`;
- `issuingConfirmation`: `issuing.confirmation`;
- `observationKind`: `source.observation.kind`, derived from the source's
  jurisdictions for a record that carries no observation block (see
  [Backward Compatibility](#backward-compatibility)), and empty for a record of
  a register no source describes;
- `upstreamStatus`: `source.observation.status`, empty unless the status policy
  rewrote `status`;
- `issuingConfirmedAt`: `issuing.confirmedAt`;
- `issuingConfirmingHealth`: `issuing.confirmingHealth`.

The last two follow `upstreamStatus` and are empty unless `issuingConfirmation`
is `CONFIRMED`, and for confirmations published before they existed.

`DK*MON` listed by `se-energimyndigheten` reads `DK`, `CONFIRMED`,
`CROSS_REGISTER_LISTING`. `confirmedBy` stays in the JSON exports only.

`data/stats.json` counts the records per state in
`recordsByIssuingConfirmation`, one per record like `recordsByStatus`, so an
identifier listed by two registers counts twice. A record without an `issuing`
block is not counted, and a state no record carries has no key.

### Compatibility

- `issuing` is optional in `schemas/registry.schema.json`. Records committed
  before it existed carry none, and every record gains it at the next scheduled
  run.
- The CSV columns are appended after the existing ones, so a consumer that
  reads columns by position keeps working. Their header names are camelCase,
  like the columns before them. The columns and
  `recordsByIssuingConfirmation` appear with the next scheduled run; the
  issuing cells stay empty for any record that carries no `issuing` block.
- `confirmedAt` and `confirmingHealth` are optional even on a `CONFIRMED`
  block: confirmations committed before they existed carry neither until the
  next scheduled run.
- The block is derived again on every build from every source. Its arrival, a
  change of state, or a newer `confirmedAt` or `confirmingHealth` is not a
  record change: the safety thresholds and the change
  report leave it out of their comparisons, and a build drops the published
  block before it derives the new one.

## Discrepancy Report

`data/reports/discrepancies.json` lists what the issuing registers and the
other sources disagree on; how each finding is derived is in
`docs/data-consolidation.md`. Its shape:

```json
{
  "generatedAt": "2026-06-15T00:00:00.000Z",
  "summary": {
    "totalFindings": 1,
    "byCategory": {
      "NOT_FOUND_IN_ISSUING_REGISTER": 1,
      "CONFLICTING_ROLE": 0,
      "REMOVED_FROM_ISSUING_REGISTER": 0,
      "ADDED_TO_ISSUING_REGISTER": 0,
      "CONFLICTING_NAME": 0,
      "CONFLICTING_STATUS": 0,
      "ISSUING_REGISTER_UNVERIFIABLE": 0,
      "OUTSIDE_ISSUING_REGISTER_SCOPE": 0,
      "DUPLICATE_IDENTIFIER": 0,
      "MALFORMED_IDENTIFIER": 0,
      "SOURCE_STALE": 0,
      "SOURCE_UNAVAILABLE": 0
    },
    "bySeverity": { "high": 1, "medium": 0, "low": 0, "info": 0 }
  },
  "countries": [
    {
      "countryCode": "DK",
      "issuingRegistryIds": ["dk-fstyr"],
      "pairs": [
        {
          "issuingRegistryId": "dk-fstyr",
          "observedRegistryId": "se-energimyndigheten",
          "findings": [
            {
              "category": "NOT_FOUND_IN_ISSUING_REGISTER",
              "severity": "high",
              "confidence": "high",
              "countryCode": "DK",
              "issuingRegistryId": "dk-fstyr",
              "observedRegistryId": "se-energimyndigheten",
              "identifier": {
                "countryCode": "DK",
                "partyId": "MON",
                "role": "CPO",
                "eMobilityId": "DKMON"
              },
              "issuingConfirmation": "NOT_FOUND",
              "summary": "DKMON (CPO) is listed by se-energimyndigheten and not found in the issuing register dk-fstyr.",
              "evidence": [
                {
                  "recordKey": "se-energimyndigheten:DK:MON:CPO",
                  "registryId": "se-energimyndigheten",
                  "retrievedAt": "2026-06-15T00:00:00.000Z",
                  "lastSeenAt": "2026-06-15T00:00:00.000Z",
                  "healthState": "CURRENT"
                },
                {
                  "recordKey": null,
                  "registryId": "dk-fstyr",
                  "retrievedAt": "2026-06-15T00:00:00.000Z",
                  "lastSeenAt": null,
                  "healthState": "CURRENT"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

- `summary.byCategory` and `summary.bySeverity` list every category and
  severity, zero counts included, in a fixed order.
- `countryCode` is `null` for a finding about a source that covers several
  countries (a duplicate or an unreadable value, say), and `issuingRegistryId`
  is `null` when no issuing register is involved.
- `identifier` and `issuingConfirmation` are `null` for source-level findings.
  `reason` is present only on the categories that refine their cause (for
  example `SOURCE_STALE` or `SOURCE_UNAVAILABLE` on an unverifiable finding).
- Every finding has at least one `evidence` entry: a record (`recordKey`) or a
  source-level observation (`recordKey: null`), with its `retrievedAt`. The
  optional fields carry what the category compares: role, status, organisation
  name, health state, record count, detection dates, or the connector's
  duplicate warning code and message.

The schema is `schemas/discrepancies.schema.json`. Compatibility: the report is
a new file; no existing dataset, schema or API response changes.

### Publication

The D1 import reads the report into its own table, `discrepancies` (migration
0012), one row per finding, checked first against the import contract of
`packages/registry-model` (`discrepancy-report.ts`). An absent report imports
no rows; a malformed one fails the import. `key` is the finding's zero-padded
ordinal in report order (countries, then pairs, then findings), since the
report has no natural key. The row keeps the identifier columns (`party_key`
is `CC:PID`, `NULL` for a finding without an identifier), the category, the
severity upper-cased, the confidence, both registry ids, the issuing
confirmation, the reason, the summary and the evidence array verbatim
(`evidence_json`). There is no foreign key to `parties`: a finding may name an
identifier the registry does not hold.

The API serves each row as a `Discrepancy` (API schema 1.6.0), on
`/api/v1/discrepancies` and
`/api/v1/parties/{countryCode}/{partyId}/discrepancies` (see
`docs/api-architecture.md`): `key`, `countryCode`, `issuingRegistryId`,
`observedRegistryId`, `category`, `severity` (`HIGH`, `MEDIUM`, `LOW` or
`INFO`), `confidence`, `identifier` (`countryCode`, `partyId`, `role`,
`eMobilityId`, or `null`), `issuingConfirmation`, `reason`, `summary` and
`evidence` as the report wrote it, source timestamps and health states
included. A `SOURCE_STALE` or `SOURCE_UNAVAILABLE` finding keeps that
category: it is never served as a removal. No existing table, payload or
statistic changes.

## Source Provenance And Reuse

The `reuse.status` field distinguishes the legal mechanism that applies:

- `licensed`: an explicit licence is published in `reuse.licence`;
- `statutory`: reuse relies on legislation recorded in `reuse.legalBasis`;
- `permission-granted`: the source owner granted permission outside a published licence;
- `restricted`: known terms restrict reuse;
- `unspecified`: no explicit reuse terms have been identified.

Public availability must not be represented as permission to reuse. A statutory
basis must not be represented as a Creative Commons or Open Data Commons licence.

## Complementary Observations

Non-IDRR sources use a separate `IdentifierObservation` model. Observations do
not overwrite official `NormalizedRegistryRecord` entries and are not emitted in
`data/registry.*`.

Observation records explicitly store:

- `scheme`: eMI3 operator/provider ID, OCPI party ID, OCN party ID, hub party ID,
  national internal ID, EVSE prefix, or unknown;
- `authorityLevel`: authoritative, supranational directory, secondary,
  self-asserted, or unverified;
- `observationType`: official assignment, directory entry, legacy assignment,
  network registration, infrastructure observation, self-declaration, or
  community observation;
- confidence score and reasons.

OCPI `country_code + party_id`, eMI3 IDs, and EVSE prefixes are separate schemes.
They must not be merged unless an explicit equivalence source provides evidence.

### Observation Sources

A descriptor whose `registry.observationType` is `OFFICIAL_ASSIGNMENT` or
`OFFICIAL_DIRECTORY_ENTRY` is a registry source (`isRegistrySource`). Any other
type (`INFRASTRUCTURE_OBSERVATION` for the TII DXP, `ie-tii-dxp`) makes it an
observation source. The source loader keeps the two kinds apart:
`loadSourceDefinitions()` returns the registry sources only, and
`loadObservationSourceDefinitions()` the observation sources. Observation
sources are therefore not fetched by `directory fetch`, not built into
`data/registry.*`, and not listed in `data/sources.json`.
`non-idrr:reports` loads both lists: it reads each enabled observation source
through its observation connector and feeds its observations to the reports
below, and uses the registry sources to scope each observation to its
jurisdiction's official records and to list them in `source-health.json`.
The `ie-tii-dxp` source is the first one enabled.

### Observation Snapshot

`data/reports/non-idrr-observations.json` holds every observation the
generic reports below were built from:

```json
{
  "generatedAt": "2026-12-04T11:00:00.000Z",
  "sources": [
    {
      "sourceId": "ie-tii-dxp",
      "name": "TII Data Exchange Platform (DXP) OCPI static data",
      "authorityLevel": "SECONDARY",
      "observationType": "INFRASTRUCTURE_OBSERVATION",
      "licence": "Creative Commons Attribution 4.0 International (CC BY 4.0)",
      "licenceUrl": "https://creativecommons.org/licenses/by/4.0/legalcode",
      "attributionNotice": "Source: Transport Infrastructure Ireland (TII), ...",
      "status": "current",
      "lastObservedAt": "2026-12-04T10:00:00.000Z"
    }
  ],
  "observations": [{ "key": "ie-tii-dxp:...", "carriedOver": false }]
}
```

`sources` lists every enabled observation source; `lastObservedAt` is the
latest `source.retrievedAt` of its observations in the snapshot, `null` when
it has none, except for a stale source whose carried observations have all
expired (see below). Each observation is an identifier observation plus
`carriedOver`.

When a source cannot be read (`status: "stale"`), including an enabled source
with no observation connector (`No observation connector for <id>`), its
observations are taken
verbatim from the previous snapshot and marked `carriedOver: true`. Their
`source.retrievedAt` stays the date of the run that last read them, so a
source carried over twice is not rejuvenated. Its `sources` entry keeps the
`name`, `licence`, `licenceUrl` and `attributionNotice` of its previous entry,
the terms its carried observations were read under, and takes them from the
current descriptor only when the previous snapshot has none. A stale source with no previous
snapshot contributes no observation, and a source that is disabled or removed
is dropped. A carried observation expires 30 days after its
`source.retrievedAt` (`MAX_CARRY_OVER_DAYS`), counted back from the run's
`generatedAt`: one exactly 30 days old is still carried, an older one is
dropped. A fresh source's observations are never filtered by age. A stale
source whose carried observations have all expired stays listed as `stale`,
with the `lastObservedAt` of its previous entry, so it still appears in each
report's `staleSources`. A previous
snapshot that cannot be parsed fails the run before any report is written.

### Generic Reports

`non-idrr-additions.json`, `non-idrr-conflicts.json` and
`non-idrr-overlap.json` are built from the fresh and the carried observations
of the snapshot. Each carries `generatedAt`, its entries, `attributions` and
`staleSources`. `attributions` holds the reuse terms of every source whose
observations fed the run, carried ones included, as
`{ sourceId, notice, licence, licenceUrl }`: a report fed by the DXP thus
carries TII's CC BY 4.0 notice even when the DXP is stale. A stale source's
terms come from its snapshot entry, not from its current descriptor.

Every entry carries `carriedOver` and `lastObservedAt`, the
`source.retrievedAt` of its observation. A carried observation is compared
with the current `registry.json` like a fresh one, so a conflict that the
register has since resolved is not reported. `staleSources` lists the sources
that could not be read this run as `{ sourceId, error, lastObservedAt }`,
where `lastObservedAt` is that of the snapshot's `sources` (`null` when
nothing was carried). An entry absent under a stale source is not a
resolution: the source was not read, or its carried observation expired.

An observation is compared only with the official records of its own
jurisdiction: records whose register shares a jurisdiction with the observing
source and whose country code lies in that source's jurisdictions. The TII DXP
showing `GB-WNI` is therefore not compared with `gb-evroam:GB:WNI`, another
holder. An observation from a source that is not described falls back to the
unscoped comparison.

`source-health.json` lists the described sources with a `status` of
`current`, `stale` or `disabled`. An observation source that could not be
read, or whose observations failed validation, is `stale`, and `latestError`
holds the error message; the command still exits 0 and the other sources are
reported normally. `observationCount` counts the observations read this run
only, never carried ones. A source fails too when its row errors exceed
`safety.maxParseErrorRatio`; below it, `rowIssues` lists the messages of the
rows it rejected and of its parse warnings (`[]` for every other source).

### IE DXP Reconciliation

`data/reports/ie-dxp-reconciliation.json` compares the TII DXP with the Irish
IDRO register (`ie-tii` CPO records only):

```json
{
  "generatedAt": "2026-12-04T11:00:00.000Z",
  "retrievedAt": "2026-12-04T10:00:00.000Z",
  "sourceId": "ie-tii-dxp",
  "sourceUrl": "https://dxp.tii.ie/ocpi/static",
  "registerSourceId": "ie-tii",
  "attribution": {
    "notice": "Source: Transport Infrastructure Ireland (TII), Data Exchange Platform (DXP) OCPI API, licensed under CC BY 4.0",
    "licence": "Creative Commons Attribution 4.0 International (CC BY 4.0)",
    "licenceUrl": "https://creativecommons.org/licenses/by/4.0/legalcode"
  },
  "counts": {
    "IDRO_ID_CONFIRMED": 11,
    "IDRO_ID_NOT_IN_REGISTER": 1,
    "ALTERNATIVE_ID_CORROBORATED": 2,
    "ALTERNATIVE_ID_UNDECLARED": 0,
    "REGISTER_CPO_NOT_IN_DXP": 5,
    "NAME_DIFFERS": 2
  },
  "items": []
}
```

Each item carries its `category`, the `idroId` (`CC-XXX`), the
`locationPartyId` for the alternative ID categories, the `registerKey`, the
DXP and register views of the operator, the observation keys used as
`evidence`, the `nameComparisons`, and a `note`. The categories:

- `IDRO_ID_CONFIRMED`: the DXP's IDRO identifier is in the register;
- `IDRO_ID_NOT_IN_REGISTER`: it is not;
- `ALTERNATIVE_ID_CORROBORATED`: a party ID the CPO uses on its locations is
  one of the register's "other known OCPI party IDs" for that CPO;
- `ALTERNATIVE_ID_UNDECLARED`: a location party ID the register does not
  declare for it;
- `REGISTER_CPO_NOT_IN_DXP`: a register CPO the DXP does not show;
  informational, since absence from the DXP is not deregistration;
- `NAME_DIFFERS`: the legal or trading names differ after normalizing case,
  punctuation and legal-form suffixes; informational.

The report is rewritten only when the DXP was read in the run and the
published registry holds at least one `ie-tii` CPO record. Otherwise the file
on disk is left as it is, and the command's summary line says why.

### Publication

The reports built from the observations stay in `data/reports/`. The
observations themselves reach D1: the import reads the snapshot
`non-idrr-observations.json` into its own table, `non_idrr_observations`
(see `docs/d1-import.md`), with the licence and attribution of each
observation's source. They are complementary evidence and are never merged
into the registry: they create no party, role, observation or conflict, count
in no release statistic and leave the dataset checksum unchanged. The absence
of an observation never implies a deregistration. The import still keeps only
the conflicts raised by a source listed in `sources.json`. Serving the
observations through the API is the second half of
[#184](https://github.com/juherr/open-idro-directory/issues/184).
