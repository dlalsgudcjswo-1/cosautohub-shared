-- STEP07: Detail page analysis (상세페이지 분석) + ItemAnalysis input 저장

-- AlterTable (ItemAnalysis)
ALTER TABLE "ItemAnalysis" ADD COLUMN "input" JSONB;

-- CreateTable
CREATE TABLE "DetailPageAnalysis" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input" JSONB,
    "result" JSONB NOT NULL,
    "validationFailCount" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DetailPageAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DetailPageAnalysis_userId_inputHash_key" ON "DetailPageAnalysis"("userId", "inputHash");
CREATE INDEX "DetailPageAnalysis_userId_createdAt_idx" ON "DetailPageAnalysis"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "DetailPageAnalysis" ADD CONSTRAINT "DetailPageAnalysis_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
