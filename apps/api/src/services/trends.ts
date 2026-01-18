import { prisma } from "../prisma";

export type TrendKeywordDTO = {
  keyword: string;
  weight: number;
  category:
    | "INGREDIENT"
    | "EFFICACY"
    | "ISSUE"
    | "PRODUCT_TYPE"
    | "AUDIENCE"
    | "BRAND"
    | "OTHER";
};

export type TrendDTO = {
  trendKey: string;
  score: number;
  windowStart: Date;
  windowEnd: Date;
  sourcesBreakdown: Record<string, number>;
  keywords: TrendKeywordDTO[];
};

function clampInt(value: any, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function subDays(d: Date, days: number): Date {
  return new Date(d.getTime() - days * 24 * 60 * 60 * 1000);
}

function daysBetween(a: Date, b: Date): number {
  return Math.max(0, (a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000));
}

const STOP_KEYWORDS = new Set<string>([
  "화장품",
  "피부",
  "제품",
  "사용",
  "추천",
  "리뷰",
  "후기",
  "브랜드",
  "아이템",
  "성분",
  "효능",
  "케어",
]);

type KeywordAggRow = {
  keyword: string;
  category: string;
  freq: number;
  lastSeen: Date | null;
  sourceCnt: number;
  recentCnt: number;
  prevCnt: number;
};

type KeywordSourceRow = {
  keyword: string;
  source: string;
  cnt: number;
};

type RelatedRow = {
  keyword: string;
  category: string;
  freq: number;
};

function normalizeCategory(v: any): TrendKeywordDTO["category"] {
  const s = String(v || "OTHER").toUpperCase();
  if (
    s === "INGREDIENT" ||
    s === "EFFICACY" ||
    s === "ISSUE" ||
    s === "PRODUCT_TYPE" ||
    s === "AUDIENCE" ||
    s === "BRAND" ||
    s === "OTHER"
  ) {
    return s;
  }
  return "OTHER";
}

function buildLabel(primary: string, primaryCategory: TrendKeywordDTO["category"], related: RelatedRow[]): string {
  const p = primary.trim();
  if (!p) return primary;

  // 우선순위: (OTHER prefix) + PRODUCT_TYPE, ISSUE + PRODUCT_TYPE, INGREDIENT + EFFICACY
  const relatedSorted = [...related].sort((a, b) => (b.freq || 0) - (a.freq || 0));

  const pick = (cats: Array<TrendKeywordDTO["category"]>) => {
    for (const r of relatedSorted) {
      const c = normalizeCategory(r.category);
      if (!cats.includes(c)) continue;
      const kw = String(r.keyword || "").trim();
      if (!kw) continue;
      if (STOP_KEYWORDS.has(kw)) continue;
      return { keyword: kw, category: c };
    }
    return null;
  };

  const isPrefixOther = (kw: string) =>
    ["내돈내산", "가성비", "승무원", "약국템", "입소문", "럭셔리", "리뉴얼"].includes(kw);

  if (primaryCategory === "PRODUCT_TYPE") {
    const partner = pick(["OTHER", "ISSUE", "EFFICACY", "INGREDIENT"]);
    if (partner && isPrefixOther(partner.keyword)) {
      const label = `${partner.keyword} ${p}`;
      if (label.length <= 24) return label;
    }
  }

  if (primaryCategory === "ISSUE") {
    const partner = pick(["PRODUCT_TYPE", "INGREDIENT", "EFFICACY"]);
    if (partner) {
      const label = `${p} ${partner.keyword}`;
      if (label.length <= 24) return label;
    }
  }

  if (primaryCategory === "INGREDIENT") {
    const partner = pick(["EFFICACY", "ISSUE", "PRODUCT_TYPE"]);
    if (partner) {
      const label = `${p} ${partner.keyword}`;
      if (label.length <= 24) return label;
    }
  }

  if (primaryCategory === "EFFICACY") {
    const partner = pick(["INGREDIENT", "PRODUCT_TYPE", "ISSUE"]);
    if (partner) {
      const label = `${p} ${partner.keyword}`;
      if (label.length <= 24) return label;
    }
  }

  // fallback: single keyword
  return p;
}

function computeScore(row: KeywordAggRow, windowEnd: Date, maxFreq: number, maxSourceCnt: number): number {
  const freqNorm = row.freq / Math.max(1, maxFreq);

  const lastSeen = row.lastSeen ? new Date(row.lastSeen) : null;
  const ageDays = lastSeen ? daysBetween(windowEnd, lastSeen) : 999;
  const recencyNorm = Math.exp(-ageDays / 30); // ~1 for very recent, decays with 30d tau

  const sourceNorm = row.sourceCnt / Math.max(1, maxSourceCnt);

  const growthRatio = (row.recentCnt + 1) / (row.prevCnt + 1);
  const growthLog2 = Math.log2(growthRatio); // 0 = flat, >0 increasing
  const growthNorm = 1 / (1 + Math.exp(-growthLog2)); // logistic: 0..1, 0.5 at flat

  const score = 100 * (0.4 * freqNorm + 0.25 * recencyNorm + 0.2 * sourceNorm + 0.15 * growthNorm);
  return Math.round(score * 100) / 100;
}

async function fetchKeywordAgg(windowStart: Date, windowEnd: Date, recentStart: Date, prevStart: Date): Promise<KeywordAggRow[]> {
  // NOTE: use COALESCE(publishedAt, collectedAt) as the timeline anchor
  const rows = await prisma.$queryRaw<KeywordAggRow[]>`
    SELECT
      ck.keyword as keyword,
      ck.category as category,
      COUNT(DISTINCT ck."contentId")::int as freq,
      MAX(COALESCE(ci."publishedAt", ci."collectedAt")) as "lastSeen",
      COUNT(DISTINCT ci.source)::int as "sourceCnt",
      COUNT(DISTINCT CASE WHEN COALESCE(ci."publishedAt", ci."collectedAt") >= ${recentStart} THEN ck."contentId" END)::int as "recentCnt",
      COUNT(DISTINCT CASE WHEN COALESCE(ci."publishedAt", ci."collectedAt") < ${recentStart} AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${prevStart} THEN ck."contentId" END)::int as "prevCnt"
    FROM "ContentKeyword" ck
    JOIN "ContentItem" ci ON ci.id = ck."contentId"
    WHERE COALESCE(ci."publishedAt", ci."collectedAt") >= ${windowStart}
      AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${windowEnd}
    GROUP BY ck.keyword, ck.category
  `;

  return rows
    .map((r) => ({
      keyword: String((r as any).keyword || "").trim(),
      category: String((r as any).category || "OTHER").trim(),
      freq: Number((r as any).freq || 0),
      lastSeen: (r as any).lastSeen ? new Date((r as any).lastSeen) : null,
      sourceCnt: Number((r as any).sourceCnt || 0),
      recentCnt: Number((r as any).recentCnt || 0),
      prevCnt: Number((r as any).prevCnt || 0),
    }))
    .filter((r) => r.keyword);
}

async function fetchSourcesBreakdown(windowStart: Date, windowEnd: Date): Promise<Map<string, Record<string, number>>> {
  const rows = await prisma.$queryRaw<KeywordSourceRow[]>`
    SELECT
      ck.keyword as keyword,
      ci.source as source,
      COUNT(DISTINCT ck."contentId")::int as cnt
    FROM "ContentKeyword" ck
    JOIN "ContentItem" ci ON ci.id = ck."contentId"
    WHERE COALESCE(ci."publishedAt", ci."collectedAt") >= ${windowStart}
      AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${windowEnd}
    GROUP BY ck.keyword, ci.source
  `;

  const map = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const keyword = String((r as any).keyword || "").trim();
    if (!keyword) continue;
    const source = String((r as any).source || "").trim();
    const cnt = Number((r as any).cnt || 0);
    if (!source) continue;
    const cur = map.get(keyword) || {};
    cur[source] = (cur[source] || 0) + cnt;
    map.set(keyword, cur);
  }
  return map;
}

async function fetchRelatedKeywords(primaryKeyword: string, windowStart: Date, windowEnd: Date, limit = 8): Promise<RelatedRow[]> {
  const rows = await prisma.$queryRaw<RelatedRow[]>`
    SELECT
      ck2.keyword as keyword,
      ck2.category as category,
      COUNT(DISTINCT ck2."contentId")::int as freq
    FROM "ContentKeyword" ck1
    JOIN "ContentItem" ci ON ci.id = ck1."contentId"
    JOIN "ContentKeyword" ck2 ON ck2."contentId" = ck1."contentId"
    WHERE ck1.keyword = ${primaryKeyword}
      AND ck2.keyword <> ${primaryKeyword}
      AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${windowStart}
      AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${windowEnd}
    GROUP BY ck2.keyword, ck2.category
    ORDER BY freq DESC
    LIMIT ${limit}
  `;

  return rows
    .map((r) => ({
      keyword: String((r as any).keyword || "").trim(),
      category: String((r as any).category || "OTHER").trim(),
      freq: Number((r as any).freq || 0),
    }))
    .filter((r) => r.keyword);
}

export async function rebuildTrendsFromContent(opts: { days?: any; limit?: any }): Promise<{ windowStart: Date; windowEnd: Date; items: TrendDTO[] }> {
  const days = clampInt(opts.days, 90, 1, 365);
  const limit = clampInt(opts.limit, 20, 10, 100);

  const windowEnd = new Date();
  const windowStart = subDays(windowEnd, days);

  // Growth approximation: compare last 14d vs previous 14d (bounded by window)
  const growthBucketDays = Math.min(14, Math.max(7, Math.floor(days / 6)));
  const recentStart = subDays(windowEnd, growthBucketDays);
  const prevStart = subDays(recentStart, growthBucketDays);

  const [aggRows, breakdownMap] = await Promise.all([
    fetchKeywordAgg(windowStart, windowEnd, recentStart, prevStart),
    fetchSourcesBreakdown(windowStart, windowEnd),
  ]);

  if (!aggRows.length) {
    // No content/keywords in window. Keep DB empty; caller can decide how to render.
    await prisma.trend.deleteMany({});
    return { windowStart, windowEnd, items: [] };
  }

  const maxFreq = Math.max(1, ...aggRows.map((r) => r.freq));
  const maxSourceCnt = Math.max(1, ...aggRows.map((r) => r.sourceCnt));

  // Candidate list (single keyword trends) ranked by score
  const scored = aggRows
    .map((r) => {
      const kw = r.keyword;
      return {
        ...r,
        keyword: kw,
        score: computeScore(r, windowEnd, maxFreq, maxSourceCnt),
        categoryNorm: normalizeCategory(r.category),
      };
    })
    .filter((r) => {
      if (!r.keyword) return false;
      if (STOP_KEYWORDS.has(r.keyword)) return false;
      if (r.keyword.length < 2) return false;
      if (r.freq <= 0) return false;
      return true;
    })
    .sort((a, b) => b.score - a.score);

  const selected: Array<{
    primaryKeyword: string;
    primaryCategory: TrendKeywordDTO["category"];
    score: number;
    freq: number;
  }> = [];

  // Diversify by category to avoid 10 "크림"-like duplicates
  const perCategoryCap = Math.max(2, Math.floor(limit / 3));
  const perCatCount: Record<string, number> = {};

  for (const c of scored) {
    if (selected.length >= limit) break;
    const cat = c.categoryNorm;
    perCatCount[cat] = perCatCount[cat] || 0;
    if (perCatCount[cat] >= perCategoryCap && selected.length < 10) {
      // still try to pick at least 10 by allowing overflow later
      continue;
    }
    selected.push({ primaryKeyword: c.keyword, primaryCategory: cat, score: c.score, freq: c.freq });
    perCatCount[cat] += 1;
  }

  // Fill remaining slots (if caps were too strict)
  if (selected.length < limit) {
    for (const c of scored) {
      if (selected.length >= limit) break;
      if (selected.some((s) => s.primaryKeyword === c.keyword)) continue;
      selected.push({ primaryKeyword: c.keyword, primaryCategory: c.categoryNorm, score: c.score, freq: c.freq });
    }
  }

  // Only keep at least 10 if possible
  const finalSelected = selected.slice(0, Math.max(10, Math.min(limit, selected.length)));

  const trends: TrendDTO[] = [];
  const usedKeys = new Set<string>();

  for (const s of finalSelected) {
    const related = await fetchRelatedKeywords(s.primaryKeyword, windowStart, windowEnd, 10);

    const label = buildLabel(s.primaryKeyword, s.primaryCategory, related);
    const uniqueLabel = usedKeys.has(label) ? s.primaryKeyword : label;
    usedKeys.add(uniqueLabel);

    const sourcesBreakdown = breakdownMap.get(s.primaryKeyword) || {};

    // Assemble keywords list: primary + top related (avoid duplicates / stopwords)
    const keywords: TrendKeywordDTO[] = [];
    keywords.push({ keyword: s.primaryKeyword, weight: 1, category: s.primaryCategory });

    for (const r of related) {
      const kw = String(r.keyword || "").trim();
      if (!kw) continue;
      if (kw === s.primaryKeyword) continue;
      if (STOP_KEYWORDS.has(kw)) continue;
      if (keywords.some((k) => k.keyword === kw)) continue;
      const w = Math.min(0.95, Math.max(0.05, (r.freq || 0) / Math.max(1, s.freq)));
      keywords.push({ keyword: kw, weight: Math.round(w * 100) / 100, category: normalizeCategory(r.category) });
      if (keywords.length >= 6) break;
    }

    trends.push({
      trendKey: uniqueLabel,
      score: s.score,
      windowStart,
      windowEnd,
      sourcesBreakdown,
      keywords,
    });
  }

  // Persist (DB is SoT). We keep only the latest computed set (delete + recreate).
  await prisma.$transaction(async (tx) => {
    await tx.trend.deleteMany({});

    for (const t of trends) {
      const created = await tx.trend.create({
        data: {
          trendKey: t.trendKey,
          name: t.trendKey,
          windowStart: t.windowStart,
          windowEnd: t.windowEnd,
          score: t.score,
          sourcesBreakdown: t.sourcesBreakdown,
        },
        select: { id: true },
      });

      if (t.keywords.length) {
        await tx.trendKeyword.createMany({
          data: t.keywords.map((k) => ({
            trendId: created.id,
            keyword: k.keyword,
            weight: k.weight,
            category: k.category as any,
          })),
        });
      }
    }
  });

  return { windowStart, windowEnd, items: trends };
}

export async function listTrends(opts: { days?: any; limit?: any; autoRebuild?: boolean } = {}): Promise<{ windowStart: Date; windowEnd: Date; items: TrendDTO[] }> {
  const days = clampInt(opts.days, 90, 1, 365);
  const limit = clampInt(opts.limit, 20, 1, 100);
  const autoRebuild = opts.autoRebuild !== false;

  const windowEnd = new Date();
  const windowStart = subDays(windowEnd, days);

  const existing = await prisma.trend.findMany({
    orderBy: [{ score: "desc" }, { createdAt: "desc" }],
    take: limit,
    include: {
      keywords: {
        orderBy: [{ weight: "desc" }, { createdAt: "desc" }],
        take: 10,
        select: { keyword: true, weight: true, category: true },
      },
    },
  });

  const isUsableWindow = (() => {
    if (!existing.length) return false;
    const w0 = existing[0].windowStart;
    const w1 = existing[0].windowEnd;
    if (!w0 || !w1) return false;

    // Allow some drift (e.g., computed earlier today)
    const driftHours = 12;
    const driftMs = driftHours * 60 * 60 * 1000;

    return (
      Math.abs(w0.getTime() - windowStart.getTime()) <= driftMs &&
      Math.abs(w1.getTime() - windowEnd.getTime()) <= driftMs
    );
  })();

  if (autoRebuild && (!existing.length || existing.length < 10 || !isUsableWindow)) {
    return await rebuildTrendsFromContent({ days, limit: Math.max(limit, 20) });
  }

  const items: TrendDTO[] = existing.map((t) => ({
    trendKey: t.trendKey,
    score: t.score ?? 0,
    windowStart: t.windowStart || windowStart,
    windowEnd: t.windowEnd || windowEnd,
    sourcesBreakdown: (t.sourcesBreakdown as any) || {},
    keywords: (t.keywords || []).map((k) => ({
      keyword: k.keyword,
      weight: k.weight ?? 0,
      category: normalizeCategory(k.category),
    })),
  }));

  return { windowStart, windowEnd, items };
}
