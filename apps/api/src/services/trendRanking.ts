import { Prisma, type KeywordCategory } from "@prisma/client";
import { prisma } from "../prisma";
import { sha1 } from "../utils/sha1";
import { geminiGenerateJson } from "./gemini";

type LlmCategory = "INGREDIENT" | "PRODUCT" | "CONCERN" | "BRAND" | "OTHER";

export type TrendRankingRow = {
  rank: number;
  keyword: string;
  baseCount: number;
  compareCount: number;
  surgeIndex: number;
  sources: Record<string, number>;
  topContexts: Array<{ title: string; url: string; source: string }>;
};

export type TrendRankingResponse = {
  baseDays: number;
  compareDays: number;
  platforms: string[];
  rows: TrendRankingRow[];
};

type KeywordStatRow = {
  keyword: string;
  basecount: number;
  comparecount: number;
  platformcount: number;
};

const DEFAULT_LLM_MODEL = process.env.KEYWORD_GEMINI_MODEL || "gemini-2.0-flash-lite";
const DEFAULT_MIN_BASE_COUNT = parseInt(process.env.KEYWORD_MIN_BASE_COUNT || "3", 10) || 3;
const DEFAULT_LLM_MAX_CANDIDATES = parseInt(process.env.KEYWORD_LLM_MAX_CANDIDATES || "200", 10) || 200;
const DEFAULT_LLM_BATCH_SIZE = Math.min(
  50,
  Math.max(5, parseInt(process.env.KEYWORD_LLM_BATCH_SIZE || "25", 10) || 25),
);
const DEFAULT_SMOOTHING_ALPHA = Number(process.env.KEYWORD_SCORE_ALPHA || "1") || 1;
const REQUIRE_PLATFORM_DIVERSITY = String(process.env.KEYWORD_REQUIRE_PLATFORM_DIVERSITY || "").toLowerCase() in {
  "1": true,
  "true": true,
  "yes": true,
};

// Noise stoplist applied at candidate stage (post keyword extraction)
const STOP_EXACT = new Set(
  [
    "original",
    "daily",
    "official",
    "lover",
    "review",
    "reviews",
    "reivew",
    "news",
    "blog",
    "shop",
  ].map((s) => s.toLowerCase()),
);

const STOP_CONTAINS = ["official", "daily", "original", "lover"];

const EN_ONLY_WHITELIST = new Set(
  [
    "pdrn",
    "retinol",
    "retinal",
    "bakuchiol",
    "niacinamide",
    "panthenol",
    "ceramide",
    "collagen",
    "peptide",
    "peptides",
    "spicule",
    "cica",
    "aha",
    "bha",
    "pha",
    "vitc",
    "vitamin c",
    "hyaluronic",
    "hyaluronic acid",
    "ha",
  ].map((s) => s.toLowerCase()),
);

function normalizeForHash(term: string): string {
  return String(term || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function hasHangul(s: string): boolean {
  return /[가-힣]/.test(s);
}

function isEnglishOnlyWords(s: string): boolean {
  // Letters/spaces only (no digits). We treat this as a likely "generic English" term.
  return /^[a-z\s]+$/.test(String(s || "").trim().toLowerCase());
}

function looksLikeHandle(s: string): boolean {
  const t = String(s || "").trim();
  const low = t.toLowerCase();
  if (t.startsWith("@") && /^@[a-z0-9_.]{3,30}$/i.test(t)) return true;
  if (/^[a-z0-9_.]{3,30}$/i.test(t) && (low.endsWith("official") || low.endsWith("_"))) return true;
  if (/^[a-z0-9_.]{3,40}$/i.test(t) && low.includes("official")) return true;
  return false;
}

function applyKeywordGate(termRaw: string): {
  keep: boolean;
  reason?: string;
} {
  const term = String(termRaw || "").trim();
  if (!term) return { keep: false, reason: "empty" };
  if (term.length < 2) return { keep: false, reason: "too_short" };

  const low = term.toLowerCase();
  const lowCompact = low.replace(/\s+/g, "");

  if (STOP_EXACT.has(low) || STOP_EXACT.has(lowCompact)) return { keep: false, reason: "stop_exact" };
  for (const w of STOP_CONTAINS) {
    if (low.includes(w)) return { keep: false, reason: "stop_contains" };
  }

  // Handle-like tokens are routed out of "keyword" candidates.
  if (looksLikeHandle(term)) return { keep: false, reason: "handle" };

  // If there is no Hangul and it's only English words, exclude unless allowlisted.
  if (!hasHangul(term) && isEnglishOnlyWords(term)) {
    if (!EN_ONLY_WHITELIST.has(low)) return { keep: false, reason: "en_only" };
  }

  // Avoid extremely long noisy tokens.
  if (term.length > 60) return { keep: false, reason: "too_long" };

  return { keep: true };
}

function mapLlmCategoryToKeywordCategory(cat: LlmCategory): KeywordCategory {
  switch (cat) {
    case "INGREDIENT":
      return "INGREDIENT";
    case "BRAND":
      return "BRAND";
    case "PRODUCT":
      return "PRODUCT_TYPE";
    case "CONCERN":
      return "ISSUE";
    default:
      return "OTHER";
  }
}

function surgeIndexPct(baseCount: number, compareCount: number): number {
  const denom = baseCount + compareCount;
  if (denom <= 0) return 0;
  return Math.round((baseCount / denom) * 100);
}

function computeScore(args: {
  baseCount: number;
  compareCount: number;
  baseDays: number;
  compareDays: number;
  platformCount: number;
}): number {
  const { baseCount, compareCount, baseDays, compareDays, platformCount } = args;
  const a = DEFAULT_SMOOTHING_ALPHA;
  const recentRate = (baseCount + a) / Math.max(1, baseDays);
  const pastRate = (compareCount + a) / Math.max(1, compareDays);

  const growth = Math.log(recentRate / pastRate);
  const mass = 0.3 * Math.log(baseCount + 1);
  const diversity = 0.2 * Math.max(0, platformCount);
  return growth + mass + diversity;
}

async function fetchBlockedLexiconSet(): Promise<Set<string>> {
  const rows = await prisma.keywordLexicon.findMany({
    where: { status: "BLOCKED" },
    select: { canonical: true, synonyms: true },
  });

  const out = new Set<string>();
  for (const r of rows) {
    const c = normalizeForHash(r.canonical);
    if (c) out.add(c);

    const syn = r.synonyms as any;
    if (Array.isArray(syn)) {
      for (const s of syn) {
        const n = normalizeForHash(String(s || ""));
        if (n) out.add(n);
      }
    }
  }
  return out;
}

async function ensureLlmJudgementForCandidates(args: {
  candidates: Array<{ term: string; termHash: string }>;
}): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    // No key: do not call LLM. Keep candidates as rule-only.
    return;
  }

  const termHashes = args.candidates.map((c) => c.termHash);
  const existing = await prisma.keywordCandidate.findMany({
    where: { termHash: { in: termHashes } },
    select: { termHash: true, llmKeep: true },
  });
  const cached = new Set(existing.filter((e) => e.llmKeep !== null).map((e) => e.termHash));

  const toJudge = args.candidates.filter((c) => !cached.has(c.termHash)).slice(0, DEFAULT_LLM_MAX_CANDIDATES);
  if (!toJudge.length) return;

  // Batch terms to keep prompts small.
  for (let i = 0; i < toJudge.length; i += DEFAULT_LLM_BATCH_SIZE) {
    const batch = toJudge.slice(i, i + DEFAULT_LLM_BATCH_SIZE);
    const terms = batch.map((b) => b.term);

    const result = await judgeTermsWithGemini({ terms }).catch(async (e) => {
      // Retry once.
      try {
        return await judgeTermsWithGemini({ terms });
      } catch {
        // Safe fallback: keep=false for all in this batch.
        return {
          items: terms.map((t) => ({ term: t, keep: false, category: "OTHER" as const, normalized: t, reason: "parse_fail" })),
        };
      }
    });

    const map = new Map<string, (typeof result.items)[number]>();
    for (const it of result.items || []) {
      if (!it || typeof it.term !== "string") continue;
      map.set(it.term, it);
    }

    // Apply updates per termHash (cache key)
    await prisma.$transaction(
      batch.map((b) => {
        const judged = map.get(b.term);
        if (!judged) {
          return prisma.keywordCandidate.update({
            where: { termHash: b.termHash },
            data: { llmKeep: false, llmReason: "missing", normalized: b.term },
          });
        }

        const llmReason = String(judged.reason || "").slice(0, 20);
        const normalized = String(judged.normalized || b.term).trim() || b.term;
        const cat = mapLlmCategoryToKeywordCategory(judged.category as LlmCategory);

        return prisma.keywordCandidate.update({
          where: { termHash: b.termHash },
          data: {
            llmKeep: Boolean(judged.keep),
            llmReason,
            normalized,
            category: cat,
          },
        });
      }),
    );
  }
}

async function judgeTermsWithGemini(args: {
  terms: string[];
}): Promise<{
  items: Array<{ term: string; keep: boolean; category: LlmCategory; normalized: string; reason: string }>;
}> {
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            term: { type: "string" },
            keep: { type: "boolean" },
            category: {
              type: "string",
              enum: ["INGREDIENT", "PRODUCT", "CONCERN", "BRAND", "OTHER"],
            },
            normalized: { type: "string" },
            reason: { type: "string" },
          },
          required: ["term", "keep", "category", "normalized", "reason"],
        },
      },
    },
    required: ["items"],
  };

  const prompt =
    "You are a strict JSON generator.\n" +
    "Decide if each term is a meaningful beauty trend keyword.\n" +
    "Rules:\n" +
    "- Return ONLY valid JSON matching the provided JSON Schema.\n" +
    "- Do NOT add any extra keys.\n" +
    "- 'normalized' should be a cleaned/standardized form of the term.\n" +
    "- 'reason' must be <= 20 characters (Korean preferred).\n" +
    "Input terms:\n" +
    JSON.stringify(args.terms);

  const json = await geminiGenerateJson({
    model: DEFAULT_LLM_MODEL,
    prompt,
    responseSchema: schema,
    temperature: 0,
  });

  return json as any;
}

export async function getTrendRanking(args: {
  userId: string;
  platforms: string[];
  baseDays: number;
  compareDays: number;
  country?: string;
  q?: string;
  limit: number;
}): Promise<TrendRankingResponse> {
  const now = new Date();
  const baseStart = new Date(now.getTime() - args.baseDays * 24 * 60 * 60 * 1000);
  const compareStart = new Date(baseStart.getTime() - args.compareDays * 24 * 60 * 60 * 1000);

  const platforms = (args.platforms || []).map((p) => String(p || "").trim()).filter(Boolean);
  const q = String(args.q || "").trim();

  const blockedLex = await fetchBlockedLexiconSet();

  const platformFilter = platforms.length
    ? Prisma.sql`AND ci.source IN (${Prisma.join(platforms)})`
    : Prisma.sql``;

  const qFilter = q ? Prisma.sql`AND ck.keyword ILIKE ${`%${q}%`}` : Prisma.sql``;

  // Aggregate base/compare counts.
  const rows = await prisma.$queryRaw<KeywordStatRow[]>`
    WITH base AS (
      SELECT
        ck.keyword AS keyword,
        COUNT(DISTINCT ck."contentId")::int AS baseCount,
        COUNT(DISTINCT ci.source)::int AS platformCount
      FROM "ContentKeyword" ck
      JOIN "ContentItem" ci ON ci.id = ck."contentId"
      WHERE COALESCE(ci."publishedAt", ci."collectedAt") >= ${baseStart}
        AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${now}
        AND (ci."userId" IS NULL OR ci."userId" = ${args.userId})
        ${platformFilter}
        ${qFilter}
      GROUP BY ck.keyword
      HAVING COUNT(DISTINCT ck."contentId") >= ${DEFAULT_MIN_BASE_COUNT}
    ),
    compare AS (
      SELECT
        ck.keyword AS keyword,
        COUNT(DISTINCT ck."contentId")::int AS compareCount
      FROM "ContentKeyword" ck
      JOIN "ContentItem" ci ON ci.id = ck."contentId"
      WHERE COALESCE(ci."publishedAt", ci."collectedAt") >= ${compareStart}
        AND COALESCE(ci."publishedAt", ci."collectedAt") < ${baseStart}
        AND (ci."userId" IS NULL OR ci."userId" = ${args.userId})
        ${platformFilter}
        ${qFilter}
      GROUP BY ck.keyword
    )
    SELECT
      b.keyword,
      b.baseCount,
      COALESCE(c.compareCount, 0)::int AS compareCount,
      b.platformCount
    FROM base b
    LEFT JOIN compare c ON c.keyword = b.keyword;
  `;

  // Apply keyword gate and compute preliminary score.
  const gated = rows
    .map((r) => {
      const term = String((r as any).keyword || "");
      const baseCount = Number((r as any).basecount ?? (r as any).baseCount ?? 0);
      const compareCount = Number((r as any).comparecount ?? (r as any).compareCount ?? 0);
      const platformCount = Number((r as any).platformcount ?? (r as any).platformCount ?? 0);

      const termHash = sha1(normalizeForHash(term));

      // Respect blocked lexicon (0-cost permanent block).
      if (blockedLex.has(normalizeForHash(term))) {
        return null;
      }

      const gate = applyKeywordGate(term);
      if (!gate.keep) return null;

      if (REQUIRE_PLATFORM_DIVERSITY && platformCount < 2) {
        return null;
      }

      const score = computeScore({
        baseCount,
        compareCount,
        baseDays: args.baseDays,
        compareDays: args.compareDays,
        platformCount,
      });

      const surgeIndex = surgeIndexPct(baseCount, compareCount);

      return {
        term,
        termHash,
        baseCount,
        compareCount,
        platformCount,
        score,
        surgeIndex,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  // Sort by score (internal) and take a bounded working set.
  gated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.baseCount !== a.baseCount) return b.baseCount - a.baseCount;
    return a.term.localeCompare(b.term);
  });

  const work = gated.slice(0, Math.max(args.limit * 3, DEFAULT_LLM_MAX_CANDIDATES));

  // Pull existing candidate records for cache + status.
  const existingCandidates = await prisma.keywordCandidate.findMany({
    where: { termHash: { in: work.map((w) => w.termHash) } },
    select: {
      termHash: true,
      status: true,
      llmKeep: true,
      llmReason: true,
      normalized: true,
      category: true,
    },
  });
  const byHash = new Map(existingCandidates.map((c) => [c.termHash, c]));

  // Upsert stats (cheap, limited).
  await prisma.$transaction(
    work.map((w) => {
      const platformsJson = platforms.length ? platforms : undefined;
      return prisma.keywordCandidate.upsert({
        where: { termHash: w.termHash },
        create: {
          term: w.term,
          termHash: w.termHash,
          baseCount: w.baseCount,
          compareCount: w.compareCount,
          surgeIndex: w.surgeIndex,
          platforms: platformsJson as any,
        },
        update: {
          term: w.term,
          baseCount: w.baseCount,
          compareCount: w.compareCount,
          surgeIndex: w.surgeIndex,
          platforms: platformsJson as any,
        },
      });
    }),
  );

  // Run LLM judgement for top candidates (cached by termHash).
  const llmCandidates = work.slice(0, DEFAULT_LLM_MAX_CANDIDATES).filter((w) => {
    const ex = byHash.get(w.termHash);
    if (ex?.status === "BLOCKED") return false;
    return true;
  });

  await ensureLlmJudgementForCandidates({
    candidates: llmCandidates.map((w) => ({ term: w.term, termHash: w.termHash })),
  });

  // Reload candidate cache after LLM updates
  const judged = await prisma.keywordCandidate.findMany({
    where: { termHash: { in: work.map((w) => w.termHash) } },
    select: {
      term: true,
      termHash: true,
      status: true,
      llmKeep: true,
      llmReason: true,
      normalized: true,
      category: true,
    },
  });
  const judgedByHash = new Map(judged.map((c) => [c.termHash, c]));

  // Filter kept terms, de-dupe by normalized label (keep the best-scoring representative).
  const representatives = new Map<string, typeof work[number]>();
  for (const w of work) {
    const ex = judgedByHash.get(w.termHash);
    if (ex?.status === "BLOCKED") continue;
    if (ex?.llmKeep === false) continue;

    const label = normalizeForHash(ex?.normalized || w.term);
    if (!label) continue;

    const prev = representatives.get(label);
    if (!prev || w.score > prev.score) {
      representatives.set(label, w);
    }
  }

  const finalTerms = Array.from(representatives.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.baseCount !== a.baseCount) return b.baseCount - a.baseCount;
    return a.term.localeCompare(b.term);
  });

  const selected = finalTerms.slice(0, args.limit);
  const selectedTerms = selected.map((s) => s.term);

  // Sources breakdown (base window)
  const srcRows = selectedTerms.length
    ? await prisma.$queryRaw<Array<{ keyword: string; source: string; cnt: number }>>`
        SELECT
          ck.keyword AS keyword,
          ci.source AS source,
          COUNT(DISTINCT ck."contentId")::int AS cnt
        FROM "ContentKeyword" ck
        JOIN "ContentItem" ci ON ci.id = ck."contentId"
        WHERE ck.keyword IN (${Prisma.join(selectedTerms)})
          AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${baseStart}
          AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${now}
          AND (ci."userId" IS NULL OR ci."userId" = ${args.userId})
          ${platformFilter}
        GROUP BY ck.keyword, ci.source;
      `
    : [];

  const srcMap = new Map<string, Record<string, number>>();
  for (const r of srcRows) {
    const k = String((r as any).keyword || "");
    const s = String((r as any).source || "");
    const c = Number((r as any).cnt || 0);
    if (!k || !s) continue;
    if (!srcMap.has(k)) srcMap.set(k, {});
    srcMap.get(k)![s] = c;
  }

  // Top contexts (base window; from existing DB content only)
  const ctxRows = selectedTerms.length
    ? await prisma.$queryRaw<Array<{ keyword: string; title: string; url: string; source: string; rn: number }>>`
        SELECT keyword, title, url, source FROM (
          SELECT
            ck.keyword AS keyword,
            ci.title AS title,
            ci.url AS url,
            ci.source AS source,
            ROW_NUMBER() OVER (
              PARTITION BY ck.keyword
              ORDER BY COALESCE(ci."publishedAt", ci."collectedAt") DESC
            ) AS rn
          FROM "ContentKeyword" ck
          JOIN "ContentItem" ci ON ci.id = ck."contentId"
          WHERE ck.keyword IN (${Prisma.join(selectedTerms)})
            AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${baseStart}
            AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${now}
            AND (ci."userId" IS NULL OR ci."userId" = ${args.userId})
            ${platformFilter}
        ) t
        WHERE rn <= 3
        ORDER BY keyword, rn;
      `
    : [];

  const ctxMap = new Map<string, Array<{ title: string; url: string; source: string }>>();
  for (const r of ctxRows) {
    const k = String((r as any).keyword || "");
    if (!k) continue;
    if (!ctxMap.has(k)) ctxMap.set(k, []);
    ctxMap.get(k)!.push({
      title: String((r as any).title || ""),
      url: String((r as any).url || ""),
      source: String((r as any).source || ""),
    });
  }

  const rowsOut: TrendRankingRow[] = selected.map((w, i) => {
    const ex = judgedByHash.get(w.termHash);
    const label = String(ex?.normalized || w.term);
    const sources = srcMap.get(w.term) || {};
    const topContexts = ctxMap.get(w.term) || [];

    return {
      rank: i + 1,
      keyword: label,
      baseCount: w.baseCount,
      compareCount: w.compareCount,
      surgeIndex: w.surgeIndex,
      sources,
      topContexts,
    };
  });

  return {
    baseDays: args.baseDays,
    compareDays: args.compareDays,
    platforms,
    rows: rowsOut,
  };
}
