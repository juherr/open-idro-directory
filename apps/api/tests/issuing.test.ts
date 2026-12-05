import {
  authorityLevelSchema,
  issuingConfirmationSchema,
  observationKindSchema,
  observationTypeSchema,
  registryRoleSchema,
  registryStatusSchema,
} from "@open-idro-directory/registry-model";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { observationPayload, partyPayload } from "../src/application/mappers.js";
import { SCHEMA_VERSION } from "../src/domain/constants.js";
import { createApp, type Env } from "../src/http/app.js";
import { openApiDocument } from "../src/openapi/document.js";
import { release } from "./support/country-fixtures.js";
import {
  dkMon,
  frOld,
  issuingD1,
  type IssuingScenario,
  nlTnm,
  noXyz,
} from "./support/issuing-fixtures.js";
import { migratedDatabase, recordingD1 } from "./support/sqlite-d1.js";

type Party = {
  issuingCountry: string;
  preferredName: string;
  highestAuthorityLevel: string;
  roles: Array<{
    role: string;
    issuing: {
      confirmation: string | null;
      confirmedBy: unknown;
      confirmedAt: string | null;
      confirmingHealth: string | null;
    };
  }>;
};
type Observation = {
  sourceId: string;
  observationKind: string | null;
  observingJurisdiction: string | null;
  authorityLevel: string;
  status: string;
  upstreamStatus: string | null;
};

async function get<T>(path: string) {
  const response = await createApp().request(path, undefined, {
    REGISTRY_DB: issuingD1(),
  } satisfies Env);
  expect(response.status, path).toBe(200);
  return ((await response.json()) as { data: T }).data;
}

describe("issuing confirmation in party responses", () => {
  it("keeps DK*MON issued in Denmark although Sweden lists it", async () => {
    const party = await get<Party>("/api/v1/parties/DK/MON");

    expect(party).toMatchObject({
      issuingCountry: "DK",
      preferredName: "Monta ApS",
      highestAuthorityLevel: "AUTHORITATIVE",
    });
    expect(party.roles).toEqual([
      expect.objectContaining({
        role: "CPO",
        issuing: {
          confirmation: "CONFIRMED",
          confirmedBy: ["dk-fstyr"],
          confirmedAt: "2026-11-16T05:00:00.000Z",
          confirmingHealth: "CURRENT",
        },
      }),
    ]);

    const observations = await get<{ items: Observation[] }>("/api/v1/parties/DK/MON/observations");
    expect(observations.items).toEqual([
      expect.objectContaining({
        sourceId: "dk-fstyr",
        observationKind: "ASSIGNMENT",
        observingJurisdiction: "DK",
        status: "ACTIVE",
        upstreamStatus: null,
      }),
      // The status policy published the Swedish listing UNKNOWN: Sweden
      // cannot speak for the Danish issuer. Its register said ACTIVE.
      expect.objectContaining({
        sourceId: "se-energimyndigheten",
        observationKind: "CROSS_REGISTER_LISTING",
        observingJurisdiction: "SE",
        authorityLevel: "SECONDARY",
        status: "UNKNOWN",
        upstreamStatus: "ACTIVE",
      }),
    ]);
  });

  it("keeps NL*TNM issued in the Netherlands although Poland lists it", async () => {
    const party = await get<Party>("/api/v1/parties/NL/TNM");
    expect(party.issuingCountry).toBe("NL");
    expect(party.roles[0]?.issuing).toEqual({
      confirmation: "CONFIRMED",
      confirmedBy: ["benelux-idro"],
      confirmedAt: "2026-10-01T05:00:00.000Z",
      confirmingHealth: "STALE",
    });

    const observations = await get<{ items: Observation[] }>("/api/v1/parties/NL/TNM/observations");
    expect(observations.items.map((item) => [item.sourceId, item.observingJurisdiction])).toEqual([
      ["benelux-idro", "NL"],
      ["pl-eipa", "PL"],
    ]);
  });

  it("reports a party whose country has no issuing register", async () => {
    const party = await get<Party>("/api/v1/parties/NO/XYZ");
    expect(party).toMatchObject({ issuingCountry: "NO", highestAuthorityLevel: "SECONDARY" });
    expect(party.roles[0]?.issuing).toEqual({
      confirmation: "NO_ISSUING_SOURCE",
      confirmedBy: [],
      confirmedAt: null,
      confirmingHealth: null,
    });
  });

  it("answers null for the fields a row imported before migration 0006 lacks", async () => {
    const party = await get<Party>("/api/v1/parties/FR/OLD");
    expect(party.issuingCountry).toBe("FR");
    expect(party.roles[0]?.issuing).toEqual({
      confirmation: null,
      confirmedBy: null,
      confirmedAt: null,
      confirmingHealth: null,
    });

    const observations = await get<{ items: Observation[] }>("/api/v1/parties/FR/OLD/observations");
    expect(observations.items[0]).toMatchObject({
      observationKind: null,
      observingJurisdiction: null,
      upstreamStatus: null,
    });
  });
});

describe("issuing confirmation date and health read from the migrated schema", () => {
  // A role whose confirmation is not CONFIRMED but whose D1 columns are set:
  // the API must not let a date or a health describe a missing confirmation.
  const inconsistent: IssuingScenario = {
    ...noXyz,
    roles: noXyz.roles.map((role) => ({
      ...role,
      issuing_confirmation: "SOURCE_STALE",
      issuing_confirmed_at: "2026-10-01T05:00:00.000Z",
      issuing_confirming_health: "STALE",
    })),
  };

  function seed(db: DatabaseSync, scenarios: IssuingScenario[]) {
    db.exec("PRAGMA foreign_keys = OFF");
    insert(db, "dataset_releases", [release]);
    db.prepare("INSERT INTO active_dataset (singleton, dataset_release_id) VALUES (1, ?)").run(
      release.id,
    );
    for (const scenario of scenarios) {
      insert(db, "parties", [scenario.party]);
      insert(db, "party_roles", scenario.roles);
      insert(db, "observations", scenario.observations);
    }
  }

  function insert(db: DatabaseSync, table: string, rows: object[]) {
    for (const row of rows) {
      const columns = Object.keys(row);
      db.prepare(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ).run(...(Object.values(row) as SQLInputValue[]));
    }
  }

  async function issuingOf(path: string, scenarios: IssuingScenario[]) {
    const db = migratedDatabase();
    seed(db, scenarios);
    const response = await createApp().request(path, undefined, {
      REGISTRY_DB: recordingD1(db, []),
    } satisfies Env);
    expect(response.status, path).toBe(200);
    return ((await response.json()) as { data: Party }).data.roles[0]?.issuing;
  }

  it("answers a confirmation by a current register with its date", async () => {
    expect(await issuingOf("/api/v1/parties/DK/MON", [dkMon])).toEqual({
      confirmation: "CONFIRMED",
      confirmedBy: ["dk-fstyr"],
      confirmedAt: "2026-11-16T05:00:00.000Z",
      confirmingHealth: "CURRENT",
    });
  });

  it("answers a confirmation by a stale register as stale", async () => {
    expect(await issuingOf("/api/v1/parties/NL/TNM", [nlTnm])).toMatchObject({
      confirmation: "CONFIRMED",
      confirmedAt: "2026-10-01T05:00:00.000Z",
      confirmingHealth: "STALE",
    });
  });

  it("answers null for both when the role is not confirmed", async () => {
    expect(await issuingOf("/api/v1/parties/NO/XYZ", [noXyz])).toMatchObject({
      confirmation: "NO_ISSUING_SOURCE",
      confirmedAt: null,
      confirmingHealth: null,
    });
    expect(await issuingOf("/api/v1/parties/NO/XYZ", [inconsistent])).toMatchObject({
      confirmation: "SOURCE_STALE",
      confirmedAt: null,
      confirmingHealth: null,
    });
  });

  it("answers null for a confirmation imported before the columns were filled", async () => {
    const legacy: IssuingScenario = {
      ...dkMon,
      roles: dkMon.roles.map((role) => ({
        ...role,
        issuing_confirmed_at: null,
        issuing_confirming_health: null,
      })),
    };
    expect(await issuingOf("/api/v1/parties/DK/MON", [legacy])).toEqual({
      confirmation: "CONFIRMED",
      confirmedBy: ["dk-fstyr"],
      confirmedAt: null,
      confirmingHealth: null,
    });
  });
});

type Schema = {
  type?: unknown;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  description?: string;
};

describe("OpenAPI party and observation components", () => {
  const document = openApiDocument();
  const schemas = document.components.schemas as Record<string, Schema>;
  const party = schemas.Party as Schema;
  const role = schemas.PartyRole as Schema;
  const observation = schemas.Observation as Schema;

  it("is version 1.8.0", () => {
    expect(SCHEMA_VERSION).toBe("1.8.0");
    expect(document.info.version).toBe("1.8.0");
  });

  it("references the components from the party and observation responses", () => {
    const response = (path: string) => JSON.stringify(document.paths[path]?.get.responses["200"]);
    expect(response("/api/v1/parties/{countryCode}/{partyId}")).toContain(
      "#/components/schemas/Party",
    );
    expect(response("/api/v1/parties")).toContain("#/components/schemas/Party");
    expect(response("/api/v1/parties/{countryCode}/{partyId}/observations")).toContain(
      "#/components/schemas/Observation",
    );
  });

  it("enumerates the domain confirmation states and observation kinds", () => {
    expect(JSON.stringify(role.properties?.issuing)).toContain(
      "#/components/schemas/IssuingConfirmation",
    );
    const issuing = schemas.IssuingConfirmation as Schema;
    expect(issuing.required).toEqual([
      "confirmation",
      "confirmedBy",
      "confirmedAt",
      "confirmingHealth",
    ]);
    expect(issuing.properties?.confirmation?.enum).toEqual([
      ...issuingConfirmationSchema.options,
      null,
    ]);
    expect(issuing.properties?.confirmedAt?.type).toEqual(["string", "null"]);
    expect(issuing.properties?.confirmingHealth?.enum).toEqual([
      "CURRENT",
      "STALE",
      "UNAVAILABLE",
      null,
    ]);
    expect(issuing.properties?.confirmingHealth?.description).toMatch(/not current/);
    expect(observation.properties?.observationKind?.enum).toEqual([
      ...observationKindSchema.options,
      null,
    ]);
    expect(observation.properties?.upstreamStatus?.enum).toEqual([
      ...registryStatusSchema.options,
      null,
    ]);
  });

  it("enumerates the domain authority levels and observation types", () => {
    const levels = [...authorityLevelSchema.options];
    expect(party.properties?.highestAuthorityLevel?.enum).toEqual(levels);
    expect(role.properties?.highestAuthorityLevel?.enum).toEqual(levels);
    expect(observation.properties?.authorityLevel?.enum).toEqual(levels);
    expect(observation.properties?.observationType?.enum).toEqual([
      ...observationTypeSchema.options,
    ]);
  });

  it("documents only roles the domain knows", () => {
    // The API publishes CPO and EMSP only, a subset of the domain roles.
    const roles: readonly string[] = registryRoleSchema.options;
    for (const schema of [role, observation]) {
      const documented = schema.properties?.role?.enum ?? [];
      expect(documented.length).toBeGreaterThan(0);
      expect(documented.filter((value) => !roles.includes(value as string))).toEqual([]);
    }
  });

  it("declares every property of the fixture payloads", () => {
    for (const scenario of [dkMon, nlTnm, noXyz, frOld]) {
      const payload = partyPayload(scenario.party, scenario.roles);
      expect(party.required?.slice().sort()).toEqual(Object.keys(payload).sort());
      expect(role.required?.slice().sort()).toEqual(Object.keys(payload.roles[0] ?? {}).sort());
      for (const row of scenario.observations) {
        expect(observation.required?.slice().sort()).toEqual(
          Object.keys(observationPayload(row)).sort(),
        );
      }
    }
    expect(Object.keys(party.properties ?? {}).sort()).toEqual(party.required?.slice().sort());
    expect(Object.keys(observation.properties ?? {}).sort()).toEqual(
      observation.required?.slice().sort(),
    );
  });

  it("documents the derived fields as derived", () => {
    for (const field of ["status", "highestAuthorityLevel", "hasConflict"]) {
      expect(party.properties?.[field]?.description, field).toMatch(/derived/i);
    }
    expect(JSON.stringify(schemas)).not.toMatch(/\binvalid\b/i);
  });
});
