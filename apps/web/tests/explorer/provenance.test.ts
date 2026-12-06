import type {
  IssuingConfirmationPayload,
  Observation,
  PartyDetail,
} from "@open-idro-directory/api-client";
import { describe, expect, it } from "vitest";

import { explorerCopy } from "../../src/explorer/copy.ts";
import {
  confirmationDateText,
  confirmationText,
  issuingConfirmationHtml,
  observationFacts,
  observationRelation,
  type ProvenanceContext,
} from "../../src/explorer/provenance.ts";
import type { Lang } from "../../src/i18n/lang.ts";

const languages = ["en", "fr"] as const;

function ctx(lang: Lang): ProvenanceContext {
  return {
    lang,
    copy: explorerCopy("global", lang),
    sourceNames: new Map([
      ["fr-afirev", "AFIREV"],
      ["se-energimyndigheten", "Energimyndigheten"],
    ]),
  };
}

function issuing(overrides: Partial<IssuingConfirmationPayload> = {}): IssuingConfirmationPayload {
  return {
    confirmation: "CONFIRMED",
    confirmedBy: ["fr-afirev"],
    confirmedAt: "2026-11-28T10:00:00Z",
    confirmingHealth: "CURRENT",
    ...overrides,
  };
}

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    sourceId: "fr-afirev",
    countryCode: "FR",
    status: "ACTIVE",
    upstreamStatus: null,
    authorityLevel: "AUTHORITATIVE",
    observationType: "OFFICIAL_ASSIGNMENT",
    observationKind: "ASSIGNMENT",
    observingJurisdiction: "FR",
    ...overrides,
  } as Observation;
}

// DK*MON as the Swedish register lists it (data-model.md, scenario 3).
const dkMonInSweden = observation({
  sourceId: "se-energimyndigheten",
  countryCode: "DK",
  observationKind: "CROSS_REGISTER_LISTING",
  observingJurisdiction: "SE",
});

// NL*TNM as the Polish register lists it (data-model.md, scenario 2).
const nlTnmInPoland = observation({
  sourceId: "pl-eipa",
  countryCode: "NL",
  observationKind: "CROSS_REGISTER_LISTING",
  observingJurisdiction: "PL",
});

const ASSIGNMENT_WORDING = /official assignment|attribution officielle|^authoritative$/i;
const INVALIDITY = /invalid|invalide|non valide|not valid|ill[eé]gal/i;

describe("observationRelation", () => {
  it("is an assignment only for an ASSIGNMENT of the register's own country", () => {
    expect(observationRelation(observation())).toBe("assignment");
    expect(observationRelation(observation({ observingJurisdiction: null }))).toBe("assignment");
  });

  it("is a listing for a cross-register listing", () => {
    expect(observationRelation(dkMonInSweden)).toBe("listing");
    expect(observationRelation(nlTnmInPoland)).toBe("listing");
  });

  it("is a listing for an ASSIGNMENT observed in another jurisdiction", () => {
    expect(observationRelation(observation({ observingJurisdiction: "SE" }))).toBe("listing");
  });

  it("is a listing for an unclassified record observed in another jurisdiction", () => {
    expect(
      observationRelation(observation({ observationKind: null, observingJurisdiction: "PL" })),
    ).toBe("listing");
  });

  it("stays unclassified until the import records a kind", () => {
    expect(
      observationRelation(observation({ observationKind: null, observingJurisdiction: null })),
    ).toBe("unclassified");
  });
});

describe("observationFacts", () => {
  it.each(languages)("never words a foreign listing as an assignment (%s)", (lang) => {
    for (const listing of [dkMonInSweden, nlTnmInPoland]) {
      const facts = observationFacts(listing, ctx(lang));
      expect(facts.type).not.toMatch(ASSIGNMENT_WORDING);
      expect(facts.level).not.toMatch(ASSIGNMENT_WORDING);
      expect(facts.relation).not.toMatch(ASSIGNMENT_WORDING);
    }
  });

  it("says where a listing was observed", () => {
    expect(observationFacts(dkMonInSweden, ctx("en")).relation).toBe("Observed/listed in Sweden");
    expect(observationFacts(dkMonInSweden, ctx("fr")).relation).toBe("Observé/listé dans : Suède");
    expect(observationFacts(nlTnmInPoland, ctx("en")).relation).toBe("Observed/listed in Poland");
    expect(observationFacts(nlTnmInPoland, ctx("en")).type).toBe("Listing from another register");
    expect(observationFacts(nlTnmInPoland, ctx("fr")).type).toBe("Inscription d'un autre registre");
  });

  it.each(languages)(
    "words a listing with no observing jurisdiction as a listing, with no relation line (%s)",
    (lang) => {
      const listing = observation({
        observationKind: "CROSS_REGISTER_LISTING",
        observingJurisdiction: null,
      });
      expect(observationRelation(listing)).toBe("listing");
      const facts = observationFacts(listing, ctx(lang));
      expect(facts.relation).toBe("");
      expect(facts.type).toBe(
        lang === "en" ? "Listing from another register" : "Inscription d'un autre registre",
      );
      expect(facts.type).not.toMatch(ASSIGNMENT_WORDING);
      expect(facts.level).not.toMatch(ASSIGNMENT_WORDING);
    },
  );

  it("keeps the type of an assignment and of an unclassified record, with no relation line", () => {
    const assignment = observationFacts(observation(), ctx("en"));
    expect(assignment).toMatchObject({ relation: "", type: "Official assignment" });
    const unclassified = observationFacts(
      observation({ observationKind: null, observingJurisdiction: null }),
      ctx("fr"),
    );
    expect(unclassified).toMatchObject({ relation: "", type: "Attribution officielle" });
  });

  it("gives the status dot a text that describes the source", () => {
    expect(observationFacts(observation(), ctx("en")).level).toBe(
      "Level of this observation: Authoritative",
    );
    expect(observationFacts(dkMonInSweden, ctx("fr")).level).toBe(
      "Niveau de cette observation : Faisant autorité",
    );
  });

  it("shows the status the register published, before any rewrite", () => {
    expect(observationFacts(observation(), ctx("en")).published).toBe("Active");
    expect(
      observationFacts(observation({ status: "UNKNOWN", upstreamStatus: "ACTIVE" }), ctx("fr"))
        .published,
    ).toBe("Actif");
  });

  it("claims no published status for a record rewritten before the upstream status was kept", () => {
    // A dataset built before #133 marks the rewrite but never recorded what the
    // register published: UNKNOWN is the policy's status, not the register's.
    const legacyRewrite = observation({
      status: "UNKNOWN",
      upstreamStatus: null,
      metadata: { statusPolicy: "unknown-non-official-country-with-official-idro" },
    });
    expect(observationFacts(legacyRewrite, ctx("en")).published).toBeNull();
    // Without the mark, UNKNOWN is what the register published.
    expect(
      observationFacts(observation({ status: "UNKNOWN", upstreamStatus: null }), ctx("en"))
        .published,
    ).toBe("Unknown");
  });
});

describe("confirmationText", () => {
  const states = [
    "CONFIRMED",
    "NOT_FOUND",
    "SOURCE_STALE",
    "SOURCE_UNAVAILABLE",
    "NO_ISSUING_SOURCE",
    "UNSUPPORTED_ROLE",
    null,
  ];

  it("words each state in English", () => {
    const text = (confirmation: string | null) =>
      confirmationText(issuing({ confirmation }), ctx("en"));
    expect(text("CONFIRMED")).toBe("Confirmed by the issuing register: AFIREV");
    expect(text("NOT_FOUND")).toBe("Not found in the issuing register, which is up to date");
    expect(text("SOURCE_STALE")).toBe(
      "Could not be checked: the issuing register failed to update",
    );
    expect(text("SOURCE_UNAVAILABLE")).toBe(
      "Could not be checked: the issuing register is not available",
    );
    expect(text("NO_ISSUING_SOURCE")).toBe(
      "No issuing register for this country is covered by this directory",
    );
    expect(text("UNSUPPORTED_ROLE")).toBe("The issuing register does not publish this role");
    expect(text(null)).toBe("Not evaluated yet");
  });

  it("words each state in French", () => {
    const text = (confirmation: string | null) =>
      confirmationText(issuing({ confirmation }), ctx("fr"));
    expect(text("CONFIRMED")).toBe("Confirmé par le registre émetteur : AFIREV");
    expect(text("NOT_FOUND")).toBe("Absent du registre émetteur, qui est à jour");
    expect(text("SOURCE_STALE")).toBe(
      "Vérification impossible : le registre émetteur n'a pas pu être mis à jour",
    );
    expect(text("SOURCE_UNAVAILABLE")).toBe(
      "Vérification impossible : le registre émetteur n'est pas disponible",
    );
    expect(text("NO_ISSUING_SOURCE")).toBe(
      "Aucun registre émetteur de ce pays n'est couvert par cet annuaire",
    );
    expect(text("UNSUPPORTED_ROLE")).toBe("Le registre émetteur ne publie pas ce rôle");
    expect(text(null)).toBe("Pas encore évalué");
  });

  it.each(languages)("tells a failed issuing register from an absent one (%s)", (lang) => {
    const text = (confirmation: string) => confirmationText(issuing({ confirmation }), ctx(lang));
    expect(text("SOURCE_STALE")).not.toBe(text("NO_ISSUING_SOURCE"));
    expect(text("SOURCE_UNAVAILABLE")).not.toBe(text("NO_ISSUING_SOURCE"));
    expect(text("SOURCE_STALE")).not.toBe(text("SOURCE_UNAVAILABLE"));
  });

  it.each(languages)("never words a state as invalidity (%s)", (lang) => {
    for (const confirmation of states) {
      expect(confirmationText(issuing({ confirmation }), ctx(lang))).not.toMatch(INVALIDITY);
    }
  });

  it("names every confirming register, by id when its name is unknown", () => {
    expect(confirmationText(issuing({ confirmedBy: ["fr-afirev", "fr-other"] }), ctx("en"))).toBe(
      "Confirmed by the issuing register: AFIREV, fr-other",
    );
    expect(confirmationText(issuing({ confirmedBy: null }), ctx("en"))).toBe(
      "Confirmed by the issuing register",
    );
    expect(confirmationText(issuing({ confirmedBy: [] }), ctx("fr"))).toBe(
      "Confirmé par le registre émetteur",
    );
  });

  it("formats an unknown state as an enum", () => {
    expect(confirmationText(issuing({ confirmation: "SOMETHING_NEW" }), ctx("en"))).toBe(
      "Something new",
    );
  });
});

describe("confirmationDateText", () => {
  it("dates a current confirmation in the active language", () => {
    expect(confirmationDateText(issuing(), ctx("en"))).toBe("Confirmed on November 28, 2026");
    expect(confirmationDateText(issuing(), ctx("fr"))).toBe("Confirmé le 28 novembre 2026");
  });

  it.each(["STALE", "UNAVAILABLE"] as const)(
    "marks a confirmation whose register is not current (%s)",
    (confirmingHealth) => {
      expect(confirmationDateText(issuing({ confirmingHealth }), ctx("en"))).toBe(
        "Issuing register not up to date: confirmed as of November 28, 2026",
      );
      expect(confirmationDateText(issuing({ confirmingHealth }), ctx("fr"))).toBe(
        "Registre émetteur pas à jour : confirmation au 28 novembre 2026",
      );
    },
  );

  // The dataset published before #129 carries neither field: no marker, no error.
  it("shows no date and no marker when the date or the health is unknown", () => {
    expect(confirmationDateText(issuing({ confirmedAt: null }), ctx("en"))).toBe("");
    expect(
      confirmationDateText(issuing({ confirmedAt: null, confirmingHealth: "STALE" }), ctx("en")),
    ).toBe("");
    expect(confirmationDateText(issuing({ confirmingHealth: null }), ctx("en"))).toBe("");
  });

  it("dates only a confirmed role", () => {
    expect(confirmationDateText(issuing({ confirmation: "NOT_FOUND" }), ctx("en"))).toBe("");
  });
});

describe("issuingConfirmationHtml", () => {
  const party = (roles: PartyDetail["roles"]) => ({ roles }) as PartyDetail;

  it("lists each role with its confirmation and its date", () => {
    const html = issuingConfirmationHtml(
      party([
        { role: "CPO", issuing: issuing({ confirmingHealth: "STALE" }) },
        { role: "EMSP", issuing: issuing({ confirmation: "NO_ISSUING_SOURCE" }) },
      ] as PartyDetail["roles"]),
      ctx("en"),
    );
    expect(html).toBe(
      '<li class="confirmation-item"><span class="role-badge cpo">CPO</span> ' +
        '<span class="confirmation-text">Confirmed by the issuing register: AFIREV</span>' +
        '<span class="confirmation-date not-current">Issuing register not up to date: confirmed as of November 28, 2026</span></li>' +
        '<li class="confirmation-item"><span class="role-badge emsp">EMSP</span> ' +
        '<span class="confirmation-text">No issuing register for this country is covered by this directory</span></li>',
    );
  });

  it("escapes source names and reads a role with no issuing block as not evaluated", () => {
    const html = issuingConfirmationHtml(
      party([
        { role: "CPO", issuing: issuing({ confirmedBy: ["<b>x</b>"], confirmedAt: null }) },
        { role: "EMSP" },
      ] as PartyDetail["roles"]),
      ctx("en"),
    );
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain('<span class="confirmation-text">Not evaluated yet</span>');
  });

  it("is empty without roles", () => {
    expect(issuingConfirmationHtml(party([]), ctx("en"))).toBe("");
  });
});
