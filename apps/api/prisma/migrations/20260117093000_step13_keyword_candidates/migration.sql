-- STEP 13: keyword lexicon + keyword candidates (trend discovery)

-- Enums
CREATE TYPE "LexiconStatus" AS ENUM ('APPROVED', 'BLOCKED', 'PENDING');
CREATE TYPE "CandidateStatus" AS ENUM ('APPROVED', 'BLOCKED', 'PENDING');

-- Tables
CREATE TABLE "KeywordLexicon" (
    "id" TEXT NOT NULL,
    "canonical" TEXT NOT NULL,
    "synonyms" JSONB,
    "category" "KeywordCategory" NOT NULL DEFAULT 'OTHER',
    "status" "LexiconStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordLexicon_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KeywordLexicon_canonical_key" ON "KeywordLexicon"("canonical");
CREATE INDEX "KeywordLexicon_status_idx" ON "KeywordLexicon"("status");
CREATE INDEX "KeywordLexicon_category_idx" ON "KeywordLexicon"("category");

CREATE TABLE "KeywordCandidate" (
    "id" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "termHash" TEXT NOT NULL,
    "baseCount" INTEGER NOT NULL DEFAULT 0,
    "compareCount" INTEGER NOT NULL DEFAULT 0,
    "surgeIndex" INTEGER NOT NULL DEFAULT 0,
    "platforms" JSONB,
    "llmKeep" BOOLEAN,
    "llmReason" TEXT,
    "normalized" TEXT,
    "category" "KeywordCategory" NOT NULL DEFAULT 'OTHER',
    "status" "CandidateStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordCandidate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KeywordCandidate_termHash_key" ON "KeywordCandidate"("termHash");
CREATE INDEX "KeywordCandidate_status_idx" ON "KeywordCandidate"("status");
CREATE INDEX "KeywordCandidate_llmKeep_idx" ON "KeywordCandidate"("llmKeep");
CREATE INDEX "KeywordCandidate_baseCount_idx" ON "KeywordCandidate"("baseCount");
CREATE INDEX "KeywordCandidate_surgeIndex_idx" ON "KeywordCandidate"("surgeIndex");
