// How the detail panel words where an identifier comes from: the issuing
// country, the confirmation of each role by the issuing register, and what
// each observation is (an assignment by the register of the identifier's own
// country, or a listing by another register). A missing confirmation is
// never worded as invalidity, and a failed issuing register reads apart
// from an absent one (docs/data-model.md, "Reference Scenarios").
import type {
  IssuingConfirmationPayload,
  Observation,
  PartyDetail,
} from "@open-idro-directory/api-client";

import { escapeHtml } from "../html.ts";
import { formatDate } from "../i18n/format.ts";
import type { Lang } from "../i18n/lang.ts";
import { countryName } from "../i18n/shared.ts";
import type { ExplorerCommonCopy } from "./copy.ts";
import { authorityLevelLabel, formatEnum, observationTypeLabel, statusLabel } from "./core.ts";
import { roleBadgeHtml } from "./render.ts";

/** The strings of the provenance wording. */
export type ProvenanceCopy = Pick<
  ExplorerCommonCopy,
  | "confirmedBy"
  | "confirmed"
  | "notFound"
  | "sourceStale"
  | "sourceUnavailable"
  | "noIssuingSource"
  | "unsupportedRole"
  | "notEvaluated"
  | "confirmedOn"
  | "confirmedNotCurrent"
  | "listedIn"
  | "listingType"
  | "sourceLevel"
>;

export interface ProvenanceContext {
  lang: Lang;
  copy: ProvenanceCopy;
  /** Source names by id; an unknown id is shown as is. */
  sourceNames: ReadonlyMap<string, string>;
}

/**
 * What an observation says about its identifier. `unclassified` is a record
 * imported before its kind was recorded, worded as it was before.
 */
export type ObservationRelation = "assignment" | "listing" | "unclassified";

/**
 * An `ASSIGNMENT` counts as one only when its register covers the
 * identifier's own country; any record observed in another jurisdiction is
 * a listing, whatever its source's type or authority level.
 */
export function observationRelation(
  observation: Pick<Observation, "observationKind" | "observingJurisdiction" | "countryCode">,
): ObservationRelation {
  const { observationKind: kind, observingJurisdiction: jurisdiction } = observation;
  const ownCountry = jurisdiction === null || jurisdiction === observation.countryCode;
  if (!ownCountry) return "listing";
  if (kind === "ASSIGNMENT") return "assignment";
  return kind === null ? "unclassified" : "listing";
}

/** The text cells of an observation card. */
export interface ObservationFacts {
  /** "Observed/listed in …" for a listing, `""` otherwise. */
  relation: string;
  /** The type cell. */
  type: string;
  /** The visible text of the status dot. */
  level: string;
  /**
   * The status the register published, before the status policy; `null` when
   * the dataset marks a rewrite without recording that status.
   */
  published: string | null;
}

/**
 * The status the register published. A dataset built before the upstream
 * status was kept marks a rewrite with `metadata.statusPolicy` only: its
 * `status` is the policy's, so the register's is unknown rather than guessed.
 */
function publishedStatus(observation: Observation): Observation["status"] | null {
  if (observation.upstreamStatus) return observation.upstreamStatus;
  // `metadataHtml` already reads a missing `metadata`: the payload may omit it.
  const metadata: Record<string, unknown> | null | undefined = observation.metadata;
  return metadata?.statusPolicy === undefined ? observation.status : null;
}

export function observationFacts(
  observation: Observation,
  { lang, copy }: ProvenanceContext,
): ObservationFacts {
  const listing = observationRelation(observation) === "listing";
  const jurisdiction = observation.observingJurisdiction;
  const published = publishedStatus(observation);
  return {
    relation:
      listing && jurisdiction
        ? copy.listedIn.replace("{country}", countryName(jurisdiction, lang))
        : "",
    type: listing ? copy.listingType : observationTypeLabel(observation.observationType, lang),
    level: copy.sourceLevel.replace(
      "{level}",
      authorityLevelLabel(observation.authorityLevel, lang),
    ),
    published: published === null ? null : statusLabel(published, lang),
  };
}

const STATE_KEYS = {
  NOT_FOUND: "notFound",
  SOURCE_STALE: "sourceStale",
  SOURCE_UNAVAILABLE: "sourceUnavailable",
  NO_ISSUING_SOURCE: "noIssuingSource",
  UNSUPPORTED_ROLE: "unsupportedRole",
} as const satisfies Record<string, keyof ProvenanceCopy>;

/** The confirmation of one role by its issuing register, as text. */
export function confirmationText(
  issuing: IssuingConfirmationPayload | undefined,
  { copy, sourceNames }: ProvenanceContext,
): string {
  const confirmation = issuing?.confirmation ?? null;
  if (confirmation === null) return copy.notEvaluated;
  if (confirmation === "CONFIRMED") {
    const names = (issuing?.confirmedBy ?? []).map((id) => sourceNames.get(id) ?? id);
    return names.length ? copy.confirmedBy.replace("{sources}", names.join(", ")) : copy.confirmed;
  }
  return Object.hasOwn(STATE_KEYS, confirmation)
    ? copy[STATE_KEYS[confirmation as keyof typeof STATE_KEYS]]
    : formatEnum(confirmation);
}

/**
 * The date of a confirmation, marked when no confirming register is
 * current; `""` when the role is not confirmed or the date or the health is
 * unknown, as in a dataset published before either field existed.
 */
export function confirmationDateText(
  issuing: IssuingConfirmationPayload | undefined,
  { lang, copy }: ProvenanceContext,
): string {
  if (issuing?.confirmation !== "CONFIRMED" || !issuing.confirmedAt || !issuing.confirmingHealth) {
    return "";
  }
  const date = formatDate(issuing.confirmedAt, lang);
  if (!date) return "";
  const template =
    issuing.confirmingHealth === "CURRENT" ? copy.confirmedOn : copy.confirmedNotCurrent;
  return template.replace("{date}", date);
}

/** The items of `#detail-confirmation`: one per role. */
export function issuingConfirmationHtml(detail: PartyDetail, ctx: ProvenanceContext): string {
  return (detail.roles ?? [])
    .map((role) => {
      const date = confirmationDateText(role.issuing, ctx);
      const dateClass =
        role.issuing?.confirmingHealth === "CURRENT"
          ? "confirmation-date"
          : "confirmation-date not-current";
      return (
        `<li class="confirmation-item">${roleBadgeHtml(role.role)} ` +
        `<span class="confirmation-text">${escapeHtml(confirmationText(role.issuing, ctx))}</span>` +
        (date ? `<span class="${dateClass}">${escapeHtml(date)}</span>` : "") +
        `</li>`
      );
    })
    .join("");
}
