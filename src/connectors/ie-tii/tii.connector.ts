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
import { getBinary, sha256 } from "../../infrastructure/http/http-client.js";
import type { ValidationIssue } from "../../domain/validation-issue.js";
import { observedSource } from "../../domain/registry-observation.js";
import {
  parseCrossRegisterIdentifier,
  rejectedIdentifierWarning,
} from "../../validation/identifier-scope.js";
import { parseTiiSnapshot } from "./tii.parser.js";
import type { TiiRow } from "./tii.types.js";

// TII moved the register to zevi.ie with the 9 November 2026 edition.
const SOURCE_HOSTS = ["www.tii.ie", "www.zevi.ie"];

export class TiiConnector implements RegistryConnector<TiiRow> {
  readonly sourceId = "ie-tii";

  async fetch(context: FetchContext): Promise<FetchResult> {
    const response = await getBinary(context.source.registry.url, {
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
            sourceUrl: input.source.registry.url,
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
            tiiRegisterDate: sourceRecord.registerDate,
          },
        });
      }
    }

    return { records, warnings, errors };
  }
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
