-- This file demonstrates a finding; do not apply it.
BEGIN;
CREATE UNIQUE INDEX CONCURRENTLY products_slug_idx ON products(slug);
COMMIT;
