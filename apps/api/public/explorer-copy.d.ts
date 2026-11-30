/** Every interface string of the explorer, in one language. */
export interface ExplorerCopy {
  home: string;
  explore: string;
  title: string;
  subtitle: string;
  searchPlaceholder: string;
  searchBtn: string;
  request: string;
  openJson: string;
  loading: string;
  showApiLabel: string;
  hideApiLabel: string;
  colId: string;
  colName: string;
  colCountry: string;
  colStatus: string;
  colRoles: string;
  emptyTitle: string;
  emptyBody: string;
  resolved: string;
  viewProvenance: string;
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
  allCountries: string;
  allRoles: string;
  allStatus: string;
  results: string;
  more: string;
  copy: string;
  copied: string;
  context: string;
  navCountries: string;
  navTrust: string;
  byAuthor: string;
  disclaimer: string;
  /** `{id}` and `{country}` are replaced by the caller. */
  belongsTo: string;
}

/** The explorer's strings, per language. */
export declare const EXPLORER_COPY: Readonly<Record<"en" | "fr", ExplorerCopy>>;
