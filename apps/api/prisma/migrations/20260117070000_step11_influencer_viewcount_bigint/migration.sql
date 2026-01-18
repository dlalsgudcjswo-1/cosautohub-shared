-- STEP11: Fix YouTube channel viewCount overflow (INT4 -> BIGINT)
-- Background:
-- - channels.list statistics.viewCount can exceed 2,147,483,647 (e.g., multi-billion channel views)
-- - Previous schema stored Influencer.viewCount as INTEGER (int4), causing ingestion crashes.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'Influencer'
      AND column_name = 'viewCount'
  ) THEN
    -- Widen integer type (lossless) to BIGINT.
    EXECUTE 'ALTER TABLE "Influencer" ALTER COLUMN "viewCount" TYPE BIGINT USING "viewCount"::BIGINT';
  END IF;
END $$;
