import type {
  FetchContext,
  FetchResult,
  NormalizeInput,
  ObservationNormalizeOutput,
  ObservationParseOutput,
  ObservationSourceConnector,
  ParseInput,
} from "../connector.js";
import {
  makeObservationKey,
  type IdentifierObservation,
  type IdentifierScheme,
  type SourceAssessment,
} from "../../domain/identifier-observation.js";
import { compareStrings } from "../../domain/string-order.js";
import { getText } from "../../infrastructure/http/http-client.js";
import { parseDxpSnapshot } from "./dxp.parser.js";
import type { DxpCpoRecord } from "./dxp.types.js";

const SOURCE_HOSTS = ["dxp.tii.ie"];
// The live feed is about 3.6 MB; leave room for growth without accepting an
// unbounded body.
const MAX_BYTES = 16_000_000;

/**
 * TII's Data Exchange Platform, read as infrastructure evidence: the IDRO
 * identifier each CPO declares and the OCPI party IDs its locations are
 * published under. Never an attribution, and CPO-only.
 */
export class TiiDxpConnector implements ObservationSourceConnector<DxpCpoRecord> {
  readonly sourceId = "ie-tii-dxp";

  async fetch(context: FetchContext): Promise<FetchResult[]> {
    const response = await getText(context.source.registry.url, {
      timeoutMs: 60_000,
      retries: 2,
      maxBytes: MAX_BYTES,
      allowedHosts: SOURCE_HOSTS,
      userAgent: context.userAgent,
      headers: { Accept: "application/json" },
    });
    return [
      {
        status: "changed",
        sourceId: this.sourceId,
        body: response.body,
        contentType: response.contentType,
        finalUrl: response.finalUrl,
        httpStatus: response.status,
        retrievedAt: context.retrievedAt,
        checksum: response.checksum,
        etag: response.etag,
        lastModified: response.lastModified,
      },
    ];
  }

  async parse(input: ParseInput): Promise<ObservationParseOutput<DxpCpoRecord>> {
    try {
      return parseDxpSnapshot(input.body);
    } catch (error) {
      return {
        records: [],
        warnings: [],
        errors: [
          {
            severity: "error",
            code: "DXP_INVALID_SNAPSHOT",
            message: error instanceof Error ? error.message : String(error),
            sourceId: input.source.id,
          },
        ],
      };
    }
  }

  async normalize(input: NormalizeInput<DxpCpoRecord>): Promise<ObservationNormalizeOutput> {
    const observations: IdentifierObservation[] = [];
    for (const record of input.records) {
      observations.push(
        observation(input, record, "EMI3_OPERATOR_ID", record.idroId, [
          "IDRO identifier the CPO declares on the TII DXP; CPO-supplied data, not an attribution.",
        ]),
      );
      for (const partyId of record.locationPartyIds) {
        observations.push(
          observation(input, record, "OCPI_PARTY_ID", partyId, [
            "OCPI party ID the CPO's locations are published under on the TII DXP.",
          ]),
        );
      }
    }
    observations.sort((left, right) => compareStrings(left.key, right.key));
    return { observations, warnings: [], errors: [] };
  }

  async assess(observations: IdentifierObservation[]): Promise<SourceAssessment> {
    return {
      sourceId: this.sourceId,
      scores: {
        authority: 3,
        freshness: 4,
        machineReadability: 5,
        coverage: observations.length > 0 ? 2 : 0,
        legalClarity: 5,
        stability: 3,
        uniquenessValue: 3,
        maintenanceCost: 4,
      },
      reasons: [
        "Published by TII, the Irish IDRO, from data the CPOs supply under AFIR.",
        "CPOs only, and only those live on the DXP: absence is not deregistration.",
        "OCPI 2.2.1 JSON under CC BY 4.0.",
      ],
    };
  }
}

function observation(
  input: NormalizeInput<DxpCpoRecord>,
  record: DxpCpoRecord,
  scheme: IdentifierScheme,
  value: string,
  reasons: string[],
): IdentifierObservation {
  const [countryCode = "", partyId = ""] = value.split("-");
  const url = input.source.registry.url;
  return {
    key: makeObservationKey({
      sourceId: input.source.id,
      scheme,
      countryCode,
      partyId,
      role: "CPO",
      sourceRecordId: record.sourceRecordId,
      sourceValue: value,
    }),
    scheme,
    countryCode,
    partyId,
    normalizedValue: `${countryCode}${partyId}`,
    role: "CPO",
    status: "ACTIVE",
    organization: {
      name: record.tradingName ?? record.legalEntityName,
      legalName: record.legalEntityName,
      website: record.websites[0] ?? null,
    },
    source: {
      sourceId: input.source.id,
      authorityLevel: "SECONDARY",
      observationType: "INFRASTRUCTURE_OBSERVATION",
      sourceRecordId: record.sourceRecordId,
      sourceValue: value,
      sourceUrl: url,
      evidenceUrl: url,
      firstSeenAt: input.retrievedAt,
      lastSeenAt: input.retrievedAt,
      retrievedAt: input.retrievedAt,
    },
    confidence: { score: 0.6, reasons },
    metadata: {
      dxpIdroId: record.idroId,
      dxpLegalEntityName: record.legalEntityName,
      dxpTradingName: record.tradingName,
      dxpOperatorWebsites: record.websites.join(";"),
    },
  };
}
