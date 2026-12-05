import type { Lang } from "../i18n/lang.ts";
import { SHARED_COPY } from "../i18n/shared.ts";
import type { ExplorerScope } from "./contract.ts";

// Strings of the explorer component, for the global /explore/ page and the
// search of the country pages. The header, footer, enum labels and the
// search button come from src/i18n/shared.ts.

/** The strings both scopes show. */
export type ExplorerCommonCopy = {
  request: string;
  copy: string;
  copied: string;
  openJson: string;
  showApiLabel: string;
  hideApiLabel: string;
  resolved: string;
  viewProvenance: string;
  colId: string;
  colName: string;
  colCountry: string;
  colStatus: string;
  colRoles: string;
  allCountries: string;
  allRoles: string;
  allStatus: string;
  countryFilterLabel: string;
  roleFilterLabel: string;
  statusFilterLabel: string;
  /** The accessible name of the search box, which the placeholder is not. */
  searchLabel: string;
  results: string;
  loading: string;
  emptyTitle: string;
  emptyBody: string;
  /** The box of a failed search, with `retry` on its button. */
  errorTitle: string;
  errorBody: string;
  /** What the live result count announces when a search fails. */
  errorLabel: string;
  retry: string;
  /** The notice of a failed identifier lookup next to a successful search. */
  resolveFailed: string;
  more: string;
  /** `{id}` and `{country}` are replaced by the identifier and its country. */
  belongsTo: string;
  conflict: string;
  legalName: string;
  authority: string;
  roles: string;
  lastSeen: string;
  website: string;
  provenance: string;
  provenanceSub: string;
  obType: string;
  scheme: string;
  sourceValue: string;
  retrieved: string;
  viewSource: string;
  /** The heading of the issuing country, apart from the registers that observed the identifier. */
  issuingTitle: string;
  issuingCountry: string;
  /** The heading of the per-role confirmation by the issuing register. */
  confirmationTitle: string;
  /** `{sources}` is replaced by the names of the confirming registers. */
  confirmedBy: string;
  confirmed: string;
  notFound: string;
  /** A failed issuing register: the confirmation could not be checked. */
  sourceStale: string;
  sourceUnavailable: string;
  /** An absent issuing register: there is nothing to check against. */
  noIssuingSource: string;
  unsupportedRole: string;
  notEvaluated: string;
  /** `{date}` is replaced by the date of the confirmation. */
  confirmedOn: string;
  confirmedNotCurrent: string;
  /** `{country}` is replaced by the name of the observing jurisdiction. */
  listedIn: string;
  listingType: string;
  /** The text of an observation's status dot; `{level}` is this observation's authority level. */
  sourceLevel: string;
  publishedStatus: string;
};

/** The strings of the global explorer page only. */
export type ExplorerGlobalCopy = {
  title: string;
  subtitle: string;
  placeholder: string;
  context: string;
  /** `{count}` is replaced by the number of countries. */
  countryCountOne: string;
  countryCountOther: string;
  detailLabel: string;
  close: string;
};

/** The strings of the search of a country page only. */
export type ExplorerCountryCopy = {
  title: string;
  /** Followed by the country name. */
  scope: string;
  placeholder: string;
  detailLabel: string;
  close: string;
};

export type ExplorerCopy = {
  common: ExplorerCommonCopy;
  global: ExplorerGlobalCopy;
  country: ExplorerCountryCopy;
};

/**
 * Text that reads the same in every language, as in the legacy explore page;
 * it is not translated, so it stays out of the dictionaries.
 */
export const EXPLORER_CONSTANTS = {
  pageTitle: "Explorer - Open IDRO Directory",
  pageDescription: "Search, filter and trace e-mobility identifiers back to official IDRO sources.",
  filtersLabel: "Search filters",
  resultsLabel: "Search results",
  detailLabel: "Party details",
  close: "Close",
  closeGlyph: "×",
  separator: "·",
  arrow: "→",
  external: "↗",
} as const;

const en: ExplorerCopy = {
  common: {
    request: "API request",
    copy: "Copy",
    copied: "Copied",
    openJson: "Open JSON",
    showApiLabel: "Show API request",
    hideApiLabel: "Hide API request",
    resolved: "Identifier resolved",
    viewProvenance: "View provenance",
    colId: "Identifier",
    colName: "Operator",
    colCountry: "Country",
    colStatus: "Status",
    colRoles: "Roles",
    allCountries: "All countries",
    allRoles: "All roles",
    allStatus: "All statuses",
    countryFilterLabel: "Country",
    roleFilterLabel: "Roles",
    statusFilterLabel: "Status",
    searchLabel: "Search operators and identifiers",
    results: "operators shown",
    loading: "Loading...",
    emptyTitle: "No results",
    emptyBody: "Adjust your search or filters.",
    errorTitle: "The search could not be completed",
    errorBody: "The directory did not answer. Try again in a moment.",
    errorLabel: "Search failed",
    retry: "Try again",
    resolveFailed:
      "The exact identifier lookup failed. The list below shows the search results only.",
    more: "Load more",
    belongsTo: "{id} belongs to {country}.",
    conflict: "Conflict",
    legalName: "Legal name",
    authority: "Authority level",
    roles: "Roles",
    lastSeen: "Last seen",
    website: "Website",
    provenance: "Observations",
    provenanceSub:
      "The registers that assign or list this identifier, each as it publishes it. A listing by another country's register is not an assignment.",
    obType: "Observation type",
    scheme: "Scheme",
    sourceValue: "Source value",
    retrieved: "Retrieved",
    viewSource: "View official source",
    issuingTitle: "Issuing authority",
    issuingCountry: "Issuing country",
    confirmationTitle: "Issuing-register confirmation",
    confirmedBy: "Confirmed by the issuing register: {sources}",
    confirmed: "Confirmed by the issuing register",
    notFound: "Not found in the issuing register, which is up to date",
    sourceStale: "Could not be checked: the issuing register failed to update",
    sourceUnavailable: "Could not be checked: the issuing register is not available",
    noIssuingSource: "No issuing register for this country is covered by this directory",
    unsupportedRole: "The issuing register does not publish this role",
    notEvaluated: "Not evaluated yet",
    confirmedOn: "Confirmed on {date}",
    confirmedNotCurrent: "Issuing register not up to date: confirmed as of {date}",
    listedIn: "Observed/listed in {country}",
    listingType: "Listing from another register",
    sourceLevel: "Level of this observation: {level}",
    publishedStatus: "Published status",
  },
  global: {
    title: "Data explorer",
    subtitle: "Search, filter and trace every identifier back to its official source.",
    placeholder: "Operator name or identifier (e.g. IONITY, FR-026)...",
    context: "IDRO directory",
    countryCountOne: "{count} country",
    countryCountOther: "{count} countries",
    detailLabel: EXPLORER_CONSTANTS.detailLabel,
    close: EXPLORER_CONSTANTS.close,
  },
  country: {
    title: "Search identifiers",
    scope: "Every search is limited to",
    placeholder: "Operator name or identifier",
    detailLabel: "Party details",
    close: "Close",
  },
};

const fr: ExplorerCopy = {
  common: {
    request: "Requête API",
    copy: "Copier",
    copied: "Copié",
    openJson: "Ouvrir le JSON",
    showApiLabel: "Voir la requête API",
    hideApiLabel: "Masquer la requête API",
    resolved: "Identifiant résolu",
    viewProvenance: "Voir la provenance",
    colId: "Identifiant",
    colName: "Opérateur",
    colCountry: "Pays",
    colStatus: "Statut",
    colRoles: "Rôles",
    allCountries: "Tous les pays",
    allRoles: "Tous les rôles",
    allStatus: "Tous les statuts",
    countryFilterLabel: "Pays",
    roleFilterLabel: "Rôles",
    statusFilterLabel: "Statut",
    searchLabel: "Rechercher des opérateurs et des identifiants",
    results: "opérateurs affichés",
    loading: "Chargement...",
    emptyTitle: "Aucun résultat",
    emptyBody: "Ajustez votre recherche ou vos filtres.",
    errorTitle: "La recherche n'a pas pu aboutir",
    errorBody: "L'annuaire n'a pas répondu. Réessayez dans un instant.",
    errorLabel: "Échec de la recherche",
    retry: "Réessayer",
    resolveFailed:
      "La recherche exacte de l'identifiant a échoué. La liste ci-dessous ne montre que les résultats de la recherche.",
    more: "Charger plus",
    belongsTo: "{id} relève d'un autre pays : {country}.",
    conflict: "Conflit",
    legalName: "Raison sociale",
    authority: "Niveau d'autorité",
    roles: "Rôles",
    lastSeen: "Vu pour la dernière fois",
    website: "Site web",
    provenance: "Observations",
    provenanceSub:
      "Les registres qui attribuent ou listent cet identifiant, chacun tel qu'il le publie. Une inscription dans le registre d'un autre pays n'est pas une attribution.",
    obType: "Type d'observation",
    scheme: "Schéma",
    sourceValue: "Valeur source",
    retrieved: "Collecté",
    viewSource: "Voir la source officielle",
    issuingTitle: "Autorité émettrice",
    issuingCountry: "Pays émetteur",
    confirmationTitle: "Confirmation par le registre émetteur",
    confirmedBy: "Confirmé par le registre émetteur : {sources}",
    confirmed: "Confirmé par le registre émetteur",
    notFound: "Absent du registre émetteur, qui est à jour",
    sourceStale: "Vérification impossible : le registre émetteur n'a pas pu être mis à jour",
    sourceUnavailable: "Vérification impossible : le registre émetteur n'est pas disponible",
    noIssuingSource: "Aucun registre émetteur de ce pays n'est couvert par cet annuaire",
    unsupportedRole: "Le registre émetteur ne publie pas ce rôle",
    notEvaluated: "Pas encore évalué",
    confirmedOn: "Confirmé le {date}",
    confirmedNotCurrent: "Registre émetteur pas à jour : confirmation au {date}",
    listedIn: "Observé/listé dans : {country}",
    listingType: "Inscription d'un autre registre",
    sourceLevel: "Niveau de cette observation : {level}",
    publishedStatus: "Statut publié",
  },
  global: {
    title: "Explorateur de données",
    subtitle: "Recherchez, filtrez et remontez chaque identifiant jusqu'à sa source officielle.",
    placeholder: "Nom d'opérateur ou identifiant (ex. IONITY, FR-026)...",
    context: "Annuaire IDRO",
    countryCountOne: "{count} pays",
    countryCountOther: "{count} pays",
    detailLabel: EXPLORER_CONSTANTS.detailLabel,
    close: EXPLORER_CONSTANTS.close,
  },
  country: {
    title: "Rechercher des identifiants",
    scope: "Chaque recherche est limitée à ce pays :",
    placeholder: "Nom d'opérateur ou identifiant",
    detailLabel: "Détails de l'opérateur",
    close: "Fermer",
  },
};

/** The explorer strings, per language. */
export const EXPLORER_COPY = { en, fr } as const satisfies Record<Lang, ExplorerCopy>;

type SearchButton = { searchBtn: string };

/** Everything the global explorer shows: the common strings, its own, and the search button. */
export type ExplorerGlobalDictionary = ExplorerCommonCopy & ExplorerGlobalCopy & SearchButton;

/** Everything the search of a country page shows. */
export type ExplorerCountryDictionary = ExplorerCommonCopy & ExplorerCountryCopy & SearchButton;

/** The strings of the explorer of scope `kind`, in `lang`. */
export function explorerCopy(kind: "global", lang: Lang): ExplorerGlobalDictionary;
export function explorerCopy(kind: "country", lang: Lang): ExplorerCountryDictionary;
export function explorerCopy(
  kind: ExplorerScope["kind"],
  lang: Lang,
): ExplorerGlobalDictionary | ExplorerCountryDictionary;
export function explorerCopy(
  kind: ExplorerScope["kind"],
  lang: Lang,
): ExplorerGlobalDictionary | ExplorerCountryDictionary {
  const copy = EXPLORER_COPY[lang];
  const searchBtn = SHARED_COPY[lang].search.searchBtn;
  return kind === "global"
    ? { ...copy.common, ...copy.global, searchBtn }
    : { ...copy.common, ...copy.country, searchBtn };
}

/** The number of countries the global explorer covers, as its context label words it. */
export function explorerCountryCount(count: number, lang: Lang): string {
  const { countryCountOne, countryCountOther } = EXPLORER_COPY[lang].global;
  return (count === 1 ? countryCountOne : countryCountOther).replace("{count}", String(count));
}
