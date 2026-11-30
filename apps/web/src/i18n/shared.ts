import type { Lang } from "./lang.ts";

// Strings used by more than one page. A string used by a single page lives in
// that page's own copy module, next to the page.

/** The countries the directory names, in the order of the legacy list. */
export const COUNTRY_CODES = [
  "AT",
  "BE",
  "BG",
  "CH",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "ES",
  "FI",
  "FR",
  "GB",
  "GR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
] as const;

export type CountryCode = (typeof COUNTRY_CODES)[number];

export type PartyStatus = "ACTIVE" | "INACTIVE" | "RESERVED" | "REVOKED" | "UNKNOWN";

/** The roles the pages filter and count by. */
export type PartyRole = "CPO" | "EMSP";

export type AuthorityLevel =
  | "AUTHORITATIVE"
  | "SUPRANATIONAL_DIRECTORY"
  | "SECONDARY"
  | "SELF_ASSERTED"
  | "UNVERIFIED";

export type ObservationType =
  | "OFFICIAL_ASSIGNMENT"
  | "OFFICIAL_DIRECTORY_ENTRY"
  | "LEGACY_ASSIGNMENT"
  | "NETWORK_REGISTRATION"
  | "INFRASTRUCTURE_OBSERVATION"
  | "SELF_DECLARATION"
  | "COMMUNITY_OBSERVATION";

/** The shared strings of one language. Every language fills every key. */
export interface SharedDictionary {
  /** Header and footer links of the landing and explorer pages. */
  nav: {
    home: string;
    explore: string;
    countries: string;
    trust: string;
    byAuthor: string;
  };
  /** The footer disclaimer of the landing and explorer pages. */
  disclaimer: string;
  status: Record<PartyStatus, string>;
  roles: Record<PartyRole, string>;
  authorityLevel: Record<AuthorityLevel, string>;
  observationType: Record<ObservationType, string>;
  countryNames: Record<CountryCode, string>;
  /** The strings the explorer and the country page search both show. */
  search: {
    searchBtn: string;
    request: string;
    copy: string;
    openJson: string;
    showApiLabel: string;
    resolved: string;
    viewProvenance: string;
    colId: string;
    colName: string;
    colCountry: string;
    colStatus: string;
    colRoles: string;
    loading: string;
    emptyTitle: string;
    emptyBody: string;
    more: string;
    conflict: string;
    legalName: string;
    authority: string;
    roles: string;
    lastSeen: string;
    website: string;
    provenance: string;
    provenanceSub: string;
  };
}

const en: SharedDictionary = {
  nav: {
    home: "Home",
    explore: "Explore",
    countries: "Countries",
    trust: "Trust",
    byAuthor: "A project by",
  },
  disclaimer:
    "Independent aggregation project. Open IDRO Directory does not issue identifiers and is not authoritative — refer to the originating IDRO for any legal or operational verification.",
  status: {
    ACTIVE: "Active",
    INACTIVE: "Inactive",
    RESERVED: "Reserved",
    REVOKED: "Revoked",
    UNKNOWN: "Unknown",
  },
  roles: {
    CPO: "CPO",
    EMSP: "EMSP",
  },
  authorityLevel: {
    AUTHORITATIVE: "Authoritative",
    SUPRANATIONAL_DIRECTORY: "Supranational directory",
    SECONDARY: "Secondary",
    SELF_ASSERTED: "Self-asserted",
    UNVERIFIED: "Unverified",
  },
  observationType: {
    OFFICIAL_ASSIGNMENT: "Official assignment",
    OFFICIAL_DIRECTORY_ENTRY: "Official directory entry",
    LEGACY_ASSIGNMENT: "Legacy assignment",
    NETWORK_REGISTRATION: "Network registration",
    INFRASTRUCTURE_OBSERVATION: "Infrastructure observation",
    SELF_DECLARATION: "Self-declaration",
    COMMUNITY_OBSERVATION: "Community observation",
  },
  countryNames: {
    AT: "Austria",
    BE: "Belgium",
    BG: "Bulgaria",
    CH: "Switzerland",
    CY: "Cyprus",
    CZ: "Czechia",
    DE: "Germany",
    DK: "Denmark",
    EE: "Estonia",
    ES: "Spain",
    FI: "Finland",
    FR: "France",
    GB: "United Kingdom",
    GR: "Greece",
    HR: "Croatia",
    HU: "Hungary",
    IE: "Ireland",
    IT: "Italy",
    LT: "Lithuania",
    LU: "Luxembourg",
    LV: "Latvia",
    MT: "Malta",
    NL: "Netherlands",
    PL: "Poland",
    PT: "Portugal",
    RO: "Romania",
    SE: "Sweden",
    SI: "Slovenia",
    SK: "Slovakia",
  },
  search: {
    searchBtn: "Search",
    request: "API request",
    copy: "Copy",
    openJson: "Open JSON",
    showApiLabel: "Show API request",
    resolved: "Identifier resolved",
    viewProvenance: "View provenance",
    colId: "Identifier",
    colName: "Operator",
    colCountry: "Country",
    colStatus: "Status",
    colRoles: "Roles",
    loading: "Loading...",
    emptyTitle: "No results",
    emptyBody: "Adjust your search or filters.",
    more: "Load more",
    conflict: "Conflict",
    legalName: "Legal name",
    authority: "Authority level",
    roles: "Roles",
    lastSeen: "Last seen",
    website: "Website",
    provenance: "Provenance",
    provenanceSub: "Where this identifier comes from, and which authority to verify it with.",
  },
};

const fr: SharedDictionary = {
  nav: {
    home: "Accueil",
    explore: "Explorer",
    countries: "Pays",
    trust: "Confiance",
    byAuthor: "Un projet de",
  },
  disclaimer:
    "Projet d'agrégation indépendant. Open IDRO Directory n'émet pas d'identifiants et ne fait pas autorité — référez-vous à l'IDRO d'origine pour toute vérification légale ou opérationnelle.",
  status: {
    ACTIVE: "Actif",
    INACTIVE: "Inactif",
    RESERVED: "Réservé",
    REVOKED: "Révoqué",
    UNKNOWN: "Inconnu",
  },
  roles: {
    CPO: "CPO",
    EMSP: "EMSP",
  },
  authorityLevel: {
    AUTHORITATIVE: "Faisant autorité",
    SUPRANATIONAL_DIRECTORY: "Annuaire supranational",
    SECONDARY: "Secondaire",
    SELF_ASSERTED: "Auto-déclaré",
    UNVERIFIED: "Non vérifié",
  },
  observationType: {
    OFFICIAL_ASSIGNMENT: "Attribution officielle",
    OFFICIAL_DIRECTORY_ENTRY: "Entrée d'annuaire officiel",
    LEGACY_ASSIGNMENT: "Attribution historique",
    NETWORK_REGISTRATION: "Enregistrement réseau",
    INFRASTRUCTURE_OBSERVATION: "Observation d'infrastructure",
    SELF_DECLARATION: "Auto-déclaration",
    COMMUNITY_OBSERVATION: "Observation communautaire",
  },
  countryNames: {
    AT: "Autriche",
    BE: "Belgique",
    BG: "Bulgarie",
    CH: "Suisse",
    CY: "Chypre",
    CZ: "Tchéquie",
    DE: "Allemagne",
    DK: "Danemark",
    EE: "Estonie",
    ES: "Espagne",
    FI: "Finlande",
    FR: "France",
    GB: "Royaume-Uni",
    GR: "Grèce",
    HR: "Croatie",
    HU: "Hongrie",
    IE: "Irlande",
    IT: "Italie",
    LT: "Lituanie",
    LU: "Luxembourg",
    LV: "Lettonie",
    MT: "Malte",
    NL: "Pays-Bas",
    PL: "Pologne",
    PT: "Portugal",
    RO: "Roumanie",
    SE: "Suède",
    SI: "Slovénie",
    SK: "Slovaquie",
  },
  search: {
    searchBtn: "Rechercher",
    request: "Requête API",
    copy: "Copier",
    openJson: "Ouvrir le JSON",
    showApiLabel: "Voir la requête API",
    resolved: "Identifiant résolu",
    viewProvenance: "Voir la provenance",
    colId: "Identifiant",
    colName: "Opérateur",
    colCountry: "Pays",
    colStatus: "Statut",
    colRoles: "Rôles",
    loading: "Chargement...",
    emptyTitle: "Aucun résultat",
    emptyBody: "Ajustez votre recherche ou vos filtres.",
    more: "Charger plus",
    conflict: "Conflit",
    legalName: "Raison sociale",
    authority: "Niveau d'autorité",
    roles: "Rôles",
    lastSeen: "Vu pour la dernière fois",
    website: "Site web",
    provenance: "Provenance",
    provenanceSub: "D'où provient cet identifiant, et chez quelle autorité le vérifier.",
  },
};

/** The strings shared by several pages, per language. */
export const SHARED_COPY = { en, fr } as const satisfies Record<Lang, SharedDictionary>;

function isCountryCode(code: string): code is CountryCode {
  return (COUNTRY_CODES as readonly string[]).includes(code);
}

/** The name of a country in `lang`, or the code itself when it has none. */
export function countryName(code: string, lang: Lang): string {
  return isCountryCode(code) ? SHARED_COPY[lang].countryNames[code] : code;
}
