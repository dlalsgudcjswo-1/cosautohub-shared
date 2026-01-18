-- STEP03: ContentKeyword metadata (type/category/weight)

-- CreateEnum
CREATE TYPE "KeywordType" AS ENUM ('DICTIONARY', 'STAT');

-- CreateEnum
CREATE TYPE "KeywordCategory" AS ENUM ('INGREDIENT', 'EFFICACY', 'ISSUE', 'PRODUCT_TYPE', 'AUDIENCE', 'BRAND', 'OTHER');

-- AlterTable
ALTER TABLE "ContentKeyword" ADD COLUMN "type" "KeywordType" NOT NULL DEFAULT 'DICTIONARY';
ALTER TABLE "ContentKeyword" ADD COLUMN "category" "KeywordCategory" NOT NULL DEFAULT 'OTHER';
ALTER TABLE "ContentKeyword" ADD COLUMN "weight" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "ContentKeyword_category_idx" ON "ContentKeyword"("category");
