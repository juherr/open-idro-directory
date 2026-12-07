-- Issue #129: say when an issuing confirmation was last seen and how fresh the
-- confirming register is. `issuing.confirmedAt` is the latest retrievedAt among
-- the confirming records, `issuing.confirmingHealth` the best health
-- (CURRENT, STALE, UNAVAILABLE) among the confirming registers. Both are set
-- only when issuing_confirmation is CONFIRMED. They are NULL on every row until
-- the first import after this migration, and stay NULL for a confirmation
-- published before data/registry.json carried them.

ALTER TABLE party_roles ADD COLUMN issuing_confirmed_at TEXT;
ALTER TABLE party_roles ADD COLUMN issuing_confirming_health TEXT;
