-- STEP10: YouTube relevance cache + additional influencer fields

-- Influencer: optional YouTube-specific enrichment fields
ALTER TABLE "Influencer" ADD COLUMN IF NOT EXISTS "customUrl" TEXT;
ALTER TABLE "Influencer" ADD COLUMN IF NOT EXISTS "viewCount" INTEGER;
ALTER TABLE "Influencer" ADD COLUMN IF NOT EXISTS "videoCount" INTEGER;
ALTER TABLE "Influencer" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);

-- STEP10: YouTube beauty relevance cache (lexicon + Gemini decisions)
CREATE TABLE IF NOT EXISTS "YoutubeBeautyRelevance" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "videoId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "title" TEXT,
    "beautyScore" DOUBLE PRECISION,
    "keep" BOOLEAN NOT NULL,
    "reason" TEXT,
    "normalizedTopics" JSONB,
    "method" TEXT,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "YoutubeBeautyRelevance_pkey" PRIMARY KEY ("id")
);

-- Unique fingerprint (cache key)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'YoutubeBeautyRelevance_fingerprint_key'
  ) THEN
    CREATE UNIQUE INDEX "YoutubeBeautyRelevance_fingerprint_key" ON "YoutubeBeautyRelevance"("fingerprint");
  END IF;
END $$;

-- Channel prior index
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'YoutubeBeautyRelevance_channelId_createdAt_idx'
  ) THEN
    CREATE INDEX "YoutubeBeautyRelevance_channelId_createdAt_idx" ON "YoutubeBeautyRelevance"("channelId", "createdAt");
  END IF;
END $$;

-- Keep boolean index
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'YoutubeBeautyRelevance_keep_idx'
  ) THEN
    CREATE INDEX "YoutubeBeautyRelevance_keep_idx" ON "YoutubeBeautyRelevance"("keep");
  END IF;
END $$;
