-- The status a register published for a record the official status policy
-- rewrote (#133): `source.observation.status` in data/registry.json. NULL when
-- the policy left the status as published, and on every row of a release
-- imported before this migration. Read `upstream_status ?? status` for what
-- the observing register says.
ALTER TABLE observations ADD COLUMN upstream_status TEXT;
