-- The statistics of /api/v1/countries/{countryCode}, computed once by the
-- import, one row per country a party, an observation or a conflict key
-- names: aggregating them on each request ran four queries over the country's
-- rows (#175). A country with no row has zero statistics.
-- has_country_stats marks a release whose import wrote this table; it stays 0
-- for a release imported before this migration, and the API then aggregates
-- as before. See the D1 read budget in docs/api-architecture.md.
CREATE TABLE country_stats (
  dataset_release_id TEXT NOT NULL,
  country_code TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  PRIMARY KEY(dataset_release_id, country_code),
  FOREIGN KEY(dataset_release_id) REFERENCES dataset_releases(id)
);
ALTER TABLE dataset_releases ADD COLUMN has_country_stats INTEGER NOT NULL DEFAULT 0;
