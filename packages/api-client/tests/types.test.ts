import { describe, expectTypeOf, it } from "vitest";

// Types only: the client never imports the API at runtime.
import type {
  CountrySummary as ApiCountrySummary,
  datasetPayload,
  discrepancyPayload,
  listPayload,
  observationPayload,
  partyPayload,
  sourcePayload,
} from "../../../apps/api/src/application/mappers.js";
import type {
  DISCREPANCY_CATEGORIES,
  DISCREPANCY_SEVERITIES,
} from "../../../apps/api/src/domain/constants.js";
import type {
  DiscrepancyRow,
  ObservationRow,
  PartyRow,
} from "../../../apps/api/src/infrastructure/d1/types.js";
import type { RegistryRole, RegistryStatus } from "../../registry-model/src/index.js";
import type {
  CountrySummary,
  Dataset,
  Discrepancy,
  DiscrepancyCategoryFilter,
  DiscrepancyIdentifier,
  DiscrepancySeverityFilter,
  Observation,
  Page,
  Party,
  PartyRoleFilter,
  PartyStatusFilter,
  Source,
} from "../src/index.js";

type PartyPayload = ReturnType<typeof partyPayload>;
type DiscrepancyPayload = ReturnType<typeof discrepancyPayload>;
type ObservationPayload = ReturnType<typeof observationPayload>;

// Checked by `api-client:typecheck`; Vitest itself does not type-check. Each mapper's return
// type must be assignable to the client DTO: a field the DTO declares and the mapper no longer
// produces, or produces with another type, fails the type check.
describe("client DTOs against the API mappers", () => {
  it("matches datasetPayload", () => {
    expectTypeOf<ReturnType<typeof datasetPayload>>().toExtend<Dataset>();
  });

  it("matches partyPayload, issuing confirmation included", () => {
    expectTypeOf<PartyPayload>().toExtend<Party>();
  });

  it("matches sourcePayload", () => {
    expectTypeOf<ReturnType<typeof sourcePayload>>().toExtend<Source>();
  });

  it("matches countrySummaryPayload", () => {
    expectTypeOf<ApiCountrySummary>().toExtend<CountrySummary>();
  });

  it("matches observationPayload", () => {
    expectTypeOf<ObservationPayload>().toExtend<Observation>();
  });

  it("matches discrepancyPayload", () => {
    expectTypeOf<DiscrepancyPayload>().toExtend<Discrepancy>();
    // OpenAPI's DiscrepancyIdentifier: every field is a string, never null.
    expectTypeOf<NonNullable<DiscrepancyPayload["identifier"]>>().toEqualTypeOf<{
      countryCode: string;
      partyId: string;
      role: string;
      eMobilityId: string;
    }>();
    expectTypeOf<DiscrepancyIdentifier>().toEqualTypeOf<
      NonNullable<DiscrepancyPayload["identifier"]>
    >();
    expectTypeOf<ReturnType<typeof listPayload<DiscrepancyRow, DiscrepancyPayload>>>().toExtend<
      Page<Discrepancy>
    >();
  });

  it("filters discrepancies by the API's categories and severities", () => {
    expectTypeOf<DiscrepancyCategoryFilter>().toEqualTypeOf<
      (typeof DISCREPANCY_CATEGORIES)[number]
    >();
    expectTypeOf<DiscrepancySeverityFilter>().toEqualTypeOf<
      (typeof DISCREPANCY_SEVERITIES)[number]
    >();
  });

  it("matches the listPayload page and cursor shape", () => {
    expectTypeOf<ReturnType<typeof listPayload<PartyRow, PartyPayload>>>().toExtend<Page<Party>>();
    expectTypeOf<ReturnType<typeof listPayload<ObservationRow, ObservationPayload>>>().toExtend<
      Page<Observation>
    >();
  });

  it("filters parties by the registry's roles and statuses", () => {
    expectTypeOf<PartyRoleFilter>().toEqualTypeOf<RegistryRole>();
    expectTypeOf<PartyStatusFilter>().toEqualTypeOf<RegistryStatus>();
  });
});
