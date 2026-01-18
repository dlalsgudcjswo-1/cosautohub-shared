-- STEP08: Promo posts + analysis (홍보 콘텐츠)

-- CreateEnum
CREATE TYPE "PromoPlatform" AS ENUM ('INSTAGRAM', 'X', 'YOUTUBE', 'BLOG', 'OTHER');
CREATE TYPE "PromoPostSource" AS ENUM ('MANUAL', 'SYNC');

-- CreateTable
CREATE TABLE "PromoPost" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "PromoPostSource" NOT NULL DEFAULT 'MANUAL',
    "platform" "PromoPlatform" NOT NULL,
    "postedAt" TIMESTAMP(3),
    "url" TEXT,
    "externalId" TEXT,
    "contentText" TEXT NOT NULL,
    "hashtags" JSONB,
    "imageUrls" JSONB,
    "metrics" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromoPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromoPostAnalysis" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input" JSONB,
    "result" JSONB NOT NULL,
    "validationFailCount" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromoPostAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PromoPost_userId_createdAt_idx" ON "PromoPost"("userId", "createdAt");
CREATE INDEX "PromoPost_userId_platform_createdAt_idx" ON "PromoPost"("userId", "platform", "createdAt");
CREATE UNIQUE INDEX "PromoPostAnalysis_userId_inputHash_key" ON "PromoPostAnalysis"("userId", "inputHash");
CREATE INDEX "PromoPostAnalysis_postId_createdAt_idx" ON "PromoPostAnalysis"("postId", "createdAt");

-- AddForeignKey
ALTER TABLE "PromoPost" ADD CONSTRAINT "PromoPost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromoPostAnalysis" ADD CONSTRAINT "PromoPostAnalysis_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromoPostAnalysis" ADD CONSTRAINT "PromoPostAnalysis_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PromoPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
