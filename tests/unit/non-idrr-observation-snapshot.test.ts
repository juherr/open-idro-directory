import { nonIdrrObservationImportSnapshotSchema } from "../../packages/registry-model/src/index.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildNonIdrrObservationSnapshot,
  MAX_CARRY_OVER_DAYS,
  parseNonIdrrObservationSnapshot,
  type NonIdrrObservationSnapshot,
} from "../../src/application/non-idrr-observation-snapshot.js";
import type { ObservationCollection } from "../../src/application/observation-collection.js";
import type { IdentifierObservation } from "../../src/domain/identifier-observation.js";
import type { SourceDefinition } from "../../src/domain/source-definition.js";
import { DXP_RETRIEVED_AT, loadDxpFixture } from "./support/ie-tii-dxp.js";

const PREVIOUS_RUN_AT = "2026-11-27T10:00:00.000Z";
const OLDER_RUN_AT = "2026-11-20T10:00:00.000Z";
const GENERATED_AT = "2026-12-04T11:00:00.000Z";
/** Exactly MAX_CARRY_OVER_DAYS before GENERATED_AT. */
const LIMIT_AT = "2026-11-04T11:00:00.000Z";
/** One millisecond older than LIMIT_AT. */
const EXPIRED_AT = "2026-11-04T10:59:59.999Z";

let dxp: SourceDefinition;
let other: SourceDefinition;
let dxpObservations: IdentifierObservation[];
let otherObservations: IdentifierObservation[];

beforeAll(async () => {
  ({ source: dxp, observations: dxpObservations } = await loadDxpFixture());
  other = {
    ...dxp,
    id: "other-observer",
    name: "Other observer",
    reuse: { ...dxp.reuse, licence: null, attributionNotice: null },
  };
  otherObservations = dxpObservations.map((observation) =>
    retarget(observation, other.id, DXP_RETRIEVED_AT),
  );
});

describe("non-IDRR observation snapshot", () => {
  it("marks fresh observations as not carried over and lists every source as current", () => {
    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp, other],
      collection: collected([...dxpObservations, ...otherObservations]),
      previous: null,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.generatedAt).toBe(GENERATED_AT);
    expect(snapshot.sources).toEqual([
      {
        sourceId: "ie-tii-dxp",
        name: dxp.name,
        authorityLevel: "SECONDARY",
        observationType: "INFRASTRUCTURE_OBSERVATION",
        licence: dxp.reuse.licence?.name,
        licenceUrl: dxp.reuse.licence?.url,
        attributionNotice: dxp.reuse.attributionNotice,
        status: "current",
        lastObservedAt: DXP_RETRIEVED_AT,
      },
      expect.objectContaining({
        sourceId: "other-observer",
        licence: null,
        licenceUrl: null,
        attributionNotice: null,
        status: "current",
      }),
    ]);
    expect(snapshot.observations).toHaveLength(dxpObservations.length * 2);
    expect(snapshot.observations.every((observation) => !observation.carriedOver)).toBe(true);
  });

  it("carries a stale source's previous observations over verbatim", () => {
    const previous = previousSnapshot(
      dxpObservations.map((observation) => retarget(observation, dxp.id, PREVIOUS_RUN_AT)),
    );

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp, other],
      collection: collected(otherObservations, { [dxp.id]: "HTTP 503" }),
      previous,
      generatedAt: GENERATED_AT,
    });

    const carried = snapshot.observations.filter((observation) => observation.carriedOver);
    expect(carried.map(({ carriedOver: _carried, ...observation }) => observation)).toEqual(
      previous.observations.map(({ carriedOver: _carried, ...observation }) => observation),
    );
    expect(
      snapshot.observations.filter((observation) => observation.source.sourceId === other.id),
    ).toEqual(otherObservations.map((observation) => ({ ...observation, carriedOver: false })));
    expect(snapshot.sources.find((source) => source.sourceId === dxp.id)).toMatchObject({
      status: "stale",
      lastObservedAt: PREVIOUS_RUN_AT,
    });
  });

  // Carried observations were published under the terms of the run that read
  // them, not under whatever the descriptor says today.
  it("keeps the previous name and reuse terms of a stale source", () => {
    const previous = {
      ...previousSnapshot(dxpObservations),
      sources: [
        {
          sourceId: dxp.id,
          name: "Previous DXP name",
          authorityLevel: "SECONDARY" as const,
          observationType: "INFRASTRUCTURE_OBSERVATION" as const,
          licence: "Previous licence",
          licenceUrl: "https://example.test/previous-licence",
          attributionNotice: "Previous notice",
          status: "current" as const,
          lastObservedAt: DXP_RETRIEVED_AT,
        },
      ],
    };

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.sources).toEqual([
      expect.objectContaining({
        sourceId: dxp.id,
        name: "Previous DXP name",
        licence: "Previous licence",
        licenceUrl: "https://example.test/previous-licence",
        attributionNotice: "Previous notice",
        status: "stale",
      }),
    ]);
  });

  it("takes a stale source's reuse terms from its descriptor when the previous snapshot lacks it", () => {
    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous: previousSnapshot(dxpObservations),
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.sources).toEqual([
      expect.objectContaining({
        sourceId: dxp.id,
        name: dxp.name,
        licence: dxp.reuse.licence?.name,
        licenceUrl: dxp.reuse.licence?.url,
        attributionNotice: dxp.reuse.attributionNotice,
        status: "stale",
      }),
    ]);
  });

  it("contributes nothing for a stale source when there is no previous snapshot", () => {
    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous: null,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.observations).toEqual([]);
    expect(snapshot.sources).toEqual([
      expect.objectContaining({ sourceId: dxp.id, status: "stale", lastObservedAt: null }),
    ]);
  });

  it("keeps the original retrievedAt when a source is carried over twice", () => {
    const first = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous: previousSnapshot(
        dxpObservations.map((observation) => retarget(observation, dxp.id, OLDER_RUN_AT)),
      ),
      generatedAt: PREVIOUS_RUN_AT,
    });

    const second = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "timeout" }),
      previous: parseNonIdrrObservationSnapshot(JSON.parse(JSON.stringify(first))),
      generatedAt: GENERATED_AT,
    });

    expect(second.observations).toHaveLength(dxpObservations.length);
    expect(
      second.observations.every(
        (observation) => observation.carriedOver && observation.source.retrievedAt === OLDER_RUN_AT,
      ),
    ).toBe(true);
    expect(second.sources[0]?.lastObservedAt).toBe(OLDER_RUN_AT);
  });

  it("expires carried observations after 30 days", () => {
    expect(MAX_CARRY_OVER_DAYS).toBe(30);
  });

  // The cut is inclusive: an observation exactly 30 days old is still carried.
  it("keeps a carried observation exactly 30 days old", () => {
    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous: previousSnapshot(
        dxpObservations.map((observation) => retarget(observation, dxp.id, LIMIT_AT)),
      ),
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.observations).toHaveLength(dxpObservations.length);
    expect(snapshot.sources[0]?.lastObservedAt).toBe(LIMIT_AT);
  });

  it("drops the carried observations older than 30 days and keeps the others", () => {
    const [expired, ...recent] = dxpObservations;
    const previous = previousSnapshot([
      retarget(expired!, dxp.id, EXPIRED_AT),
      ...recent.map((observation) => retarget(observation, dxp.id, PREVIOUS_RUN_AT)),
    ]);

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.observations.map((observation) => observation.key)).toEqual(
      recent.map((observation) => observation.key),
    );
    expect(snapshot.sources[0]).toMatchObject({ status: "stale", lastObservedAt: PREVIOUS_RUN_AT });
  });

  it("keeps a stale source listed with its previous lastObservedAt once every observation expired", () => {
    const previous = {
      ...previousSnapshot(
        dxpObservations.map((observation) => retarget(observation, dxp.id, EXPIRED_AT)),
      ),
      sources: [
        {
          sourceId: dxp.id,
          name: dxp.name,
          authorityLevel: "SECONDARY" as const,
          observationType: "INFRASTRUCTURE_OBSERVATION" as const,
          licence: null,
          licenceUrl: null,
          attributionNotice: null,
          status: "stale" as const,
          lastObservedAt: EXPIRED_AT,
        },
      ],
    };

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected([], { [dxp.id]: "HTTP 503" }),
      previous,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.observations).toEqual([]);
    expect(snapshot.sources).toEqual([
      expect.objectContaining({ sourceId: dxp.id, status: "stale", lastObservedAt: EXPIRED_AT }),
    ]);
  });

  it("never filters a fresh source's observations by age", () => {
    const old = dxpObservations.map((observation) => retarget(observation, dxp.id, EXPIRED_AT));

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected(old),
      previous: null,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.observations).toEqual(
      old.map((observation) => ({ ...observation, carriedOver: false })),
    );
    expect(snapshot.sources[0]).toMatchObject({ status: "current", lastObservedAt: EXPIRED_AT });
  });

  it("replaces a fresh source's previous observations", () => {
    const stale = retarget(dxpObservations[0]!, dxp.id, PREVIOUS_RUN_AT);
    const previous = previousSnapshot([{ ...stale, key: `${stale.key}:gone` }]);

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp],
      collection: collected(dxpObservations),
      previous,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.observations.map((observation) => observation.key)).toEqual(
      dxpObservations.map((observation) => observation.key),
    );
    expect(snapshot.observations.every((observation) => !observation.carriedOver)).toBe(true);
  });

  it("drops the previous observations of a source now disabled or removed", () => {
    const previous = previousSnapshot([
      ...dxpObservations.map((observation) => retarget(observation, dxp.id, PREVIOUS_RUN_AT)),
      ...otherObservations.map((observation) => retarget(observation, other.id, PREVIOUS_RUN_AT)),
    ]);
    const disabledOther = { ...other, publication: { ...other.publication, enabled: false } };

    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [disabledOther],
      collection: collected([], { [dxp.id]: "HTTP 503", [other.id]: "HTTP 503" }),
      previous,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.sources).toEqual([]);
    expect(snapshot.observations).toEqual([]);
  });

  it("rejects a malformed snapshot with a clear error", () => {
    expect(() => parseNonIdrrObservationSnapshot({ generatedAt: GENERATED_AT })).toThrow(
      /non-IDRR observation snapshot/,
    );
    expect(() =>
      parseNonIdrrObservationSnapshot({
        generatedAt: GENERATED_AT,
        sources: [],
        observations: [{ ...dxpObservations[0], carriedOver: "yes" }],
      }),
    ).toThrow(/observations\.0\.carriedOver/);
  });

  it("writes snapshots the D1 import's contract accepts", () => {
    const snapshot = buildNonIdrrObservationSnapshot({
      observationSources: [dxp, other],
      collection: collected(otherObservations, { [dxp.id]: "HTTP 503" }),
      previous: previousSnapshot(
        dxpObservations.map((observation) => retarget(observation, dxp.id, PREVIOUS_RUN_AT)),
      ),
      generatedAt: GENERATED_AT,
    });
    // Round-trip through JSON: the import reads the file, not the object.
    const parsed = nonIdrrObservationImportSnapshotSchema.safeParse(
      JSON.parse(JSON.stringify(snapshot)),
    );

    expect(parsed.error?.issues).toBeUndefined();
    expect(
      new Set(parsed.data?.observations.map((observation) => observation.carriedOver)),
    ).toEqual(new Set([true, false]));
  });
});

function collected(
  observations: IdentifierObservation[],
  failures: Record<string, string> = {},
): ObservationCollection {
  const succeededSourceIds = [
    ...new Set(observations.map((observation) => observation.source.sourceId)),
  ];
  return { observations, succeededSourceIds, failures, rowIssues: {} };
}

function retarget(
  observation: IdentifierObservation,
  sourceId: string,
  retrievedAt: string,
): IdentifierObservation {
  return {
    ...observation,
    key: observation.key.replace(/^[^:]+/, sourceId),
    source: { ...observation.source, sourceId, retrievedAt },
  };
}

function previousSnapshot(observations: IdentifierObservation[]): NonIdrrObservationSnapshot {
  return {
    generatedAt: PREVIOUS_RUN_AT,
    sources: [],
    observations: observations.map((observation) => ({ ...observation, carriedOver: false })),
  };
}
