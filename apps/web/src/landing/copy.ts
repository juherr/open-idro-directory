import type { Lang } from "../i18n/lang.ts";
import { SHARED_COPY } from "../i18n/shared.ts";

// Strings of the landing page only. The header, footer, role labels and the
// search button come from src/i18n/shared.ts.

/** The landing strings of one language; the keys are the `data-i18n` keys. */
export type LandingCopy = {
  kicker: string;
  heroTitle: string;
  heroSub: string;
  searchPlaceholder: string;
  chipsLabel: string;
  live: string;
  updated: string;
  source: string;
  mIdentifiers: string;
  mParties: string;
  mCountries: string;
  mSources: string;
  roleSplit: string;
  identifiersShort: string;
  idroKnownUnavailable: string;
  comingSoon: string;
  pendingOfficialIdroSource: string;
  addCountryTitle: string;
  addCountryBody: string;
  countriesTitle: string;
  countriesSub: string;
  seeAll: string;
  trust1Title: string;
  trust1Body: string;
  trust2Title: string;
  trust2Body: string;
  trust3Title: string;
  trust3Body: string;
  ctaTitle: string;
  ctaSub: string;
  ctaBtn: string;
  devNote: string;
};

const fr: LandingCopy = {
  kicker: "Données interrogées en direct via l'API",
  heroTitle: "Tous les identifiants e-mobilité d'Europe, au même endroit.",
  heroSub:
    "Recherchez un opérateur, un identifiant ou un pays. Open IDRO Directory rassemble les registres IDRO officiels et vous laisse naviguer librement dans la donnée.",
  searchPlaceholder: "Identifiant, opérateur ou pays... (ex. FR026, AFIREV, Allemagne)",
  chipsLabel: "Recherches fréquentes :",
  live: "En direct",
  updated: "mis à jour",
  source: "source :",
  mIdentifiers: "Identifiants e-mobilité",
  mParties: "Opérateurs & organisations",
  mCountries: "Pays couverts",
  mSources: "Registres sources",
  roleSplit: "Répartition par rôle",
  identifiersShort: "identifiants",
  idroKnownUnavailable: "IDRO connu, liste non diffusée",
  comingSoon: "à venir",
  pendingOfficialIdroSource: "identifiants via une autre source",
  addCountryTitle: "Ajouter votre pays",
  addCountryBody: "Partagez une page IDRO officielle, une URL de registre ou un contact public.",
  countriesTitle: "Parcourir par pays",
  countriesSub: "Sélectionnez un pays pour explorer ses identifiants et leurs sources officielles.",
  seeAll: "Tout explorer →",
  trust1Title: "Provenance vérifiable",
  trust1Body:
    "Chaque valeur conserve son registre d'origine, l'URL source et l'horodatage de collecte.",
  trust2Title: "Toujours à jour",
  trust2Body:
    "Les sources sont rafraîchies en continu ; une source en échec est signalée, jamais effacée.",
  trust3Title: "Accès libre",
  trust3Body:
    "Consultation gratuite, sans compte ni clé. Données ouvertes en lecture seule pour tous.",
  ctaTitle: "Explorez l'annuaire complet",
  ctaSub:
    "Filtrez par pays, rôle (CPO / EMSP) et statut. Recherchez un identifiant et remontez jusqu'à sa source.",
  ctaBtn: "Explorer les données",
  devNote: "Développeur ? Tout est aussi disponible via l'API",
};

const en: LandingCopy = {
  kicker: "Live data, queried through the API",
  heroTitle: "Every e-mobility identifier in Europe, in one place.",
  heroSub:
    "Search an operator, an identifier or a country. Open IDRO Directory brings together official IDRO registries and lets you browse the data freely.",
  searchPlaceholder: "Identifier, operator or country... (e.g. FR026, AFIREV, Germany)",
  chipsLabel: "Popular searches:",
  live: "Live",
  updated: "updated",
  source: "source:",
  mIdentifiers: "e-Mobility identifiers",
  mParties: "Operators & organizations",
  mCountries: "Countries covered",
  mSources: "Source registries",
  roleSplit: "Split by role",
  identifiersShort: "identifiers",
  idroKnownUnavailable: "IDRO known, list unavailable",
  comingSoon: "coming soon",
  pendingOfficialIdroSource: "identifiers via another source",
  addCountryTitle: "Add your country",
  addCountryBody: "Share an official IDRO page, registry URL or public contact.",
  countriesTitle: "Browse by country",
  countriesSub: "Pick a country to explore its identifiers and their official sources.",
  seeAll: "Explore all →",
  trust1Title: "Verifiable provenance",
  trust1Body:
    "Every value keeps its originating registry, source URL and the timestamp it was retrieved.",
  trust2Title: "Always fresh",
  trust2Body:
    "Sources are refreshed continuously; a failed source is flagged, never silently dropped.",
  trust3Title: "Open access",
  trust3Body: "Free to browse, no account or key. Open, read-only data for everyone.",
  ctaTitle: "Explore the full directory",
  ctaSub:
    "Filter by country, role (CPO / EMSP) and status. Search an identifier and trace it back to its source.",
  ctaBtn: "Explore the data",
  devNote: "A developer? Everything is also available via the API",
};

export const LANDING_COPY = { en, fr } as const satisfies Record<Lang, LandingCopy>;

/** The landing's `data-i18n` dictionary: its own strings plus the shared ones it shows. */
export type LandingDictionary = LandingCopy & { cpo: string; emsp: string; searchBtn: string };

export function landingDictionary(lang: Lang): LandingDictionary {
  const shared = SHARED_COPY[lang];
  return {
    ...LANDING_COPY[lang],
    cpo: shared.roles.CPO,
    emsp: shared.roles.EMSP,
    searchBtn: shared.search.searchBtn,
  };
}

/**
 * Text that reads the same in every language, as in the legacy page; it is
 * not translated, so it stays out of the dictionaries.
 */
export const LANDING_CONSTANTS = {
  statsHeading: "Live statistics",
  apiSource: "idro.juherr.dev/api/v1",
  separator: "·",
  arrow: "→",
  apiLink: "/api/v1 →",
  initialUpdatedAt: "—",
  addCountryFlag: "+",
  addCountryCode: "IDRO",
} as const;
