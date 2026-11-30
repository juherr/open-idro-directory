import type { Lang } from "../i18n/lang.ts";

// Strings of the country page only. Statuses, authority levels, observation
// types and the shared nav links come from src/i18n/shared.ts; the search
// strings belong to the explorer component. For parity with the legacy page,
// it keeps its own nav wording ("Explorer"), its API link and its long
// disclaimer.

/** A noun or participle in the two plural categories the page needs. */
export interface Plural {
  one: string;
  other: string;
}

/** What the empty state of a country without identifiers explains. */
export interface EmptyState {
  /** The authorities named, already joined, or the generic holder. */
  holder: string;
  /** More than one authority is named: verbs and pronouns agree. */
  several: boolean;
  /** The country name, for the languages that can name it in a sentence. */
  name: string;
  /**
   * `unlisted`: no machine-readable list; `unretrieved`: none retrieved yet;
   * `partial`: some retrieved, others not; `retrieved`: all retrieved.
   */
  kind: "unlisted" | "unretrieved" | "partial" | "retrieved";
  /** Number of machine-readable lists. */
  lists: number;
}

/** The country page strings of one language. Every language fills every key. */
export interface CountryCopy {
  eyebrow: string;
  coverage: {
    unpublished: string;
    identifier: Plural;
    source: Plural;
    published: Plural;
  };
  values: {
    none: string;
    noneFeminine: string;
    unknown: string;
    unknownFeminine: string;
    never: string;
    notPublished: string;
    /** The separator between a label and its count. */
    colon: string;
  };
  freshness: Record<"current" | "stale" | "disabled" | "unknown", string>;
  empty: {
    title: string;
    defaultHolder: string;
    explanation: (state: EmptyState) => string;
    ask: (several: boolean) => string;
  };
  authorities: {
    title: string;
    unnamed: string;
    level: string;
    jurisdictions: string;
    sources: string;
    empty: string;
  };
  coverageSection: {
    title: string;
    status: string;
    published: string;
    unpublished: string;
    declaredRoles: string;
    publishedRoles: string;
    identifiers: string;
    identifierRoles: string;
    observations: string;
    conflicts: string;
    byStatus: string;
  };
  sources: {
    title: string;
    sourceId: string;
    authority: string;
    register: string;
    observationType: string;
    machineReadable: string;
    freshness: string;
    lastSuccess: string;
    observationsIn: (code: string) => string;
    empty: string;
  };
  links: {
    title: string;
    explorer: (name: string) => string;
    json: string;
    generated: (timestamp: string) => string;
  };
  /** `<head>` metadata and the language switch, written in the language it links to. */
  meta: {
    description: (name: string) => string;
    authorities: (names: string) => string;
    otherLanguage: string;
  };
  nav: {
    explorer: string;
    api: string;
  };
  disclaimer: string;
}

const en: CountryCopy = {
  eyebrow: "IDRO country",
  coverage: {
    unpublished: "A known IDRO, with no published identifiers.",
    identifier: { one: "identifier", other: "identifiers" },
    source: { one: "source", other: "sources" },
    published: { one: "published by", other: "published by" },
  },
  values: {
    none: "None",
    noneFeminine: "None",
    unknown: "Unknown",
    unknownFeminine: "Unknown",
    never: "Never",
    notPublished: "Not published",
    colon: ": ",
  },
  freshness: {
    current: "Current",
    stale: "Stale",
    disabled: "Disabled",
    unknown: "Unknown",
  },
  empty: {
    title: "No published identifiers",
    defaultHolder: "The national authority",
    explanation: (state) => {
      const manages = state.several ? "manage" : "manages";
      const publishes = state.several ? "publish" : "publishes";
      const { holder, name } = state;
      switch (state.kind) {
        case "unlisted":
          return (
            `${holder} ${manages} e-mobility identifiers for ${name}, ` +
            `but ${publishes} no machine-readable list of them, so this directory holds none.`
          );
        case "unretrieved":
          return state.lists === 1
            ? `${holder} ${manages} e-mobility identifiers for ${name} and ${publishes} a ` +
                "machine-readable list, but this directory has not retrieved it yet, so it holds none."
            : `${holder} ${manages} e-mobility identifiers for ${name} and ${publishes} ` +
                "machine-readable lists, but this directory has not retrieved them yet, so it holds none.";
        case "partial":
          return (
            `${holder} ${manages} e-mobility identifiers for ${name}. ` +
            `The lists retrieved so far hold no identifiers for ${name}, and others have not been ` +
            "retrieved yet, so this directory holds none."
          );
        case "retrieved": {
          const its = state.several ? "Their" : "Its";
          return (
            `${holder} ${manages} e-mobility identifiers for ${name}. ` +
            (state.lists === 1
              ? `${its} published list holds no identifiers for ${name} yet, so this directory holds none.`
              : `${its} published lists hold no identifiers for ${name} yet, so this directory holds none.`)
          );
        }
      }
    },
    ask: (several) =>
      `Ask the ${several ? "authorities" : "authority"} below to verify an identifier.`,
  },
  authorities: {
    title: "IDRO authorities",
    unnamed: "Unnamed authority",
    level: "Level",
    jurisdictions: "Jurisdictions",
    sources: "Sources",
    empty: "No IDRO authority is recorded for this country.",
  },
  coverageSection: {
    title: "Coverage",
    status: "Status",
    published: "Published",
    unpublished: "No published identifiers",
    declaredRoles: "Declared roles",
    publishedRoles: "Published roles",
    identifiers: "Identifiers",
    identifierRoles: "Identifier roles",
    observations: "Observations",
    conflicts: "Conflicts",
    byStatus: "By status",
  },
  sources: {
    title: "Sources",
    sourceId: "Source id",
    authority: "Authority",
    register: "Register",
    observationType: "Observation type",
    machineReadable: "Machine-readable list",
    freshness: "Freshness",
    lastSuccess: "Last successful retrieval",
    observationsIn: (code) => `Observations in ${code}`,
    empty: "No source covers this country.",
  },
  links: {
    title: "Data",
    explorer: (name) => `Search ${name} identifiers in the explorer`,
    json: "This summary as JSON",
    generated: (timestamp) => `Dataset generated ${timestamp}.`,
  },
  meta: {
    description: (name) =>
      `${name} in the Open IDRO Directory: IDRO authorities, coverage and sources of e-mobility identifiers.`,
    authorities: (names) => `Authorities: ${names}.`,
    otherLanguage: "Lire en français",
  },
  nav: {
    explorer: "Explorer",
    api: "API",
  },
  disclaimer:
    "Open IDRO Directory is an independent aggregation project. It does not issue e-mobility " +
    "identifiers and is not an authoritative source. Consumers must refer to the originating " +
    "IDRO for legal, contractual, or operational verification.",
};

const fr: CountryCopy = {
  eyebrow: "Pays IDRO",
  coverage: {
    unpublished: "Un IDRO connu, sans identifiant publié.",
    identifier: { one: "identifiant", other: "identifiants" },
    source: { one: "source", other: "sources" },
    published: { one: "publié par", other: "publiés par" },
  },
  values: {
    none: "Aucun",
    noneFeminine: "Aucune",
    unknown: "Inconnu",
    unknownFeminine: "Inconnue",
    never: "Jamais",
    notPublished: "Non publiée",
    colon: " : ",
  },
  freshness: {
    current: "À jour",
    stale: "Obsolète",
    disabled: "Désactivée",
    unknown: "Inconnue",
  },
  empty: {
    title: "Aucun identifiant publié",
    defaultHolder: "L'autorité nationale",
    // "ce pays" rather than the name: no article to agree with it.
    explanation: (state) => {
      const manages = state.several ? "gèrent" : "gère";
      const publishes = state.several ? "publient" : "publie";
      const lead = `${state.holder} ${manages} les identifiants de mobilité électrique de ce pays`;
      switch (state.kind) {
        case "unlisted":
          return (
            `${lead}, mais ne ${publishes} aucune liste lisible par machine : ` +
            "cet annuaire n'en contient donc aucun."
          );
        case "unretrieved":
          return state.lists === 1
            ? `${lead} et ${publishes} une liste lisible par machine, mais cet annuaire ` +
                "ne l'a pas encore récupérée : il n'en contient donc aucun."
            : `${lead} et ${publishes} des listes lisibles par machine, mais cet annuaire ` +
                "ne les a pas encore récupérées : il n'en contient donc aucun.";
        case "partial":
          return (
            `${lead}. Les listes récupérées jusqu'ici ne contiennent aucun identifiant de ce ` +
            "pays, et d'autres n'ont pas encore été récupérées : cet annuaire n'en contient donc aucun."
          );
        case "retrieved": {
          const one = state.lists === 1;
          const its = state.several ? (one ? "Leur" : "Leurs") : one ? "Sa" : "Ses";
          return (
            `${lead}. ` +
            (one
              ? `${its} liste publiée ne contient encore aucun identifiant de ce pays : `
              : `${its} listes publiées ne contiennent encore aucun identifiant de ce pays : `) +
            "cet annuaire n'en contient donc aucun."
          );
        }
      }
    },
    ask: (several) =>
      `Pour vérifier un identifiant, adressez-vous ${several ? "aux autorités" : "à l'autorité"} ci-dessous.`,
  },
  authorities: {
    title: "Autorités IDRO",
    unnamed: "Autorité sans nom",
    level: "Niveau",
    jurisdictions: "Juridictions",
    sources: "Sources",
    empty: "Aucune autorité IDRO n'est enregistrée pour ce pays.",
  },
  coverageSection: {
    title: "Couverture",
    status: "Statut",
    published: "Publié",
    unpublished: "Aucun identifiant publié",
    declaredRoles: "Rôles déclarés",
    publishedRoles: "Rôles publiés",
    identifiers: "Identifiants",
    identifierRoles: "Rôles d'identifiants",
    observations: "Observations",
    conflicts: "Conflits",
    byStatus: "Par statut",
  },
  sources: {
    title: "Sources",
    sourceId: "Identifiant de la source",
    authority: "Autorité",
    register: "Registre",
    observationType: "Type d'observation",
    machineReadable: "Liste lisible par machine",
    freshness: "Fraîcheur",
    lastSuccess: "Dernière récupération réussie",
    observationsIn: (code) => `Observations (${code})`,
    empty: "Aucune source ne couvre ce pays.",
  },
  links: {
    title: "Données",
    explorer: () => "Rechercher les identifiants de ce pays dans l'explorateur",
    json: "Ce résumé au format JSON",
    generated: (timestamp) => `Jeu de données généré le ${timestamp}.`,
  },
  meta: {
    description: (name) =>
      `${name} dans Open IDRO Directory : autorités IDRO, couverture et sources des identifiants de mobilité électrique.`,
    authorities: (names) => `Autorités : ${names}.`,
    otherLanguage: "Read in English",
  },
  nav: {
    explorer: "Explorer",
    api: "API",
  },
  disclaimer:
    "Open IDRO Directory est un projet d'agrégation indépendant. Il n'émet pas d'identifiants " +
    "de mobilité électrique et n'est pas une source faisant autorité. Pour toute vérification " +
    "légale, contractuelle ou opérationnelle, référez-vous à l'IDRO d'origine.",
};

/** Every country page string, per language. */
export const COUNTRY_COPY: Record<Lang, CountryCopy> = { en, fr };
