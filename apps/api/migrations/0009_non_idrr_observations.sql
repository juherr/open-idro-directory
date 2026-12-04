-- Identifier observations of the non-IDRR observation sources (the TII DXP),
-- read from data/reports/non-idrr-observations.json (#184). They are
-- complementary evidence, kept apart from the registry: they never feed
-- parties, party_roles, observations, conflicts or the release statistics, and
-- the absence of an observation never implies a deregistration.
--
-- No foreign key to parties or sources: an observation may name an identifier the registry does not
-- hold (party_key is NULL when the observation has no country code), and an
-- observation source has no row in `sources`, so its licence and attribution
-- are denormalized here.
CREATE TABLE non_idrr_observations (
  key TEXT PRIMARY KEY,
  dataset_release_id TEXT NOT NULL,
  party_key TEXT,
  scheme TEXT NOT NULL,
  country_code TEXT,
  party_id TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  organization_name TEXT,
  organization_legal_name TEXT,
  organization_website TEXT,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  authority_level TEXT NOT NULL,
  observation_type TEXT NOT NULL,
  source_record_id TEXT,
  source_value TEXT NOT NULL,
  source_url TEXT NOT NULL,
  evidence_url TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  carried_over INTEGER NOT NULL CHECK (carried_over IN (0, 1)),
  confidence REAL NOT NULL,
  licence TEXT,
  licence_url TEXT,
  attribution_notice TEXT,
  FOREIGN KEY(dataset_release_id) REFERENCES dataset_releases(id)
);

CREATE INDEX idx_non_idrr_observations_party
  ON non_idrr_observations(dataset_release_id, party_key, key);
