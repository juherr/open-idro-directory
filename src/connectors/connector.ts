import type { SourceDefinition } from "../domain/source-definition.js";
import type { IdentifierObservation, SourceAssessment } from "../domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import type { ValidationIssue } from "../domain/validation-issue.js";

export interface FetchContext {
  source: SourceDefinition;
  retrievedAt: string;
  userAgent: string;
  previousEtag?: string;
  previousLastModified?: string;
}

export interface FetchResult {
  status: "changed" | "unchanged";
  sourceId: string;
  body: string;
  contentType: string | null;
  finalUrl: string;
  httpStatus: number;
  retrievedAt: string;
  checksum: string;
  etag: string | null;
  lastModified: string | null;
}

export interface ParseInput {
  source: SourceDefinition;
  body: string;
  retrievedAt: string;
}

export interface ParseOutput<TRecord> {
  records: TRecord[];
  warnings: ValidationIssue[];
  errors: ValidationIssue[];
}

export interface NormalizeInput<TRecord> {
  source: SourceDefinition;
  records: TRecord[];
  retrievedAt: string;
  /**
   * The records this source last published, when the caller has them. A
   * connector may compare against them, for example to refuse an older edition.
   */
  previous?: readonly NormalizedRegistryRecord[];
}

export interface NormalizeOutput {
  records: NormalizedRegistryRecord[];
  warnings: ValidationIssue[];
  errors: ValidationIssue[];
}

/** The composition root's port to the connector adapters. */
export type ConnectorFactory = (source: SourceDefinition) => RegistryConnector;

export interface RegistryConnector<TRecord = unknown> {
  readonly sourceId: string;
  fetch(context: FetchContext): Promise<FetchResult>;
  parse(input: ParseInput): Promise<ParseOutput<TRecord>>;
  normalize(input: NormalizeInput<TRecord>): Promise<NormalizeOutput>;
}

export interface DiscoveredResource {
  sourceId: string;
  url: string;
  kind: string;
  notes: string | null;
}

export interface DiscoveryContext {
  userAgent: string;
}

export interface SourceObservation {
  sourceRecordId: string | null;
  sourceValue: string;
  raw: unknown;
}

export interface ObservationParseOutput<TRecord> {
  records: TRecord[];
  warnings: ValidationIssue[];
  errors: ValidationIssue[];
}

export interface ObservationNormalizeOutput {
  observations: IdentifierObservation[];
  warnings: ValidationIssue[];
  errors: ValidationIssue[];
}

export interface ObservationSourceConnector<TRecord extends SourceObservation = SourceObservation> {
  readonly sourceId: string;
  discover?(context: DiscoveryContext): Promise<DiscoveredResource[]>;
  fetch(context: FetchContext): Promise<FetchResult[]>;
  parse(input: ParseInput): Promise<ObservationParseOutput<TRecord>>;
  normalize(input: NormalizeInput<TRecord>): Promise<ObservationNormalizeOutput>;
  assess(observations: IdentifierObservation[]): Promise<SourceAssessment>;
}

/** The observation connector of a source, or `undefined` when none exists. */
export type ObservationConnectorFactory = (
  source: SourceDefinition,
) => ObservationSourceConnector | undefined;

export class NotImplementedError extends Error {
  constructor(sourceId: string) {
    super(`Connector ${sourceId} is not implemented yet.`);
    this.name = "NotImplementedError";
  }
}
