-- STEP02 init migration (includes STEP01 schema + STEP02 additions)

-- CreateEnum
CREATE TYPE "CollectorRunType" AS ENUM ('GLOBAL', 'PERSONAL', 'CUSTOM');
CREATE TYPE "CollectorRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT,
    "onboardingComplete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "brandName" TEXT,
    "keywords" JSONB,
    "category" JSONB,
    "targetIssues" JSONB,
    "targetAudience" TEXT,
    "snsLinks" JSONB,
    "productName" TEXT,
    "productCategory" TEXT,
    "productIngredients" TEXT,
    "productFeatures" TEXT,
    "salesChannels" JSONB,
    "referenceBrand" TEXT,
    "referenceBrandLink" TEXT,
    "goals" JSONB,
    "customGoal" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserCollection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "queries" JSONB,
    "sources" JSONB,
    "targetCount" INTEGER NOT NULL DEFAULT 20,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserCollection_pkey" PRIMARY KEY ("id")
);

-- STEP02: RawItem
CREATE TABLE "RawItem" (
    "id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "primarySource" TEXT NOT NULL,
    "sources" JSONB,
    "title" TEXT,
    "snippet" TEXT,
    "contentText" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "meta" JSONB,
    "raw" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RawItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchRun" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "sources" JSONB,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "error" TEXT,
    "inserted" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentItem" (
    "id" TEXT NOT NULL,
    "uid" TEXT NOT NULL,
    "userId" TEXT,
    "collectionId" TEXT,
    "searchRunId" TEXT,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "url" TEXT,
    "query" TEXT,
    "publishedAt" TIMESTAMP(3),
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "contentText" TEXT,
    "raw" JSONB,
    "rawItemId" TEXT,

    CONSTRAINT "ContentItem_pkey" PRIMARY KEY ("id")
);

-- STEP02: ContentKeyword
CREATE TABLE "ContentKeyword" (
    "id" TEXT NOT NULL,
    "contentId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentKeyword_pkey" PRIMARY KEY ("id")
);

-- STEP02: Trend
CREATE TABLE "Trend" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3),
    "windowEnd" TIMESTAMP(3),
    "score" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trend_pkey" PRIMARY KEY ("id")
);

-- STEP02: TrendKeyword
CREATE TABLE "TrendKeyword" (
    "id" TEXT NOT NULL,
    "trendId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "weight" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrendKeyword_pkey" PRIMARY KEY ("id")
);

-- STEP02: Influencer
CREATE TABLE "Influencer" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "displayName" TEXT,
    "url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Influencer_pkey" PRIMARY KEY ("id")
);

-- STEP02: InfluencerContentMap
CREATE TABLE "InfluencerContentMap" (
    "id" TEXT NOT NULL,
    "influencerId" TEXT NOT NULL,
    "contentId" TEXT NOT NULL,
    "role" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InfluencerContentMap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CollectorRun" (
    "id" TEXT NOT NULL,
    "type" "CollectorRunType" NOT NULL,
    "status" "CollectorRunStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "userId" TEXT,
    "collectionId" TEXT,
    "searchRunId" TEXT,
    "meta" JSONB,
    "outputDir" TEXT,

    CONSTRAINT "CollectorRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE UNIQUE INDEX "UserProfile_userId_key" ON "UserProfile"("userId");

CREATE INDEX "UserCollection_userId_createdAt_idx" ON "UserCollection"("userId", "createdAt");
CREATE INDEX "UserCollection_enabled_idx" ON "UserCollection"("enabled");

CREATE UNIQUE INDEX "RawItem_url_key" ON "RawItem"("url");
CREATE INDEX "RawItem_occurredAt_idx" ON "RawItem"("occurredAt");
CREATE INDEX "RawItem_fetchedAt_idx" ON "RawItem"("fetchedAt");

CREATE UNIQUE INDEX "ContentItem_uid_key" ON "ContentItem"("uid");
CREATE UNIQUE INDEX "ContentItem_url_key" ON "ContentItem"("url");
CREATE INDEX "ContentItem_userId_collectedAt_idx" ON "ContentItem"("userId", "collectedAt");
CREATE INDEX "ContentItem_collectionId_collectedAt_idx" ON "ContentItem"("collectionId", "collectedAt");
CREATE INDEX "ContentItem_searchRunId_collectedAt_idx" ON "ContentItem"("searchRunId", "collectedAt");
CREATE INDEX "ContentItem_source_collectedAt_idx" ON "ContentItem"("source", "collectedAt");

CREATE UNIQUE INDEX "ContentKeyword_contentId_keyword_key" ON "ContentKeyword"("contentId", "keyword");
CREATE INDEX "ContentKeyword_keyword_idx" ON "ContentKeyword"("keyword");

CREATE INDEX "SearchRun_userId_createdAt_idx" ON "SearchRun"("userId", "createdAt");

CREATE INDEX "CollectorRun_type_startedAt_idx" ON "CollectorRun"("type", "startedAt");
CREATE INDEX "CollectorRun_userId_startedAt_idx" ON "CollectorRun"("userId", "startedAt");
CREATE INDEX "CollectorRun_collectionId_startedAt_idx" ON "CollectorRun"("collectionId", "startedAt");

CREATE UNIQUE INDEX "TrendKeyword_trendId_keyword_key" ON "TrendKeyword"("trendId", "keyword");
CREATE INDEX "TrendKeyword_keyword_idx" ON "TrendKeyword"("keyword");

CREATE UNIQUE INDEX "Influencer_platform_handle_key" ON "Influencer"("platform", "handle");
CREATE INDEX "Influencer_platform_idx" ON "Influencer"("platform");

CREATE UNIQUE INDEX "InfluencerContentMap_influencerId_contentId_key" ON "InfluencerContentMap"("influencerId", "contentId");
CREATE INDEX "InfluencerContentMap_contentId_idx" ON "InfluencerContentMap"("contentId");

-- AddForeignKey
ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UserCollection" ADD CONSTRAINT "UserCollection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SearchRun" ADD CONSTRAINT "SearchRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "UserCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_searchRunId_fkey" FOREIGN KEY ("searchRunId") REFERENCES "SearchRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_rawItemId_fkey" FOREIGN KEY ("rawItemId") REFERENCES "RawItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ContentKeyword" ADD CONSTRAINT "ContentKeyword_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrendKeyword" ADD CONSTRAINT "TrendKeyword_trendId_fkey" FOREIGN KEY ("trendId") REFERENCES "Trend"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InfluencerContentMap" ADD CONSTRAINT "InfluencerContentMap_influencerId_fkey" FOREIGN KEY ("influencerId") REFERENCES "Influencer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InfluencerContentMap" ADD CONSTRAINT "InfluencerContentMap_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CollectorRun" ADD CONSTRAINT "CollectorRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollectorRun" ADD CONSTRAINT "CollectorRun_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "UserCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollectorRun" ADD CONSTRAINT "CollectorRun_searchRunId_fkey" FOREIGN KEY ("searchRunId") REFERENCES "SearchRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
