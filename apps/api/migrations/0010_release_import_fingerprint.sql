-- A hash of everything the import writes except the release identity (its id
-- and commit): the deploy skips the import when the active release already
-- carries the fingerprint of the bundle it built (#179). NULL for a release
-- imported before this migration; the next deploy then imports. See
-- docs/d1-import.md.
ALTER TABLE dataset_releases ADD COLUMN import_fingerprint TEXT;
