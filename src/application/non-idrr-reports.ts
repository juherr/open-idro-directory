import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { IdentifierObservation, SourceAssessment } from "../domain/identifier-observation.js";
import type { NormalizedRegistryRecord } from "../domain/registry-record.js";
import { sourceJurisdictions, type SourceDefinition } from "../domain/source-definition.js";
import { fromRoot } from "../infrastructure/filesystem/paths.js";
import { validateObservations } from "../validation/observation-validator.js";
import {
  NON_IDRR_OBSERVATIONS_FILE,
  parseNonIdrrObservationSnapshot,
  type NonIdrrObservationSnapshot,
} from "./non-idrr-observation-snapshot.js";
import {
  emptyObservationCollection,
  type ObservationCollection,
} from "./observation-collection.js";

export type AdditionCategory =
  | "NEW_IDENTIFIER"
  | "NEW_SCHEME_FOR_KNOWN_PARTY"
  | "NEW_ALIAS"
  | "NEW_ROLE_OBSERVATION"
  | "NEW_NETWORK_MEMBERSHIP"
  | "HISTORICAL_ASSIGNMENT"
  | "INFRASTRUCTURE_USAGE";

export type ConflictCategory =
  | "IDENTIFIER_HOLDER_MISMATCH"
  | "ROLE_MISMATCH"
  | "STATUS_MISMATCH"
  | "SCHEME_AMBIGUITY"
  | "OFFICIAL_VS_SECONDARY_CONFLICT"
  | "OCPI_VS_EMI3_CONFUSION"
  | "STALE_SOURCE_CONFLICT";

export interface RejectedSource {
  sourceId: string;
  category: string;
  url: string;
  recommendation: "reject" | "defer" | "spike";
  reason: string;
  nextStep: string | null;
}

export interface SourceHealth {
  sourceId: string;
  enabled: boolean;
  authorityLevel: string | null;
  observationType: string | null;
  assessment: SourceAssessment | null;
  observationCount: number;
  /** `stale`: the source could not be read this run, see `latestError`. */
  status: "current" | "stale" | "disabled" | "rejected" | "not-implemented";
  latestError: string | null;
  /**
   * The rows the source rejected this run without failing, and its parse
   * warnings: a CPO missing from its observations may be explained here.
   */
  rowIssues: string[];
}

export async function buildNonIdrrReports(
  sources: SourceDefinition[],
  collection: ObservationCollection = emptyObservationCollection,
  generatedAt = new Date().toISOString(),
  options: {
    dataDir?: string;
    officialRecords?: NormalizedRegistryRecord[];
    snapshot?: NonIdrrObservationSnapshot;
  } = {},
) {
  const dataDir = options.dataDir ?? fromRoot("data");
  const payloads = await createNonIdrrReportPayloads(
    sources,
    collection,
    generatedAt,
    options.officialRecords ?? (await readOfficialRegistry(dataDir)),
    options.snapshot,
  );
  await writeReport(dataDir, "non-idrr-additions.json", payloads.additionsReport);
  await writeReport(dataDir, "non-idrr-conflicts.json", payloads.conflictsReport);
  await writeReport(dataDir, "non-idrr-overlap.json", payloads.overlapReport);
  await writeReport(dataDir, "source-health.json", payloads.sourceHealthReport);
  await writeReport(dataDir, "rejected-sources.json", payloads.rejectedSourcesReport);

  return {
    additions: payloads.additionsReport.additions,
    conflicts: payloads.conflictsReport.conflicts,
    overlap: payloads.overlapReport.overlap,
    sourceHealth: payloads.sourceHealthReport.sources,
    rejectedSources: payloads.rejectedSourcesReport.sources,
  };
}

/**
 * Builds the reports from the observations read this run and, given this
 * run's `snapshot`, those it carried over from the previous snapshot for the
 * sources that failed. Each entry says whether its observation was carried
 * over and when it was last retrieved; each report lists the stale sources,
 * with the last retrieval the snapshot holds for them, so an entry missing
 * under one of them is not a resolution. Carried observations are compared
 * with the current register like fresh ones. source-health.json counts the
 * fresh observations only.
 */
export async function createNonIdrrReportPayloads(
  sources: SourceDefinition[],
  collection: ObservationCollection = emptyObservationCollection,
  generatedAt = new Date().toISOString(),
  officialRecords?: NormalizedRegistryRecord[],
  snapshot?: NonIdrrObservationSnapshot,
) {
  const observations = [
    ...collection.observations.map((observation) => ({ ...observation, carriedOver: false })),
    ...(snapshot?.observations.filter((observation) => observation.carriedOver) ?? []),
  ];
  const freshness = (observation: (typeof observations)[number]) => ({
    carriedOver: observation.carriedOver,
    lastObservedAt: observation.source.retrievedAt,
  });
  const issues = validateObservations(observations);
  const errors = issues.filter((issue) => issue.severity === "error");
  if (errors.length > 0) throw new Error(errors.map((issue) => issue.message).join("; "));

  const records = officialRecords ?? (await readOfficialRegistry());
  const officialFor = officialIndexes(sources, records);

  const additions = observations
    .filter((observation) => !isOfficialOverlap(observation, officialFor(observation).byIdentifier))
    .map((observation) => ({
      category: categorizeAddition(observation, officialFor(observation).byParty),
      observationKey: observation.key,
      sourceId: observation.source.sourceId,
      scheme: observation.scheme,
      countryCode: observation.countryCode,
      partyId: observation.partyId,
      role: observation.role,
      confidence: observation.confidence.score,
      ...freshness(observation),
    }));

  const overlap = observations
    .filter((observation) => isOfficialOverlap(observation, officialFor(observation).byIdentifier))
    .map((observation) => ({
      observationKey: observation.key,
      officialKey:
        officialFor(observation).byIdentifier.get(observationIdentity(observation))?.key ?? null,
      sourceId: observation.source.sourceId,
      scheme: observation.scheme,
      countryCode: observation.countryCode,
      partyId: observation.partyId,
      role: observation.role,
      ...freshness(observation),
    }));

  const conflicts = observations
    .flatMap((observation) =>
      detectConflicts(observation, officialFor(observation).byIdentifier).map((conflict) => ({
        ...conflict,
        ...freshness(observation),
      })),
    )
    .sort((a, b) => a.observationKey.localeCompare(b.observationKey));

  const sourceHealth = buildSourceHealth(sources, collection.observations, collection);
  const attributions = sourceAttributions(sources, observations, snapshot);
  const staleSources = (
    snapshot
      ? snapshot.sources
          .filter((source) => source.status === "stale")
          .map(({ sourceId, lastObservedAt }) => ({
            sourceId,
            error: collection.failures[sourceId] ?? "",
            lastObservedAt,
          }))
      : Object.entries(collection.failures).map(([sourceId, error]) => ({
          sourceId,
          error,
          lastObservedAt: null,
        }))
  ).sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  return {
    additionsReport: { generatedAt, attributions, staleSources, additions },
    conflictsReport: { generatedAt, attributions, staleSources, conflicts },
    overlapReport: { generatedAt, attributions, staleSources, overlap },
    sourceHealthReport: { generatedAt, sources: sourceHealth },
    rejectedSourcesReport: { generatedAt, sources: defaultRejectedSources },
  };
}

interface OfficialIndex {
  byIdentifier: Map<string, NormalizedRegistryRecord>;
  byParty: Set<string>;
}

/**
 * The official records an observation is compared with: those whose register
 * shares a jurisdiction with the observing source. A register's records
 * outside its own jurisdiction, and other jurisdictions' registers, are
 * other holders' (gb-evroam:GB:WNI is not the Weev the TII DXP shows under
 * GB-WNI). An observation from a source not in `sources` falls back to the
 * unscoped comparison. A record whose register is not in `sources` is kept
 * only when its country is in the observing source's jurisdiction, so a
 * missing register descriptor cannot let another jurisdiction's holder in.
 */
function officialIndexes(
  sources: readonly SourceDefinition[],
  records: readonly NormalizedRegistryRecord[],
): (observation: IdentifierObservation) => OfficialIndex {
  const jurisdictionsOf = new Map(
    sources.map((source) => [source.id, sourceJurisdictions(source)]),
  );
  const cache = new Map<string, OfficialIndex>();
  return (observation) => {
    const scope = jurisdictionsOf.get(observation.source.sourceId);
    const cacheKey = scope ? observation.source.sourceId : "";
    let index = cache.get(cacheKey);
    if (!index) {
      const scoped = records.filter((record) => {
        if (!scope) return true;
        const registerScope = jurisdictionsOf.get(record.source.registryId);
        return registerScope
          ? registerScope.some((jurisdiction) => scope.includes(jurisdiction)) &&
              scope.includes(record.countryCode)
          : scope.includes(record.countryCode);
      });
      index = {
        byIdentifier: new Map(
          scoped.map((record) => [
            `${record.countryCode}:${record.partyId}:${record.role}`,
            record,
          ]),
        ),
        byParty: new Set(scoped.map((record) => `${record.countryCode}:${record.partyId}`)),
      };
      cache.set(cacheKey, index);
    }
    return index;
  };
}

function observationIdentity(observation: IdentifierObservation) {
  return `${observation.countryCode ?? ""}:${observation.partyId}:${observation.role}`;
}

function isOfficialOverlap(
  observation: IdentifierObservation,
  officialByIdentifier: Map<string, NormalizedRegistryRecord>,
) {
  return isEmi3Scheme(observation) && officialByIdentifier.has(observationIdentity(observation));
}

function isEmi3Scheme(observation: IdentifierObservation) {
  return observation.scheme === "EMI3_OPERATOR_ID" || observation.scheme === "EMI3_PROVIDER_ID";
}

function categorizeAddition(
  observation: IdentifierObservation,
  officialByParty: Set<string>,
): AdditionCategory {
  if (
    observation.countryCode &&
    officialByParty.has(`${observation.countryCode}:${observation.partyId}`) &&
    !isEmi3Scheme(observation)
  ) {
    return "NEW_SCHEME_FOR_KNOWN_PARTY";
  }
  if (observation.source.observationType === "LEGACY_ASSIGNMENT") return "HISTORICAL_ASSIGNMENT";
  if (observation.source.observationType === "NETWORK_REGISTRATION")
    return "NEW_NETWORK_MEMBERSHIP";
  if (observation.source.observationType === "INFRASTRUCTURE_OBSERVATION") {
    return "INFRASTRUCTURE_USAGE";
  }
  if (
    observation.countryCode &&
    officialByParty.has(`${observation.countryCode}:${observation.partyId}`)
  ) {
    return "NEW_ROLE_OBSERVATION";
  }
  return observation.scheme === "EMI3_OPERATOR_ID" || observation.scheme === "EMI3_PROVIDER_ID"
    ? "NEW_IDENTIFIER"
    : "NEW_SCHEME_FOR_KNOWN_PARTY";
}

function detectConflicts(
  observation: IdentifierObservation,
  officialByIdentifier: Map<string, NormalizedRegistryRecord>,
) {
  const official = officialByIdentifier.get(observationIdentity(observation));
  if (!official) return [];
  const conflicts: Array<{
    category: ConflictCategory;
    observationKey: string;
    officialKey: string;
    sourceId: string;
    message: string;
  }> = [];
  if (observation.scheme === "OCPI_PARTY_ID") {
    conflicts.push({
      category: "OCPI_VS_EMI3_CONFUSION",
      observationKey: observation.key,
      officialKey: official.key,
      sourceId: observation.source.sourceId,
      message:
        "OCPI party identifier matches an official eMI3 country/party/role tuple but must remain a separate scheme.",
    });
  } else if (!isEmi3Scheme(observation)) {
    conflicts.push({
      category: "SCHEME_AMBIGUITY",
      observationKey: observation.key,
      officialKey: official.key,
      sourceId: observation.source.sourceId,
      message: `${observation.scheme} matches an official eMI3 country/party/role tuple but must remain a separate scheme.`,
    });
  }
  const observedName = observation.organization.name;
  if (observedName && observedName !== official.organization.name) {
    conflicts.push({
      category: "IDENTIFIER_HOLDER_MISMATCH",
      observationKey: observation.key,
      officialKey: official.key,
      sourceId: observation.source.sourceId,
      message: `Observed holder ${observedName} differs from official holder ${official.organization.name}.`,
    });
  }
  if (observation.status !== official.status && observation.status !== "UNKNOWN") {
    conflicts.push({
      category: "STATUS_MISMATCH",
      observationKey: observation.key,
      officialKey: official.key,
      sourceId: observation.source.sourceId,
      message: `Observed status ${observation.status} differs from official status ${official.status}.`,
    });
  }
  return conflicts;
}

function buildSourceHealth(
  sources: SourceDefinition[],
  observations: IdentifierObservation[],
  { failures, rowIssues }: Pick<ObservationCollection, "failures" | "rowIssues">,
): SourceHealth[] {
  const counts = new Map<string, number>();
  for (const observation of observations) {
    counts.set(observation.source.sourceId, (counts.get(observation.source.sourceId) ?? 0) + 1);
  }
  return sources
    .map((source): SourceHealth => {
      const failed = Object.hasOwn(failures, source.id);
      return {
        sourceId: source.id,
        enabled: source.publication.enabled,
        authorityLevel: source.authority.level,
        observationType: source.registry.observationType,
        assessment: null,
        observationCount: counts.get(source.id) ?? 0,
        status: !source.publication.enabled ? "disabled" : failed ? "stale" : "current",
        latestError: failed ? (failures[source.id] ?? null) : null,
        rowIssues: rowIssues[source.id] ?? [],
      };
    })
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
}

/**
 * The reuse terms of every source whose observations feed the reports, so a
 * report carrying CC BY data (the TII DXP) carries its attribution too. A
 * stale source's terms are those of its `snapshot` entry, under which its
 * carried observations were read; a fresh source's come from its descriptor.
 */
function sourceAttributions(
  sources: readonly SourceDefinition[],
  observations: readonly IdentifierObservation[],
  snapshot?: NonIdrrObservationSnapshot,
) {
  const observed = new Set(observations.map((observation) => observation.source.sourceId));
  const staleEntries = new Map(
    (snapshot?.sources ?? [])
      .filter((entry) => entry.status === "stale")
      .map((entry) => [entry.sourceId, entry]),
  );
  return sources
    .filter((source) => observed.has(source.id))
    .map((source) => {
      const stale = staleEntries.get(source.id);
      return stale
        ? {
            sourceId: source.id,
            notice: stale.attributionNotice,
            licence: stale.licence,
            licenceUrl: stale.licenceUrl,
          }
        : {
            sourceId: source.id,
            notice: source.reuse.attributionNotice,
            licence: source.reuse.licence?.name ?? null,
            licenceUrl: source.reuse.licence?.url ?? null,
          };
    })
    .filter((attribution) => attribution.notice)
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
}

/**
 * The snapshot the previous run wrote, or null when there is none. Throws
 * when the file exists but cannot be parsed or validated: it is written by
 * this pipeline, so a malformed one is a bug, not a missing snapshot.
 */
export async function readNonIdrrObservationSnapshot(
  dataDir = fromRoot("data"),
): Promise<NonIdrrObservationSnapshot | null> {
  const file = path.join(dataDir, "reports", NON_IDRR_OBSERVATIONS_FILE);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Malformed non-IDRR observation snapshot ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseNonIdrrObservationSnapshot(json);
}

/** Writes the snapshot to `<dataDir>/reports/non-idrr-observations.json`. */
export async function writeNonIdrrObservationSnapshot(
  dataDir: string,
  snapshot: NonIdrrObservationSnapshot,
) {
  await writeReport(dataDir, NON_IDRR_OBSERVATIONS_FILE, snapshot);
}

export async function readOfficialRegistry(
  dataDir = fromRoot("data"),
): Promise<NormalizedRegistryRecord[]> {
  try {
    return JSON.parse(
      await readFile(path.join(dataDir, "registry.json"), "utf8"),
    ) as NormalizedRegistryRecord[];
  } catch {
    return [];
  }
}

/** Writes `<dataDir>/reports/<fileName>`, creating the directory if needed. */
export async function writeReport(dataDir: string, fileName: string, body: unknown) {
  const reportsDir = path.join(dataDir, "reports");
  await mkdir(reportsDir, { recursive: true });
  await writeFile(path.join(reportsDir, fileName), `${JSON.stringify(body, null, 2)}\n`);
}

const defaultRejectedSources: RejectedSource[] = [
  {
    sourceId: "ocn-registry",
    category: "ocn",
    url: "https://github.com/energywebfoundation/ocn-registry",
    recommendation: "spike",
    reason: "No current public production registry has been verified in this repository yet.",
    nextStep: "Complete docs/spikes/ocn-registry-assessment.md before enabling any connector.",
  },
  {
    sourceId: "authenticated-roaming-hubs",
    category: "roaming-network",
    url: "https://www.hubject.com/",
    recommendation: "defer",
    reason:
      "Partner portals and authenticated directories are out of scope without explicit access and redistribution rights.",
    nextStep: "Use docs/partnership-source-opportunities.md to request an explicit export.",
  },
];
