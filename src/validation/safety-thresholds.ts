import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import type { SourceDefinition } from "../domain/source-definition.js";
import type { ValidationIssue } from "../domain/validation-issue.js";
import { withInferredUpstreamStatus } from "../domain/upstream-status.js";

/**
 * Whether the rows a source rejected exceed its `maxParseErrorRatio`: parse
 * errors over all rows read (accepted plus rejected), strictly above the
 * limit. No row read is no ratio.
 */
export function exceedsParseErrorRatio(
  source: SourceDefinition,
  acceptedRows: number,
  parseErrors: number,
): boolean {
  const totalRows = acceptedRows + parseErrors;
  return totalRows > 0 && parseErrors / totalRows > source.publication.safety.maxParseErrorRatio;
}

export function checkSafetyThresholds(
  source: SourceDefinition,
  previous: NormalizedRegistryRecord[],
  current: NormalizedRegistryRecord[],
  parseErrors: number,
  rawBody: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (previous.length > 0 && current.length === 0) {
    issues.push(error("SOURCE_BECAME_EMPTY", `${source.id} became empty.`));
  }
  const acceptedDeletionKeys = new Set(source.publication.safety.acceptedDeletionKeys);
  const removed = previous.filter(
    (record) => !current.some((candidate) => candidate.key === record.key),
  );
  const unacceptedRemoved = removed.filter((record) => !acceptedDeletionKeys.has(record.key));
  const changed = current.filter((record) => {
    const old = previous.find((candidate) => candidate.key === record.key);
    return old && JSON.stringify(stableRecord(old)) !== JSON.stringify(stableRecord(record));
  });
  const deletionRatio = previous.length > 0 ? unacceptedRemoved.length / previous.length : 0;
  if (
    previous.length > 0 &&
    deletionRatio > source.publication.safety.maxDeletionRatio &&
    unacceptedRemoved.length > source.publication.safety.maxDeletionCount
  ) {
    issues.push(
      error(
        "MASS_DELETION",
        `${source.id} deletion safety threshold exceeded: ${unacceptedRemoved.length} of ${previous.length} active records disappeared (${formatPercent(deletionRatio)}). Allowed up to ${formatPercent(source.publication.safety.maxDeletionRatio)} or ${source.publication.safety.maxDeletionCount} records. If the removals are verified upstream changes, add the vanished keys to publication.safety.acceptedDeletionKeys; otherwise inspect the source response and parser.`,
      ),
    );
  }
  if (
    previous.length > 0 &&
    changed.length / previous.length > source.publication.safety.maxChangeRatio
  ) {
    issues.push(error("MASS_CHANGE", `${changed.length} of ${previous.length} records changed.`));
  }
  if (exceedsParseErrorRatio(source, current.length, parseErrors)) {
    issues.push(error("PARSE_ERROR_THRESHOLD", `${parseErrors} parse errors exceeded threshold.`));
  }
  if (looksLikeFallback(rawBody)) {
    issues.push(
      error(
        "SOURCE_FALLBACK_PAGE",
        `${source.id} response looks like a fallback or access-control page.`,
      ),
    );
  }
  return issues;
}

// Timestamps move on every run, and `sourceUrl` is copied from our own source
// descriptor: relocating a registry would otherwise rewrite every record at
// once and be reported as upstream mass change. The `issuing` block is derived
// from every source on every build, so it says nothing about this one. A
// record the status policy rewrote is compared as its register published it,
// as the connector writes it: the rewrite is not an upstream change.
function stableRecord(published: NormalizedRegistryRecord) {
  const record = withInferredUpstreamStatus(published);
  return {
    ...record,
    issuing: undefined,
    source: {
      ...record.source,
      sourceUrl: "",
      firstSeenAt: "",
      lastSeenAt: "",
      retrievedAt: "",
    },
  };
}

function looksLikeFallback(body: string) {
  const sample = body.slice(0, 5000).toLowerCase();
  return (
    sample.includes("captcha") ||
    sample.includes("cloudflare") ||
    sample.includes("please log in") ||
    sample.includes("please sign in") ||
    sample.includes("authentication required") ||
    sample.includes("access denied") ||
    sample.includes("forbidden") ||
    sample.includes("se connecter")
  );
}

function formatPercent(value: number) {
  return `${Math.round(value * 1000) / 10}%`;
}

function error(code: string, message: string): ValidationIssue {
  return { severity: "error", code, message };
}
