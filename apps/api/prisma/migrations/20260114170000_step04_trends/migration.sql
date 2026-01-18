-- STEP04: Trend generation storage

-- 1) Trend: add trendKey + sourcesBreakdown
ALTER TABLE "Trend" ADD COLUMN IF NOT EXISTS "trendKey" TEXT;
ALTER TABLE "Trend" ADD COLUMN IF NOT EXISTS "sourcesBreakdown" JSONB;

-- Backfill trendKey from existing name (safe if the table is empty)
UPDATE "Trend" SET "trendKey" = "name" WHERE "trendKey" IS NULL;

-- Make trendKey NOT NULL + unique
ALTER TABLE "Trend" ALTER COLUMN "trendKey" SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'Trend_trendKey_key'
  ) THEN
    CREATE UNIQUE INDEX "Trend_trendKey_key" ON "Trend"("trendKey");
  END IF;
END $$;

-- 2) TrendKeyword: add category
ALTER TABLE "TrendKeyword" ADD COLUMN IF NOT EXISTS "category" "KeywordCategory" NOT NULL DEFAULT 'OTHER';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'TrendKeyword_category_idx'
  ) THEN
    CREATE INDEX "TrendKeyword_category_idx" ON "TrendKeyword"("category");
  END IF;
END $$;
