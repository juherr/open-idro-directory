-- D1 bills every row a query reads, index entries included (#174). The
-- database holds one release, so an index searched on dataset_release_id
-- alone reads the whole release. These indexes let the request-path queries
-- read one party or one country instead; see the D1 read budget in
-- docs/api-architecture.md.

-- The roles of one party, in role order (party detail, resolve, explorer rows).
CREATE INDEX idx_party_roles_party ON party_roles(dataset_release_id, party_key, role);

-- Country page: parties by status, and the party keys the role count joins on.
CREATE INDEX idx_parties_country_status
  ON parties(dataset_release_id, country_code, consolidated_status, key);

-- Country page: observations by source and authority level. It also serves
-- the identifier countries of /stats, which grouped on the index dropped below.
CREATE INDEX idx_observations_country_source
  ON observations(dataset_release_id, country_code, source_id, authority_level);
DROP INDEX idx_observations_country_party;

-- Both repeat UNIQUE(dataset_release_id, country_code, party_id) column for
-- column; the planner uses its automatic index instead. Each index costs one
-- written row per party on every import.
DROP INDEX idx_parties_cursor;
DROP INDEX idx_parties_country_party;
