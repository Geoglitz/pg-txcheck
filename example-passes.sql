BEGIN;
CREATE INDEX products_slug_idx ON products(slug);
COMMIT;
-- Assumes the caller executes this separately, without a transaction wrapper.
CREATE INDEX CONCURRENTLY products_name_idx ON products(name);
