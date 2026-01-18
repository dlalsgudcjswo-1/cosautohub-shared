-- STEP12: Add SearchCursor table for per-user pagination state (avoid re-collecting the same pages)

CREATE TABLE IF NOT EXISTS "SearchCursor" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "queryKey" TEXT NOT NULL,
    "query" TEXT,
    "source" TEXT NOT NULL,
    "cursor" JSONB,
    "exhausted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchCursor_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SearchCursor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Composite unique: one cursor per (user, source, queryKey)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'SearchCursor_userId_source_queryKey_key'
  ) THEN
    CREATE UNIQUE INDEX "SearchCursor_userId_source_queryKey_key" ON "SearchCursor"("userId", "source", "queryKey");
  END IF;
END $$;

-- Helpful index for listing/debugging
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'SearchCursor_userId_updatedAt_idx'
  ) THEN
    CREATE INDEX "SearchCursor_userId_updatedAt_idx" ON "SearchCursor"("userId", "updatedAt");
  END IF;
END $$;
