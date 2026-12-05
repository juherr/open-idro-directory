import { describe, expect, it } from "vitest";
import { registryInvalidSchema, registrySchema } from "../../src/application/validate-registry.js";
import {
  issuingConfirmationSchema,
  observationKindSchema,
  sourceHealthStateSchema,
} from "../../src/domain/registry-record.js";

const OBSERVATION = {
  type: "object",
  required: ["kind", "observingJurisdiction"],
  properties: {
    kind: { enum: ["ASSIGNMENT", "CROSS_REGISTER_LISTING"] },
    observingJurisdiction: {
      anyOf: [{ type: "string", pattern: "^[A-Z]{2}$" }, { type: "null" }],
    },
    // Optional: only on a record whose status the status policy rewrote.
    status: { enum: ["ACTIVE", "INACTIVE", "RESERVED", "REVOKED", "UNKNOWN"] },
  },
};

describe("registry JSON schemas", () => {
  it("describes the optional observation block of a record's source", () => {
    const source = registrySchema.items.properties.source;

    expect(source.properties.observation).toEqual(OBSERVATION);
    // Records published before the block existed stay valid.
    expect(source).not.toHaveProperty("required");
  });

  it("lists exactly the observation kinds the domain accepts", () => {
    expect(
      registrySchema.items.properties.source.properties.observation.properties.kind.enum,
    ).toEqual(observationKindSchema.options);
  });

  it("describes the same block on the records excluded from the datasets", () => {
    const record = registryInvalidSchema.properties.records.items.properties.record;

    expect(record.properties.source.properties.observation).toEqual(OBSERVATION);
  });

  it("does not describe an issuing block on the records excluded from the datasets", () => {
    // Invalid records are never classified, so they never carry one.
    const record = registryInvalidSchema.properties.records.items.properties.record;

    expect(record.properties).not.toHaveProperty("issuing");
    expect(registrySchema.items.properties).toHaveProperty("issuing");
  });

  it("describes the optional issuing block of a record", () => {
    const record = registrySchema.items;

    expect(record.properties.issuing).toEqual({
      type: "object",
      required: ["country", "confirmation", "confirmedBy"],
      properties: {
        country: { type: "string", pattern: "^[A-Z]{2}$" },
        confirmation: {
          enum: [
            "CONFIRMED",
            "NOT_FOUND",
            "SOURCE_STALE",
            "SOURCE_UNAVAILABLE",
            "UNSUPPORTED_ROLE",
            "NO_ISSUING_SOURCE",
          ],
        },
        confirmedBy: { type: "array", items: { type: "string", minLength: 1 } },
        confirmedAt: { type: "string" },
        confirmingHealth: { enum: ["CURRENT", "STALE", "UNAVAILABLE"] },
      },
      dependentRequired: {
        confirmedAt: ["confirmingHealth"],
        confirmingHealth: ["confirmedAt"],
      },
      if: { properties: { confirmation: { const: "CONFIRMED" } } },
      else: { properties: { confirmedAt: false, confirmingHealth: false } },
    });
    // Records published before the block existed stay valid.
    expect(record.required).not.toContain("issuing");
  });

  it("accepts a confirmation with or without its date and health", () => {
    const issuing = registrySchema.items.properties.issuing;

    // Confirmations published before the two fields existed stay valid.
    expect(issuing.required).not.toContain("confirmedAt");
    expect(issuing.required).not.toContain("confirmingHealth");
    expect(issuing.properties).toHaveProperty("confirmedAt");
    expect(issuing.properties).toHaveProperty("confirmingHealth");
  });

  it("rejects a date or a health on a block that is not confirmed", () => {
    const issuing = registrySchema.items.properties.issuing;

    // {confirmation: "NOT_FOUND", confirmedBy: [], confirmedAt: "..."} fails
    // the else branch, a CONFIRMED block passes the if branch.
    expect(issuing.if).toEqual({ properties: { confirmation: { const: "CONFIRMED" } } });
    expect(issuing.else.properties).toEqual({ confirmedAt: false, confirmingHealth: false });
    expect(issuing).not.toHaveProperty("then");
  });

  it("rejects a confirmation carrying only one of its date and health", () => {
    const issuing = registrySchema.items.properties.issuing;

    expect(issuing.dependentRequired).toEqual({
      confirmedAt: ["confirmingHealth"],
      confirmingHealth: ["confirmedAt"],
    });
  });

  it("lists exactly the confirming health states the domain accepts", () => {
    const health = registrySchema.items.properties.issuing.properties.confirmingHealth.enum;

    expect(health).toEqual(sourceHealthStateSchema.options);
    expect(health).not.toContain("FRESH");
  });

  it("lists exactly the issuing confirmations the domain accepts", () => {
    expect(registrySchema.items.properties.issuing.properties.confirmation.enum).toEqual(
      issuingConfirmationSchema.options,
    );
  });
});
