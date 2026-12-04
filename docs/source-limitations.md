# Source Limitations

Open IDRO Directory aggregates public upstream registries with different formats,
semantics, and publication practices. The generated dataset preserves source
provenance, but it is not an official copy of any national register.

## Cross-Source Limitations

Most upstream sources do not publish explicit reuse terms. Their `reuse.status`
is therefore `unspecified`; public access does not imply permission to
redistribute. Spain uses a statutory reuse basis, while Traficom, TII, and Via
Lietuva publish explicit licences.

Many sources publish identifiers without a lifecycle status. Connectors mark
those current entries as `ACTIVE`. When an official source no longer publishes a
previously observed identifier, the build keeps the record as `INACTIVE` with
`metadata.inactiveReason` set to `missing-from-official-source`; disappearance
does not prove revocation. This applies to the identifiers the source assigns.
A cross-register listing (another country's identifier the source lists) that
disappears is dropped instead: the source never assigned it (see
[data-model.md](data-model.md#issuing-country-and-observing-register)).

A failed fetch, parse, or safety check does not erase the last successful data.
The build retains the previous records and marks the source as stale in
`data/sources.json`.

The `machineReadableUrl` field identifies one primary structured resource. It
does not enumerate every request, role-specific query, page, or workbook used by
connectors that aggregate multiple resources.

## Source Matrix

| Source                 | Upstream format               | Published coverage                                                    | Main limitation                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | ----------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `at-ladestellen`       | Public JSON API               | Austrian CPO identifiers                                              | The public application supplies an API key from its client bundle. The connector depends on that public access pattern remaining available.                                                                                                                                                                                                                                                                                  |
| `benelux-idro`         | CSV export                    | CPO and EMSP identifiers for Belgium, the Netherlands, and Luxembourg | The export does not provide a normalized lifecycle status, so current rows are `ACTIVE`.                                                                                                                                                                                                                                                                                                                                     |
| `ch-suisseenergie`     | HTML page with Astro island   | Swiss CPO and EMP identifiers                                         | The connector reads the register from the page's embedded Astro island payload, so a redesign of the page can break it. It deduplicates locale copies by identifier.                                                                                                                                                                                                                                                         |
| `cy-ems`               | HTML page                     | No published identifiers                                              | The source is disabled. No public machine-readable CPO or MSP identifier register has been identified.                                                                                                                                                                                                                                                                                                                       |
| `de-bdew`              | Paginated JSON API            | Active German CPO and EMSP identifiers                                | The connector performs separate role queries and pagination. `machineReadableUrl` exposes only the shared endpoint.                                                                                                                                                                                                                                                                                                          |
| `dk-fstyr`             | HTML table                    | Danish CPO and MSP identifiers                                        | The connector parses page markup because no public registry export has been identified. Markup changes can break extraction.                                                                                                                                                                                                                                                                                                 |
| `es-ripree`            | XML export                    | Spanish CPO and EMSP identifiers                                      | Unknown company types are skipped. Reuse relies on Spanish Law 37/2007 rather than an explicit open-data licence.                                                                                                                                                                                                                                                                                                            |
| `fi-traficom`          | HTML table                    | Finnish identifiers with explicit CPO or MSP roles                    | Traficom is the IDRO and registry source. Fintraffic separately operates the National Access Point for charging-infrastructure data. Other observed IDs are skipped when their roles are not explicit.                                                                                                                                                                                                                       |
| `fr-afirev`            | Public JSON API               | French CPO and EMSP prefixes                                          | AFIREV `SUSPENDED` maps to `UNKNOWN`. A `BOTH` type creates separate CPO and EMSP records.                                                                                                                                                                                                                                                                                                                                   |
| `gb-evroam`            | Public JSON API               | GB identifiers and cross-register IE identifiers                      | GB entries are authoritative EV Roam assignments. IE entries are cross-register listings (`official: false`) because TII is the Irish registrar.                                                                                                                                                                                                                                                                             |
| `gr-electrokinisi`     | HTML table                    | Greek CPO and EMSP identifiers                                        | No structured export has been identified. The connector depends on server-rendered table markup.                                                                                                                                                                                                                                                                                                                             |
| `hr-croidro`           | HTML table                    | Croatian CPO and MSP identifiers                                      | The connector parses the search page markup, so markup changes can break extraction. The CSV export the page links is not used: without the page's session cookie it returns its header row alone, and it drops the `HR-` prefix and the non-ASCII letters of organization names. Rows are normalized as `ACTIVE` because the source does not expose a lifecycle status.                                                     |
| `hu-idro`              | HTML list                     | Hungarian CPO and MSP identifiers                                     | The connector skips entries whose role label is unknown and depends on server-rendered markup.                                                                                                                                                                                                                                                                                                                               |
| `ie-tii`               | PDF register                  | Irish CPO and eMSP identifiers                                        | TII is the appointed IDRO and publishes the authoritative register on zevi.ie (see Irish Register). Extraction requires Poppler `pdftotext`; PDF layout or filename changes can break parsing or retrieval.                                                                                                                                                                                                                  |
| `lt-vialietuva`        | OCPI locations API            | Lithuanian CPO identifiers observed in charging locations             | The connector derives CPO party IDs from location records and does not provide an eMSP register. Multiple locations collapse into one CPO record.                                                                                                                                                                                                                                                                            |
| `lv-lvceli`            | JSON response containing HTML | Latvian CPO and EMSP identifiers                                      | The API wraps the register as an HTML table inside JSON. Table markup changes can break extraction.                                                                                                                                                                                                                                                                                                                          |
| `pl-eipa`              | Semicolon-delimited CSV       | Polish CPO and EMSP identifiers                                       | Current export rows are normalized as `ACTIVE` because the source does not expose a lifecycle status.                                                                                                                                                                                                                                                                                                                        |
| `pt-mobie`             | PDF register                  | Portuguese party identifiers                                          | The connector extracts table text from a PDF. PDF layout or filename changes can break parsing or retrieval.                                                                                                                                                                                                                                                                                                                 |
| `se-energimyndigheten` | Two XLSX workbooks            | Swedish CPO and EMSP identifiers                                      | The connector combines separate CPO and EMSP workbooks. `machineReadableUrl` points only to the primary CPO workbook; each record retains its actual workbook URL. The EMSP workbook has no stable name (`register-for-emsp-2026.xlsx` since October 2026), so its link is read from the landing page. Both are fetched under `/globalassets/`, without the cache-busting segment the landing page rewrites on every upload. |
| `si-nap`               | XLSX download                 | Slovenian CPO and MSP identifiers                                     | The repository download endpoint and workbook structure must remain stable. Current rows are normalized as `ACTIVE`.                                                                                                                                                                                                                                                                                                         |

## Status Normalization

AFIREV is the only current connector that maps a detailed upstream lifecycle
status. It uses the following mapping:

| AFIREV status | Normalized status |
| ------------- | ----------------- |
| `ACTIVE`      | `ACTIVE`          |
| `INACTIVE`    | `INACTIVE`        |
| `SUSPENDED`   | `UNKNOWN`         |
| Unknown value | `UNKNOWN`         |

The original AFIREV value remains available in `metadata.afirevStatus`.

## Role Expansion And Deduplication

AFIREV type `BOTH` creates separate CPO and EMSP records with the same party
identifier. SuisseEnergie removes locale duplicates, Via Lietuva collapses
multiple locations for the same CPO, and the Swedish connector combines two
role-specific workbooks.

The registry does not merge organizations by name. Overlapping claims from
different sources retain separate source records and provenance.

## Irish Register

The `ie-tii` connector reads the latest PDF edition the ZEVI listing page links
(see "Dated URLs" below). Each record carries the edition's date in
`metadata.tiiRegisterDate`, read from the register's "Last Updated" line, and
the URL of the edition fetched in `source.sourceUrl`; an edition without a date
still parses, with a `TII_REGISTER_DATE_MISSING` warning.

- **Hosting.** Since the 9 November 2026 edition the register is published on
  zevi.ie instead of tii.ie, and reused under the zevi.ie terms: Government
  copyright, reproduction allowed with acknowledgement of the source,
  third-party material excluded. TII's CC BY 4.0 policy covers the information
  TII publishes itself.
- **Dated URLs.** Each edition has its own dated file name: the 9 November
  edition was superseded three weeks later. The latest one is linked from the
  ZEVI page
  [What is the IDRO?](https://www.zevi.ie/afi-data-office/what-is-the-identification-registration-organisation)
  (the `/alternative-fuels-data-office/` path redirects there), itself linked
  from TII's IDRO page. The connector reads that page and fetches the one
  register PDF it links, on `www.zevi.ie` or `www.tii.ie` only
  ([#185](https://github.com/juherr/open-idro-directory/issues/185)).
- **Fallback and older editions.** When the page cannot be read, links no
  register, several distinct ones, or one on another host, the connector
  fetches the descriptor URL instead. The build warns with
  `TII_REGISTER_DISCOVERY_FAILED`, and the change report lists the source
  under "Discovery fallbacks". An edition whose "Last Updated" date is earlier
  than the published one fails with `TII_OLDER_EDITION`: the source keeps its
  published records and turns stale. The change report states each change of
  edition, with the previous and new date and URL. The "Last Updated" date
  remains the staleness signal: a fallback to the same edition passes.
- **Clipped trading name.** The 9 November edition prints Source EV's trading
  name as `Limited`, the last word of a clipped cell. A trading name that is
  only a company form (`Limited`, `Ltd`, `Ltd.`) is not used as the
  organization name: the record falls back to the legal entity name, keeps the
  raw value in `metadata.tiiTradingName`, and the build warns with
  `TII_TRADING_NAME_SUFFIX_ONLY`.
- **Wrapped cells.** Names may wrap above or below the line that carries the
  party ID. The parser attributes each wrapped cell to the next row when that
  row leaves the cell empty, otherwise to the previous one.
- **Alternative IDs.** The "Other known OCPI Party IDs" column (`IE-EGO` for
  EZO, `GB-WNI` for Weev) stays in `metadata.tiiOcpiPartyIds`. It creates no
  record and confirms no GB identifier.

`tests/unit/tii-parser.test.ts` covers the three captured editions
(`tests/fixtures/ie-tii/`: March, 9 November and 30 November 2026), the date,
the trading-name fallback and the alternative IDs.
`tests/unit/tii-register-discovery.test.ts` covers the discovery on a capture of
the listing page (`idro-listing-page-2026-12.html`), the fallback and the
older-edition guard.

### TII Data Exchange Platform

The `ie-tii-dxp` source reads the static OCPI feed of TII's Data Exchange
Platform (`https://dxp.tii.ie/ocpi/static`). It is an observation source:
evidence for `data/reports/`, never registry input (see "Complementary
Observations" in `docs/data-model.md`).

- **CPOs only.** The feed carries charge point operators, no eMSPs, and only
  those that report infrastructure to the DXP, with the infrastructure
  eligible for publication. A register CPO absent from the DXP is reported as
  `REGISTER_CPO_NOT_IN_DXP`, which is informational: absence from the DXP is
  not deregistration.
- **Freshness.** The
  [DXP API Service page](https://www.zevi.ie/data-exchange-platform-dxp-api-service)
  states that static data "should be updated within 24 hours of a change". A
  change in the DXP can therefore lag the operator by up to a day.
- **Rate limiting.** Access is open without registration, and rate limiting
  is applied automatically, but its limits are not published. The source is
  read once per `non-idrr:reports` run; a failed read leaves the previous
  reconciliation report in place and marks the source `stale`.
- **Third parties.** Location `owner` and `suboperator` entries (schools,
  pharmacies, clubs) are third parties and are never extracted.
- **Licence.** TII licenses the data under CC BY 4.0. Every report the DXP
  feeds carries the notice "Source: Transport Infrastructure Ireland (TII),
  Data Exchange Platform (DXP) OCPI API, licensed under CC BY 4.0".

## Operational Dependencies

The Irish and Portuguese connectors require Poppler `pdftotext`. Binary and
generated resource URLs, including PDF, XLSX, and framework-generated data
paths, can change without a redirect even when the human-facing registry page
remains stable. Connectors that read data embedded in a page share the same
exposure to upstream redesigns.

Safety thresholds stop publication when a source produces unexpectedly large
deletions, changes, or parse-error ratios. Operators must investigate those
failures rather than lower thresholds to accept an unexplained upstream change.
