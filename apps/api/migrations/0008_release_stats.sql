-- The statistics of /api/v1/stats, computed once by the import and stored on
-- the release row: aggregating them on each request read the whole release,
-- about 60k D1 rows a call (#174). NULL for a release imported before this
-- migration; the API then aggregates as before. See the D1 read budget in
-- docs/api-architecture.md.
ALTER TABLE dataset_releases ADD COLUMN stats_json TEXT;
