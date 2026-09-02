-- Professor feature removed (deprecated, not shipped in 1.0).
-- Drop the orphaned extraction watermark table left behind on installs that
-- previously ran migration 006. IF EXISTS keeps this a no-op on fresh DBs.

DROP TABLE IF EXISTS professor_extraction_watermarks;
