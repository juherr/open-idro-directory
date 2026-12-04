import type {
  FetchContext,
  FetchResult,
  NormalizeInput,
  NormalizeOutput,
  ParseInput,
  ParseOutput,
  RegistryConnector,
} from "../connector.js";
import {
  makeRegistryKey,
  type NormalizedRegistryRecord,
  type RegistryRole,
} from "../../domain/registry-record.js";
import { getBinary, getText, sha256 } from "../../infrastructure/http/http-client.js";
import type { ValidationIssue } from "../../domain/validation-issue.js";
import { observedSource } from "../../domain/registry-observation.js";
import {
  parseCrossRegisterIdentifier,
  rejectedIdentifierWarning,
} from "../../validation/identifier-scope.js";
import { parseTiiSnapshot } from "./tii.parser.js";
import { TII_REGISTER_DATE_KEY } from "../../domain/source-discovery.js";
import type { TiiRegisterDiscovery, TiiRow } from "./tii.types.js";

// TII moved the register to zevi.ie with the 9 November 2026 edition.
const SOURCE_HOSTS = ["www.tii.ie", "www.zevi.ie"];

/**
 * The zevi.ie page that links the current edition of the register, linked from
 * TII's IDRO page. `/alternative-fuels-data-office/...` redirects here.
 */
export const TII_REGISTER_LISTING_URL =
  "https://www.zevi.ie/afi-data-office/what-is-the-identification-registration-organisation";

const MAX_LISTING_PAGE_BYTES = 2_000_000;

/** A register PDF file name, such as `20261130-IDRO-Public-Register.pdf`. */
const REGISTER_PDF = /idro[^/]*register[^/]*\.pdf$/i;

/**
 * The register PDF the listing page links, as an absolute URL. Each edition
 * gets a new dated file name, so the link is the only stable way to the
 * current one. Throws when the page links no register, several distinct ones,
 * or one off the hosts the connector may fetch: any of those means the page is
 * not the one we know, and guessing would publish the wrong edition.
 */
export function findTiiRegisterPdfUrl(html: string, pageUrl: string) {
  const urls = new Set<string>();
  for (const match of html.matchAll(/href="([^"]+)"/gi)) {
    const href = match[1] ?? "";
    if (!URL.canParse(href, pageUrl)) continue;
    const url = new URL(href, pageUrl);
    if (REGISTER_PDF.test(url.pathname)) urls.add(url.toString());
  }
  if (urls.size === 0) {
    throw new Error(`No IDRO public register link was found on ${pageUrl}.`);
  }
  if (urls.size > 1) {
    throw new Error(
      `${urls.size} IDRO public register links were found on ${pageUrl}: ${[...urls].join(", ")}.`,
    );
  }
  const [url] = [...urls] as [string];
  const host = new URL(url).hostname;
  if (!SOURCE_HOSTS.includes(host)) {
    throw new Error(
      `The register link on ${pageUrl} points to ${host}, which is not an allowed host.`,
    );
  }
  return url;
}

export class TiiConnector implements RegistryConnector<TiiRow> {
  readonly sourceId = "ie-tii";

  async fetch(context: FetchContext): Promise<FetchResult> {
    const { url, discovery } = await discoverRegisterUrl(context);
    const response = await getBinary(url, {
      timeoutMs: 30_000,
      retries: 2,
      maxBytes: 2_000_000,
      allowedHosts: SOURCE_HOSTS,
      userAgent: context.userAgent,
      headers: {
        Accept: "application/pdf,*/*",
        Referer: context.source.authority.homepageUrl,
      },
    });
    const body = JSON.stringify({
      url: response.finalUrl,
      pdfBase64: response.body.toString("base64"),
      discovery,
    });

    return {
      status: "changed",
      sourceId: this.sourceId,
      body,
      contentType: "application/json",
      finalUrl: response.finalUrl,
      httpStatus: response.status,
      retrievedAt: context.retrievedAt,
      checksum: sha256(body),
      etag: response.etag,
      lastModified: response.lastModified,
    };
  }

  async parse(input: ParseInput): Promise<ParseOutput<TiiRow>> {
    try {
      return await parseTiiSnapshot(input.body);
    } catch (error) {
      return {
        records: [],
        warnings: [],
        errors: [
          {
            severity: "error",
            code: "TII_INVALID_SNAPSHOT",
            message: error instanceof Error ? error.message : String(error),
          },
        ],
      };
    }
  }

  async normalize(input: NormalizeInput<TiiRow>): Promise<NormalizeOutput> {
    const warnings: ValidationIssue[] = [];
    const errors: ValidationIssue[] = [];
    const records: NormalizedRegistryRecord[] = [];
    const seen = new Set<string>();
    const olderEdition = olderEditionError(input);
    if (olderEdition) errors.push(olderEdition);

    for (const sourceRecord of input.records) {
      const tradingName = displayableTradingName(sourceRecord.tradingName);
      if (sourceRecord.tradingName && !tradingName) {
        warnings.push({
          severity: "warning",
          code: "TII_TRADING_NAME_SUFFIX_ONLY",
          message: `Irish IDRO party ${sourceRecord.idroIssuedPartyId} has trading name "${sourceRecord.tradingName}", only a company form; its legal name "${sourceRecord.legalEntityName}" is used instead.`,
          sourceId: input.source.id,
        });
      }
      const identifiers = [
        ...(sourceRecord.isCpo
          ? [{ role: "CPO" as const, sourceValue: sourceRecord.idroIssuedPartyId }]
          : []),
        ...(sourceRecord.isEmsp
          ? [{ role: "EMSP" as const, sourceValue: sourceRecord.idroIssuedPartyId }]
          : []),
      ];
      for (const identifier of identifiers) {
        const parsed =
          parseIrishIdentifier(identifier.sourceValue) ??
          parseCrossRegisterIdentifier(input.source, identifier.sourceValue);
        if (!parsed) {
          warnings.push(
            rejectedIdentifierWarning(input.source, {
              codePrefix: "TII",
              subject: "Irish IDRO identifier",
              value: identifier.sourceValue,
            }),
          );
          continue;
        }

        const key = makeRegistryKey(
          input.source.id,
          parsed.countryCode,
          parsed.partyId,
          identifier.role,
        );
        if (seen.has(key)) continue;
        seen.add(key);

        const { official, observation } = observedSource(input.source, parsed.countryCode);

        records.push({
          key,
          countryCode: parsed.countryCode,
          partyId: parsed.partyId,
          eMobilityId: `${parsed.countryCode}${parsed.partyId}`,
          role: identifier.role satisfies RegistryRole,
          status: "ACTIVE" as const,
          organization: {
            name: tradingName ?? sourceRecord.legalEntityName,
            legalName: sourceRecord.legalEntityName,
            website: null,
          },
          source: {
            registryId: input.source.id,
            official,
            sourceRecordId: `${parsed.countryCode}${parsed.partyId}`,
            sourceUrl: sourceRecord.registerUrl ?? input.source.registry.url,
            sourceValue: identifier.sourceValue,
            firstSeenAt: input.retrievedAt,
            lastSeenAt: input.retrievedAt,
            retrievedAt: input.retrievedAt,
            observation,
          },
          metadata: {
            tiiLegalEntityName: sourceRecord.legalEntityName,
            tiiTradingName: sourceRecord.tradingName,
            tiiOcpiPartyIds: sourceRecord.ocpiPartyIds.join(";"),
            [TII_REGISTER_DATE_KEY]: sourceRecord.registerDate,
          },
        });
      }
    }

    return { records, warnings, errors };
  }
}

/**
 * The register URL to fetch: the edition the listing page links, or the
 * descriptor URL when the page cannot tell. The fallback is recorded, never
 * silent, and the build refuses an edition older than the published one.
 */
async function discoverRegisterUrl(
  context: FetchContext,
): Promise<{ url: string; discovery: TiiRegisterDiscovery }> {
  try {
    const page = await getText(TII_REGISTER_LISTING_URL, {
      timeoutMs: 30_000,
      retries: 2,
      maxBytes: MAX_LISTING_PAGE_BYTES,
      allowedHosts: SOURCE_HOSTS,
      userAgent: context.userAgent,
      headers: {
        Accept: "text/html,*/*",
        Referer: context.source.authority.homepageUrl,
      },
    });
    return {
      url: findTiiRegisterPdfUrl(page.body, page.finalUrl),
      discovery: { status: "discovered", pageUrl: page.finalUrl },
    };
  } catch (error) {
    return {
      url: context.source.registry.url,
      discovery: {
        status: "fallback",
        pageUrl: TII_REGISTER_LISTING_URL,
        reason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

/**
 * An error when the fetched register is dated before the edition already
 * published, or carries no `Last Updated` date while the published edition
 * does, so the build keeps the published records instead of rolling them back:
 * the descriptor fallback can point at a superseded edition. Nothing is
 * compared when the published records carry no date.
 */
function olderEditionError(input: NormalizeInput<TiiRow>): ValidationIssue | null {
  const fetched = input.records.find((record) => record.registerDate)?.registerDate;
  const published = latestRegisterDate(input.previous ?? []);
  if (!published) return null;
  if (!fetched) {
    return {
      severity: "error",
      code: "TII_UNDATED_EDITION",
      message: `The fetched Irish IDRO register carries no Last Updated date, while the published edition is dated ${published}; the published records are kept.`,
      sourceId: input.source.id,
    };
  }
  if (fetched >= published) return null;
  return {
    severity: "error",
    code: "TII_OLDER_EDITION",
    message: `The fetched Irish IDRO register is dated ${fetched}, older than the published edition of ${published}; the published records are kept.`,
    sourceId: input.source.id,
  };
}

// ISO dates compare in calendar order as strings.
function latestRegisterDate(records: readonly NormalizedRegistryRecord[]) {
  let latest: string | null = null;
  for (const record of records) {
    const date = record.metadata[TII_REGISTER_DATE_KEY];
    if (typeof date === "string" && (latest === null || date > latest)) latest = date;
  }
  return latest;
}

function parseIrishIdentifier(value: string) {
  const match = /^(IE)([A-Z0-9]{3})$/i.exec(value.trim());
  if (!match) return null;
  return { countryCode: "IE", partyId: (match[2] ?? "").toUpperCase() };
}

/**
 * The trading name, unless it is only a company form such as `Limited`: the
 * register sometimes prints the last word of a clipped cell, which names no
 * one.
 */
function displayableTradingName(tradingName: string | null) {
  if (!tradingName || /^(limited|ltd\.?)$/i.test(tradingName.trim())) return null;
  return tradingName;
}
