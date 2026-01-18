-- STEP05: Influencer enrichment (followers/subscribers + avatar)

ALTER TABLE "Influencer" ADD COLUMN IF NOT EXISTS "followerCount" INTEGER;
ALTER TABLE "Influencer" ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'Influencer_followerCount_idx'
  ) THEN
    CREATE INDEX "Influencer_followerCount_idx" ON "Influencer"("followerCount");
  END IF;
END $$;
