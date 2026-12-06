-- The findings of data/reports/discrepancies.json (#120): what each issuing
-- register publishes compared with what other sources observe, one row per
-- finding. A finding is not a claim about an identifier's standing, and a
-- stale or unavailable source keeps its own category (SOURCE_STALE,
-- SOURCE_UNAVAILABLE): it is never stored as a removal.
--
-- The report has no natural key (two findings may be identical), so `key` is
-- the finding's zero-padded ordinal in report order (countries, then pairs,
-- then findings): ORDER BY key is report order. Severity is stored upper-case;
-- category, confidence, reason, summary and the evidence array
-- (evidence_json, source timestamps included) are the report's, verbatim.
--
-- No foreign key to parties: a finding may name an identifier the registry
-- does not hold, and party_key is NULL for a finding without an identifier (a
-- malformed row, a source-wide finding). Deleting a release deletes its rows,
-- so the import of a commit before #120 can still replace it.
CREATE TABLE discrepancies (
  key TEXT NOT NULL,
  dataset_release_id TEXT NOT NULL,
  party_key TEXT,
  country_code TEXT,
  party_id TEXT,
  role TEXT,
  e_mobility_id TEXT,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('HIGH', 'MEDIUM', 'LOW', 'INFO')),
  confidence TEXT NOT NULL,
  issuing_registry_id TEXT,
  observed_registry_id TEXT NOT NULL,
  issuing_confirmation TEXT,
  reason TEXT,
  summary TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  PRIMARY KEY(dataset_release_id, key),
  FOREIGN KEY(dataset_release_id) REFERENCES dataset_releases(id) ON DELETE CASCADE
);

-- Each index ends with key, so a filtered page is read in key order.
CREATE INDEX idx_discrepancies_country
  ON discrepancies(dataset_release_id, country_code, key);
CREATE INDEX idx_discrepancies_severity
  ON discrepancies(dataset_release_id, severity, key);
CREATE INDEX idx_discrepancies_category
  ON discrepancies(dataset_release_id, category, key);
CREATE INDEX idx_discrepancies_registry_pair
  ON discrepancies(dataset_release_id, issuing_registry_id, observed_registry_id, key);
CREATE INDEX idx_discrepancies_issuing_registry
  ON discrepancies(dataset_release_id, issuing_registry_id, key);
CREATE INDEX idx_discrepancies_observed_registry
  ON discrepancies(dataset_release_id, observed_registry_id, key);
CREATE INDEX idx_discrepancies_party
  ON discrepancies(dataset_release_id, party_key, key);
