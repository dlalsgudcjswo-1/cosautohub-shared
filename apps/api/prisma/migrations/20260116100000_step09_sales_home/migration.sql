-- STEP09: Sales daily metrics + Home marketing diagnosis

-- CreateEnum
CREATE TYPE "SalesChannel" AS ENUM ('SMARTSTORE', 'OWN_MALL', 'COUPANG', 'OTHER');

-- CreateTable
CREATE TABLE "SalesDailyMetric" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "channel" "SalesChannel" NOT NULL,
    "ordersCount" INTEGER NOT NULL DEFAULT 0,
    "revenue" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesDailyMetric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingDiagnosis" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingDiagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalesDailyMetric_userId_dateKey_channel_key" ON "SalesDailyMetric"("userId", "dateKey", "channel");
CREATE INDEX "SalesDailyMetric_userId_dateKey_idx" ON "SalesDailyMetric"("userId", "dateKey");

CREATE UNIQUE INDEX "MarketingDiagnosis_userId_version_inputHash_key" ON "MarketingDiagnosis"("userId", "version", "inputHash");
CREATE INDEX "MarketingDiagnosis_userId_createdAt_idx" ON "MarketingDiagnosis"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "SalesDailyMetric" ADD CONSTRAINT "SalesDailyMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MarketingDiagnosis" ADD CONSTRAINT "MarketingDiagnosis_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
