import { z } from "zod";
import { prisma } from "../prisma";
import { extractKeywordsForContent, type ExtractedKeyword } from "./keywords";
import { sha1 } from "../utils/sha1";
import { config } from "../env";
import { Prisma } from "@prisma/client";

// -----------------------------------------------------------------------------
// Item analysis (v2)
// - richer, less repetitive outputs
// - supports base64 inline images (MVP) + remote imageUrls
// -----------------------------------------------------------------------------

export const VERSION = "item_analysis.v2" as const;

export type ItemImageInput = {
  mimeType: string;
  dataBase64: string;
  name?: string | null;
};

export type ItemAnalyzeInput = {
  productName: string;
  category?: string | null;
  ingredientsOrFeaturesText?: string | null;
  targetCustomer?: string | null;
  imageUrls?: string[] | null;
  images?: ItemImageInput[] | null;
};

export type ItemAnalysisResponse = {
  version: typeof VERSION;
  scores: {
    uspClarity: number;
    detailPageFlow: number;
    promoToneMatch: number;
  };
  expectedUsp: {
    full: string;
    highlight: string;
  };
  uspFramework: {
    target: string;
    problem: string;
    solution: string;
    proof: string;
  };
  uspVariants: Array<{ angle: string; full: string; highlight: string }>;
  detailPageFlow: string[];
  promoTone: {
    recommendedTone: string;
    reason: string;
    keywords: string[];
    sampleCopies: string[];
    do: string[];
    dont: string[];
  };
  imageInsights?: {
    summary: string;
    detectedText: string[];
    detectedBadges: string[];
    packagingTone: string;
    confidence: number;
  } | null;
  analysisBullets: Array<{ severity: "red" | "yellow" | "green"; text: string }>;
  nextQuestions: string[];
  meta: {
    trendContextUsed: boolean;
    inputHash: string;
    model: string;
    promptVersion: string;
  };
};

type GeminiNarrative = Omit<ItemAnalysisResponse, "version" | "scores" | "meta">;

const ExpectedUspSchema = z
  .object({
    full: z.string().min(1).max(320),
    highlight: z.string().min(1).max(60),
  })
  .strict();

const AnalysisBulletSchema = z
  .object({
    severity: z.enum(["red", "yellow", "green"]),
    text: z.string().min(1).max(260),
  })
  .strict();

const GeminiNarrativeSchema = z
  .object({
    expectedUsp: ExpectedUspSchema,
    uspFramework: z
      .object({
        target: z.string().min(1).max(140),
        problem: z.string().min(1).max(140),
        solution: z.string().min(1).max(160),
        proof: z.string().min(1).max(160),
      })
      .strict(),
    uspVariants: z
      .array(
        z
          .object({
            angle: z.string().min(1).max(24),
            full: z.string().min(1).max(260),
            highlight: z.string().min(1).max(60),
          })
          .strict()
      )
      .min(2)
      .max(4),
    detailPageFlow: z.array(z.string().min(1).max(140)).min(5).max(12),
    promoTone: z
      .object({
        recommendedTone: z.string().min(1).max(24),
        reason: z.string().min(1).max(260),
        keywords: z.array(z.string().min(1).max(24)).min(3).max(12),
        sampleCopies: z.array(z.string().min(1).max(160)).min(2).max(6),
        do: z.array(z.string().min(1).max(160)).min(2).max(6),
        dont: z.array(z.string().min(1).max(160)).min(2).max(6),
      })
      .strict(),
    imageInsights: z
      .object({
        summary: z.string().min(1).max(260),
        detectedText: z.array(z.string().min(1).max(80)).max(20),
        detectedBadges: z.array(z.string().min(1).max(50)).max(15),
        packagingTone: z.string().min(1).max(24),
        confidence: z.number().min(0).max(100),
      })
      .strict()
      .optional()
      .nullable(),
    analysisBullets: z.array(AnalysisBulletSchema).min(3).max(10),
    nextQuestions: z.array(z.string().min(1).max(240)).min(2).max(10),
  })
  .strict();

function clamp0to100(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function trimOrEmpty(v: any): string {
  return String(v ?? "").trim();
}

function normalizeKeyword(s: string): string {
  return trimOrEmpty(s).toLowerCase();
}

function containsAny(text: string, terms: string[]): boolean {
  const t = (text || "").toLowerCase();
  return terms.some((x) => x && t.includes(x.toLowerCase()));
}

function pickFirst<T>(arr: T[] | undefined | null): T | undefined {
  return arr && arr.length ? arr[0] : undefined;
}

function safeJsonExtract(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return s;

  // Common case: wrapped in ```json ... ```
  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) {
    return fenceMatch[1].trim();
  }

  // Try to extract the first top-level JSON object/array substring.
  const firstBrace = s.indexOf("{");
  const firstBracket = s.indexOf("[");
  let start = -1;
  if (firstBrace === -1) start = firstBracket;
  else if (firstBracket === -1) start = firstBrace;
  else start = Math.min(firstBrace, firstBracket);
  if (start === -1) return s;

  const lastBrace = s.lastIndexOf("}");
  const lastBracket = s.lastIndexOf("]");
  let end = -1;
  if (lastBrace === -1) end = lastBracket;
  else if (lastBracket === -1) end = lastBrace;
  else end = Math.max(lastBrace, lastBracket);
  if (end === -1 || end <= start) return s;

  return s.slice(start, end + 1).trim();
}

function stringifyCompact(obj: any): string {
  return JSON.stringify(obj, null, 0);
}

type KeywordStatsRow = {
  keyword: string;
  category: string;
  freq: number;
  lastSeen: Date | null;
};

async function fetchKeywordStats(keywords: string[], windowDays: number): Promise<KeywordStatsRow[]> {
  const uniq = Array.from(new Set(keywords.map(trimOrEmpty).filter(Boolean)));
  if (!uniq.length) return [];

  const windowEnd = new Date();
  const windowStart = new Date(windowEnd.getTime() - windowDays * 24 * 60 * 60 * 1000);

  const rows = await prisma.$queryRaw<KeywordStatsRow[]>`
    SELECT
      ck.keyword as keyword,
      ck.category as category,
      COUNT(DISTINCT ck."contentId")::int as freq,
      MAX(COALESCE(ci."publishedAt", ci."collectedAt")) as "lastSeen"
    FROM "ContentKeyword" ck
    JOIN "ContentItem" ci ON ci.id = ck."contentId"
    WHERE ck.keyword IN (${Prisma.join(uniq)})
      AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${windowStart}
      AND COALESCE(ci."publishedAt", ci."collectedAt") <= ${windowEnd}
    GROUP BY ck.keyword, ck.category
  `;

  return rows
    .map((r: any) => ({
      keyword: trimOrEmpty(r.keyword),
      category: trimOrEmpty(r.category || "OTHER"),
      freq: Number(r.freq || 0),
      lastSeen: r.lastSeen ? new Date(r.lastSeen) : null,
    }))
    .filter((r) => r.keyword);
}

type TrendDTO = {
  trendKey: string;
  score: number;
  windowStart?: string | null;
  windowEnd?: string | null;
  keywords: Array<{ keyword: string; weight: number | null; category: string }>;
};

async function fetchTopTrends(limit: number): Promise<TrendDTO[]> {
  const items = await prisma.trend.findMany({
    take: limit,
    orderBy: [{ score: "desc" }, { createdAt: "desc" }],
    include: {
      keywords: {
        orderBy: [{ weight: "desc" }, { createdAt: "desc" }],
        take: 12,
      },
    },
  });

  return items.map((t) => ({
    trendKey: t.trendKey,
    score: typeof t.score === "number" ? t.score : 0,
    windowStart: t.windowStart ? t.windowStart.toISOString() : null,
    windowEnd: t.windowEnd ? t.windowEnd.toISOString() : null,
    keywords: (t.keywords || []).map((k) => ({
      keyword: k.keyword,
      weight: typeof k.weight === "number" ? k.weight : null,
      category: String((k as any).category || "OTHER"),
    })),
  }));
}

type TrendContext = {
  trendContextUsed: boolean;
  topTrends: TrendDTO[];
  trendKeywordsSet: Set<string>;
  overlapKeywords: string[];
  keywordStats: Array<{ keyword: string; category: string; freq: number; lastSeen: string | null }>;
};

async function buildTrendContext(extractedKeywords: ExtractedKeyword[]): Promise<TrendContext> {
  const topTrendsLimit = config.itemAnalysisTopTrendsLimit;
  const windowDays = config.itemAnalysisTrendWindowDays;
  const productKeywords = extractedKeywords.map((k) => k.keyword);

  const [topTrends, stats] = await Promise.all([
    fetchTopTrends(topTrendsLimit).catch(() => [] as TrendDTO[]),
    fetchKeywordStats(productKeywords, windowDays).catch(() => [] as KeywordStatsRow[]),
  ]);

  const trendKeywordsSet = new Set<string>();
  for (const t of topTrends) {
    for (const kw of t.keywords || []) {
      const n = normalizeKeyword(kw.keyword);
      if (n) trendKeywordsSet.add(n);
    }
  }

  const overlapKeywords: string[] = [];
  for (const k of productKeywords) {
    const n = normalizeKeyword(k);
    if (!n) continue;
    if (trendKeywordsSet.has(n)) overlapKeywords.push(k);
  }

  const keywordStats = stats
    .map((r) => ({
      keyword: r.keyword,
      category: r.category,
      freq: r.freq,
      lastSeen: r.lastSeen ? r.lastSeen.toISOString() : null,
    }))
    .sort((a, b) => (b.freq || 0) - (a.freq || 0));

  const trendContextUsed = Boolean(topTrends.length || keywordStats.length);

  return {
    trendContextUsed,
    topTrends,
    trendKeywordsSet,
    overlapKeywords,
    keywordStats,
  };
}

function computeScores(args: {
  input: ItemAnalyzeInput;
  extractedKeywords: ExtractedKeyword[];
  overlapKeywords: string[];
}): ItemAnalysisResponse["scores"] {
  const { input, extractedKeywords, overlapKeywords } = args;
  const name = trimOrEmpty(input.productName);
  const category = trimOrEmpty(input.category);
  const text = `${trimOrEmpty(input.ingredientsOrFeaturesText)}\n${trimOrEmpty(input.targetCustomer)}\n${name}`.trim();

  const kwsByCat = new Map<string, ExtractedKeyword[]>();
  for (const k of extractedKeywords) {
    const cat = String(k.category || "OTHER");
    const arr = kwsByCat.get(cat) || [];
    arr.push(k);
    kwsByCat.set(cat, arr);
  }

  const hasTarget = trimOrEmpty(input.targetCustomer).length > 0;
  const issueCnt = (kwsByCat.get("ISSUE") || []).length;
  const ingredientCnt = (kwsByCat.get("INGREDIENT") || []).length;
  const efficacyCnt = (kwsByCat.get("EFFICACY") || []).length;

  const evidenceRe = /(\d+(?:\.\d+)?\s?%|임상|테스트\s*완료|특허|인증|논문|clinical|dermat|비건|vegan|EWG|논코메도|저자극)/i;
  const hasEvidence = evidenceRe.test(text);

  // USP clarity
  let usp = 20;
  if (hasTarget) usp += 20;
  if (issueCnt > 0) usp += 20;
  if (ingredientCnt > 0 && efficacyCnt > 0) usp += 20;
  else if (ingredientCnt > 0 || efficacyCnt > 0) usp += 10;
  if (hasEvidence) usp += 20;

  // penalty: too many overlapped (hot/over-saturated) keywords among extracted ones
  const totalKw = Math.max(1, extractedKeywords.length);
  const overlapRatio = overlapKeywords.length / totalKw;
  const penalty = Math.round(Math.min(20, overlapRatio * 30));
  usp -= penalty;

  // Detail page flow proxy = information completeness
  const hasUsage = containsAny(text, ["사용법", "사용", "도포", "바르는", "아침", "저녁", "단계", "루틴", "1회", "2회"]);
  const hasTexture = containsAny(text, ["제형", "텍스처", "흡수", "끈적", "산뜻", "보송", "촉촉", "리치", "수분감", "오일감"]);
  const hasSafety = containsAny(text, ["민감", "저자극", "무향", "향료무첨가", "무알코올", "무파라벤", "피부과", "논코메도"]);

  let flow = 10;
  if (issueCnt > 0) flow += 15;
  if (ingredientCnt > 0 || efficacyCnt > 0) flow += 15;
  if (hasUsage) flow += 15;
  if (hasTexture) flow += 15;
  if (hasSafety) flow += 15;
  if (hasEvidence) flow += 15;

  // Promo tone match (rule-based)
  const t = text.toLowerCase();
  const toneClinical = ["더마", "피부과", "클리니컬", "약국", "저자극", "테스트", "임상", "논코메도"].some((x) => t.includes(x));
  const toneEmotional = ["향", "무드", "감성", "분위기", "데일리", "힐링"].some((x) => t.includes(x));
  const toneLuxury = ["프리미엄", "럭셔리", "고급", "리치", "시그니처"].some((x) => t.includes(x));
  const toneValue = ["가성비", "대용량", "1+1", "할인", "저렴"].some((x) => t.includes(x));
  const toneNatural = ["비건", "클린", "자연", "유기농", "무첨가"].some((x) => t.includes(x));

  const scoreByTone = {
    clinical: toneClinical ? 1 : 0,
    emotional: toneEmotional ? 1 : 0,
    luxury: toneLuxury ? 1 : 0,
    value: toneValue ? 1 : 0,
    natural: toneNatural ? 1 : 0,
  };
  const dominant = Object.entries(scoreByTone).sort((a, b) => b[1] - a[1])[0]?.[0] || "clinical";

  let promo = 60;
  const cat = category || "";
  if (cat.includes("약국")) {
    promo = dominant === "clinical" || dominant === "value" ? 80 : 45;
  } else if (cat.includes("색조")) {
    promo = dominant === "emotional" || dominant === "luxury" ? 80 : 55;
  } else if (cat.includes("선케어")) {
    promo = dominant === "clinical" ? 75 : 55;
  } else {
    // skincare default
    promo = dominant === "clinical" || dominant === "natural" ? 75 : 60;
  }

  // small adjustment: if target suggests sensitive/dry and safety keywords exist, boost
  const target = trimOrEmpty(input.targetCustomer).toLowerCase();
  if ((target.includes("민감") || target.includes("건성") || target.includes("장벽")) && hasSafety) {
    promo += 5;
  }

  return {
    uspClarity: clamp0to100(usp),
    detailPageFlow: clamp0to100(flow),
    promoToneMatch: clamp0to100(promo),
  };
}

function hasFinalConsonant(word: string): boolean {
  const w = trimOrEmpty(word);
  if (!w) return false;
  const last = w.charCodeAt(w.length - 1);
  // Hangul syllables: AC00-D7A3
  if (last < 0xac00 || last > 0xd7a3) return false;
  return (last - 0xac00) % 28 !== 0;
}

function particle(word: string, withFinal: string, withoutFinal: string): string {
  return hasFinalConsonant(word) ? withFinal : withoutFinal;
}

function inferProductType(name: string, category: string | null | undefined, extractedKeywords: ExtractedKeyword[]): string {
  const byCat = (cat: ExtractedKeyword["category"]) => extractedKeywords.filter((k) => k.category === cat);
  const fromKeywords = pickFirst(byCat("PRODUCT_TYPE" as any))?.keyword;
  if (fromKeywords) return fromKeywords;

  const n = trimOrEmpty(name);
  const c = trimOrEmpty(category);
  const s = `${n} ${c}`;
  if (/선크림|선스크린|sunscreen|spf|pa\+?/i.test(s)) return "선크림";
  if (/토너|스킨|에센스|세럼/i.test(s)) return "세럼";
  if (/크림|밤|balm/i.test(s)) return "크림";
  if (/클렌저|클렌징|폼|워시/i.test(s)) return "클렌저";
  if (/쿠션|파운데이션|틴트|립|섀도|아이브로우|블러셔|치크/i.test(s)) return "색조";
  return c || "스킨케어";
}

function extractEvidenceSnippet(text: string): string | null {
  const t = trimOrEmpty(text);
  if (!t) return null;
  // Prefer explicit numbers
  const mPct = t.match(/\d+(?:\.\d+)?\s?%/);
  if (mPct?.[0]) return `${mPct[0]} 수치 언급`;
  if (/논코메도/i.test(t)) return "논코메도 테스트 언급";
  if (/임상/i.test(t)) return "임상/인체적용시험 언급";
  if (/특허/i.test(t)) return "특허/기술 언급";
  if (/인증/i.test(t)) return "인증/시험 결과 언급";
  if (/피부과|dermatologist/i.test(t)) return "피부과/더마 관련 언급";
  return null;
}

function uniqKeepOrder(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) {
    const k = trimOrEmpty(x);
    if (!k) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

function buildDeterministicNarrative(args: {
  input: ItemAnalyzeInput;
  extractedKeywords: ExtractedKeyword[];
  overlapKeywords: string[];
}): GeminiNarrative {
  const { input, extractedKeywords, overlapKeywords } = args;

  const name = trimOrEmpty(input.productName);
  const category = trimOrEmpty(input.category) || null;
  const baseText = `${trimOrEmpty(input.ingredientsOrFeaturesText)}\n${trimOrEmpty(input.targetCustomer)}\n${name}`.trim();

  const byCat = (cat: ExtractedKeyword["category"]) => extractedKeywords.filter((k) => k.category === cat);
  const issues = byCat("ISSUE" as any).map((k) => k.keyword);
  const efficacies = byCat("EFFICACY" as any).map((k) => k.keyword);
  const ingredients = byCat("INGREDIENT" as any).map((k) => k.keyword);
  const productType = inferProductType(name, category, extractedKeywords);

  const target = trimOrEmpty(input.targetCustomer) || "타겟(연령/피부타입/상황) 확인 필요";
  const problem = issues[0] || "1순위 피부 고민 확인 필요";
  const solutionParts = uniqKeepOrder([
    ingredients.slice(0, 2).join("+"),
    efficacies.slice(0, 2).join("·"),
  ]).filter(Boolean);
  const solution = solutionParts.length
    ? `${solutionParts.join(" 기반 ")}으로 케어 설계`
    : "핵심 성분/기술 포인트 확인 필요";

  const evidence = extractEvidenceSnippet(baseText) || "임상/테스트/수치 근거 확인 필요";

  // Highlight: prefer (problem + efficacy) style.
  let highlight = "";
  if (issues[0] && efficacies[0]) highlight = `${issues[0]} ${efficacies[0]}`;
  else if (issues[0]) highlight = `${issues[0]} 케어`;
  else if (efficacies[0]) highlight = `${efficacies[0]} 케어`;
  else if (ingredients[0]) highlight = `${ingredients[0]} 포인트`;
  else highlight = "피부 컨디션 케어";
  if (highlight.length > 40) highlight = highlight.slice(0, 40);

  const objParticle = particle(highlight, "을", "를");

  const subjParticle = particle(target, "이", "가");

  const full = `이 제품은 ${target}${subjParticle} ${problem}으로 고민할 때, ${solution}로 ${highlight}${objParticle} 돕는 ${productType}입니다(근거: ${evidence}).`;

  const uspFramework = {
    target,
    problem,
    solution,
    proof: evidence,
  };

  const variantsBase = {
    target,
    problem,
    solution,
    productType,
  };

  const variantList: GeminiNarrative["uspVariants"] = [
    {
      angle: "클리니컬",
      highlight: highlight,
      full: `(${variantsBase.target}) ${variantsBase.problem} 케어를 위해 ${variantsBase.solution}를 담은 ${variantsBase.productType} — ${highlight}${objParticle} 돕는 데 집중.`,
    },
    {
      angle: "감성",
      highlight: highlight,
      full: `피부가 예민해 보이는 날에도 부담 없이, ${highlight}${objParticle} 도와주는 데일리 ${variantsBase.productType}.`,
    },
    {
      angle: "가성비",
      highlight: highlight,
      full: `복잡한 루틴 없이 한 번에, ${highlight}${objParticle} 돕는 실용적인 ${variantsBase.productType}.`,
    },
  ];

  const detailPageFlow = [
    `문제 공감: ${variantsBase.target}의 ${variantsBase.problem} 상황을 한 줄로 정의`,
    `해결 한 문장: "${highlight}${objParticle} 돕는 ${variantsBase.productType}"로 메시지 고정`,
    `핵심 성분/기술: ${ingredients.slice(0, 3).join(", ") || "주요 성분"} + 작동 포인트 설명`,
    `사용감/제형: 흡수감·잔여감·메이크업 궁합(있다면 수치/비교 포함)`,
    `근거 제시: ${evidence} (없으면 외부 시험/자체 테스트 계획 명시)`,
    `사용법/루틴: 언제·얼마나·어떤 단계에서 쓰는지(AM/PM/주기)`,
    `FAQ/주의: 민감 피부·성분 알레르기·패치 테스트 안내`,
  ];

  const recommendedTone = category?.includes("약국") ? "약국템/클리니컬" : category?.includes("색조") ? "감성" : category?.includes("선케어") ? "클리니컬" : "클리니컬";

  const promoKeywords = uniqKeepOrder([
    issues[0],
    efficacies[0],
    ingredients[0],
    containsAny(baseText, ["저자극", "민감"]) ? "저자극" : "",
    containsAny(baseText, ["산뜻", "보송"]) ? "산뜻" : "",
    containsAny(baseText, ["촉촉", "수분"]) ? "촉촉" : "",
    containsAny(baseText, ["논코메도"]) ? "논코메도" : "",
  ]).filter(Boolean).slice(0, 8);

  const promoTone = {
    recommendedTone,
    reason: `현재 입력(카테고리/키워드)을 기준으로 ${recommendedTone} 톤이 신뢰 전환에 유리합니다. 과장은 줄이고 "문제→해결→근거"를 먼저 세우세요.`,
    keywords: promoKeywords.length >= 3 ? promoKeywords : uniqKeepOrder(["저자극", "데일리", "근거 기반"]).slice(0, 3),
    sampleCopies: [
      `${highlight}${objParticle} 돕는 ${productType}, 오늘 루틴에 한 단계만 추가해보세요.`,
      `성분은 단순하게, 결과는 명확하게 — ${highlight}${objParticle} 돕는 포인트 케어.`,
      `근거가 있으면 더 강해집니다: ${evidence}.`,
    ].slice(0, 3),
    do: [
      `타겟을 구체화: "${target}"를 상세페이지 첫 화면에 명시`,
      `근거를 숫자/시험명으로 표현: "${evidence}"처럼 캡션화`,
      `제형/사용감을 짧은 문장으로 반복 노출(산뜻/촉촉/보송 등)`,
    ],
    dont: [
      "치료/완치/의학적 표현 사용(규제 리스크)",
      "근거 없는 비교/순위(예: 1위, 최고) 단정",
      "확인되지 않은 '식약처/임상/인증/특허/수치'를 카피에 넣기",
    ],
  };

  const bullets: GeminiNarrative["analysisBullets"] = [];
  const hasTarget = trimOrEmpty(input.targetCustomer).length > 0;
  const hasIssue = issues.length > 0;
  const hasSol = ingredients.length > 0 || efficacies.length > 0;
  const hasEvidence = Boolean(extractEvidenceSnippet(baseText));
  const hasImages = (Array.isArray(input.images) && input.images.length > 0) || (Array.isArray(input.imageUrls) && input.imageUrls.length > 0);

  if (!hasTarget) bullets.push({ severity: "red", text: "타겟을 '연령/피부타입/상황' 3요소로 적어야 USP가 같은 제품과 갈라집니다." });
  if (!hasIssue) bullets.push({ severity: "red", text: "1순위 피부 고민(예: 속건조/트러블/장벽/민감)을 하나로 고정해야 메시지가 선명해집니다." });
  if (!hasSol) bullets.push({ severity: "yellow", text: "해결 근거(성분/제형/기술)를 1~2개로 좁혀 '왜 이 제품인지'를 설명하세요." });
  if (!hasEvidence) bullets.push({ severity: "red", text: "수치/시험/인증 근거가 없으면 카피가 공허해집니다. 임상/테스트 여부를 명시하거나 계획을 적어주세요." });
  if (overlapKeywords.length >= 2) bullets.push({ severity: "yellow", text: `트렌드 상위 키워드(${overlapKeywords.slice(0, 3).join(", ")})에 편중되어 포지션이 흔해 보일 수 있습니다. '차별 포인트' 1개를 추가하세요.` });
  bullets.push({ severity: "green", text: "(강점) 제품명/키워드에서 문제-해결 소재가 잡혀 있습니다. 이를 1문장 USP로 고정하면 확장하기 쉽습니다." });
  if (hasImages) bullets.push({ severity: "yellow", text: "(이미지) 패키지/배지/표기에서 읽히는 근거를 USP·상세페이지에 반영하면 설득력이 급상승합니다." });

  // Ensure minimum variety for UI even when input is already complete.
  const fillerBullets: GeminiNarrative["analysisBullets"] = [
    { severity: "yellow", text: "상세페이지 흐름은 '문제→해결→근거→사용법' 순서로 고정하면 전환이 안정적입니다." },
    { severity: "yellow", text: "메시지가 많으면 USP가 흐려집니다. 상위 2개 키워드만 메인에 두고 나머지는 서브로 내리세요." },
    { severity: "green", text: "(확장) 같은 사실을 클리니컬/감성/가성비 톤으로 변주해 소재를 3세트로 만들면 운영이 쉬워집니다." },
  ];
  for (const b of fillerBullets) {
    if (bullets.length >= 4) break;
    bullets.push(b);
  }

  const analysisBullets = bullets.slice(0, 8);

  const questions: string[] = [];
  if (!hasTarget) questions.push("타겟을 한 줄로 정리해주세요: 연령대 + 피부타입 + 사용상황(예: 10대 여드름성, 마스크 트러블).");
  if (!hasIssue) questions.push("이 제품의 '1순위 피부 고민'은 무엇인가요? (하나만 선택: 트러블/속건조/장벽/민감/톤업/자차 등)");
  if (!hasEvidence) questions.push("근거로 제시할 수 있는 항목이 있나요? (논코메도/인체적용시험/피부자극/특허/수치/기관명)");
  if (!containsAny(baseText, ["제형", "산뜻", "끈적", "흡수"])) questions.push("제형/마무리감은 어떤가요? (산뜻/촉촉/보송/리치) + 끈적임 여부");
  if (!containsAny(baseText, ["사용", "루틴", "아침", "저녁"])) questions.push("사용법을 알려주세요: AM/PM, 단계(토너-세럼-크림 등), 1회 사용량/빈도");
  if (overlapKeywords.length >= 2) questions.push("경쟁 제품과 '딱 1개'로 구분되는 포인트는 무엇인가요? (성분 농도/전달기술/사용감/가격/타깃)");
  if (hasImages) questions.push("이미지에 보이는 문구/배지 중 꼭 강조하고 싶은 1개는 무엇인가요? (예: SPF, 논코메도, 비건 등)");

  // If the user already provided most fields, still ask 2~3 questions that unlock better copy/material diversity.
  if (questions.length < 3) {
    questions.push("고객이 가장 빨리 체감하는 변화는 무엇인가요? (예: 3일 후 붉은기/7일 후 각질 등) — 가능하면 수치/조건 포함");
    questions.push("가격/용량/구성(1+1, 대용량 등)에서 강조할 포인트가 있나요?");
    questions.push("후기/리뷰에서 반복되는 표현이 있다면 3개만 적어주세요 (예: 산뜻, 안 따가움, 메이크업 잘 먹음)");
  }

  const nextQuestions = questions.slice(0, 7);

  return {
    expectedUsp: { full: full.slice(0, 320), highlight },
    uspFramework,
    uspVariants: variantList.map((v) => ({
      angle: v.angle,
      highlight: v.highlight,
      full: v.full,
    })),
    detailPageFlow: detailPageFlow.slice(0, 12),
    promoTone: {
      ...promoTone,
      dont: promoTone.dont.map((x) => (typeof x === "string" ? x : String(x))).filter(Boolean).slice(0, 6),
    },
    imageInsights: hasImages
      ? {
          summary: `이미지 ${((input.images && input.images.length) || (input.imageUrls && input.imageUrls.length) || 0)}장 업로드됨. (LLM 연결 시 텍스트/배지 추출이 활성화됩니다.)`,
          detectedText: [],
          detectedBadges: [],
          packagingTone: "unknown",
          confidence: 0,
        }
      : null,
    analysisBullets,
    nextQuestions,
  };
}

function buildPromptPayload(args: {
  input: ItemAnalyzeInput;
  extractedKeywords: ExtractedKeyword[];
  trendContext: TrendContext;
  draft: GeminiNarrative;
  imageManifest: { imageCount: number; imageNames: string[]; imageUrls: string[] };
}): any {
  const { input, extractedKeywords, trendContext, draft, imageManifest } = args;
  return {
    product: {
      productName: input.productName,
      category: input.category || null,
      ingredientsOrFeaturesText: input.ingredientsOrFeaturesText || null,
      targetCustomer: input.targetCustomer || null,
    },
    images: imageManifest,
    extractedKeywords: extractedKeywords.map((k) => ({
      keyword: k.keyword,
      category: k.category,
      weight: k.weight,
      type: k.type,
    })),
    trendContext: {
      topTrends: trendContext.topTrends,
      overlapKeywords: trendContext.overlapKeywords,
      keywordStats: trendContext.keywordStats,
      windowDays: config.itemAnalysisTrendWindowDays,
    },
    draft,
  };
}

function buildGeminiPrompt(inputJson: string): string {
  return [
    "너는 Beauty Next Engine이다.",
    "목표: 입력(텍스트/키워드/트렌드)와 제공된 상품 이미지를 근거로, 마케팅팀이 바로 UI에 붙일 수 있는 '구체적이고 다채로운' 피드백 JSON을 생성한다.",
    "출력은 반드시 JSON 1개만. Markdown/설명/주석/코드펜스 금지.",
    "\n중요 규칙(환각 금지):",
    "- 이미지/텍스트에서 확인되지 않은 사실(임상/식약처/인증/특허/수치/원료함량)을 만들어내지 마라.",
    "- 확인 불가하면 문자열에 '확인 필요'라고 명시하라.",
    "- 의료적 치료/완치 표현 금지. '도움/완화/개선에 도움' 수준의 문장만.",
    "- 모든 문장은 자연스러운 한국어. 같은 표현 반복 금지.",
    "\n필수 출력 스키마(정확히 준수):",
    "{",
    '  "expectedUsp": { "full": string, "highlight": string },',
    '  "uspFramework": { "target": string, "problem": string, "solution": string, "proof": string },',
    '  "uspVariants": [ { "angle": string, "full": string, "highlight": string } ],',
    '  "detailPageFlow": [ string ],',
    '  "promoTone": {',
    '    "recommendedTone": string,',
    '    "reason": string,',
    '    "keywords": [ string ],',
    '    "sampleCopies": [ string ],',
    '    "do": [ string ],',
    '    "dont": [ string ]',
    '  },',
    '  "imageInsights": { "summary": string, "detectedText": [string], "detectedBadges": [string], "packagingTone": string, "confidence": number } | null,',
    '  "analysisBullets": [ { "severity": "red"|"yellow"|"green", "text": string } ],',
    '  "nextQuestions": [ string ]',
    "}",
    "\n콘텐츠 가이드:",
    "- expectedUsp.full: 1문장, A(타겟) + B(문제) + C(해결) + D(근거)를 포함. expectedUsp.highlight 문자열을 그대로 포함.",
    "- uspFramework: A/B/C/D를 각각 1문장 이내로 명료하게.",
    "- uspVariants: 3개 권장. 각 angle은 서로 다른 톤(예: 클리니컬/감성/가성비)으로, 동일한 사실을 다른 각도로 표현.",
    "- detailPageFlow: 6~9개 권장. '무엇을 어떤 순서로 보여줄지'를 바로 쓸 수 있게 한 줄씩.",
    "- promoTone: recommendedTone은 입력/패키지 톤에 맞게 선정하고, keywords는 실제로 쓸 수 있는 단어로.",
    "- imageInsights: 이미지가 없으면 null. 이미지가 있으면 보이는 텍스트/배지/패키지 톤만 적고, 자신감(confidence 0~100)을 숫자로.",
    "- analysisBullets: 4~8개 권장. 각 bullet은 '문제 + 개선 액션' 형태로.",
    "- nextQuestions: 3~7개 권장. 입력에서 빠진 정보를 채우는 질문으로, 제품 상황에 맞게 구체화.",
    "\n입력 데이터(JSON):",
    inputJson,
  ].join("\n");
}

function buildRepairPrompt(args: { rawOutput: string; errors: string[]; inputJson: string }): string {
  return [
    "너의 이전 출력이 JSON 스키마를 위반했다.",
    "아래 입력 데이터를 바탕으로, 오류를 반영해서 '오직 JSON'만 다시 출력하라.",
    "Markdown/설명/주석/코드펜스 금지.",
    "\n오류:",
    ...args.errors.map((e) => `- ${e}`),
    "\n이전 출력(참고용, 그대로 복붙 금지):",
    safeJsonExtract(args.rawOutput),
    "\n반드시 아래 스키마를 만족해야 한다:",
    "{",
    '  "expectedUsp": { "full": string, "highlight": string },',
    '  "uspFramework": { "target": string, "problem": string, "solution": string, "proof": string },',
    '  "uspVariants": [ { "angle": string, "full": string, "highlight": string } ],',
    '  "detailPageFlow": [ string ],',
    '  "promoTone": { "recommendedTone": string, "reason": string, "keywords": [string], "sampleCopies": [string], "do": [string], "dont": [string] },',
    '  "imageInsights": { "summary": string, "detectedText": [string], "detectedBadges": [string], "packagingTone": string, "confidence": number } | null,',
    '  "analysisBullets": [ { "severity": "red"|"yellow"|"green", "text": string } ],',
    '  "nextQuestions": [ string ]',
    "}",
    "\n입력 데이터(JSON):",
    args.inputJson,
  ].join("\n");
}

function zodErrorSummary(err: z.ZodError): string[] {
  const out: string[] = [];
  for (const issue of err.issues || []) {
    const path = issue.path?.length ? issue.path.join(".") : "(root)";
    out.push(`${path}: ${issue.message}`);
  }
  return out.slice(0, 12);
}

function normalizeGeminiModel(model: string): string {
  const m = trimOrEmpty(model);
  if (!m) return "gemini-2.5-flash";
  if (m.startsWith("models/")) return m;
  if (m.includes("/")) return m; // allow full paths
  return `models/${m}`;
}

async function geminiGenerateText(args: { prompt: string; images?: ItemImageInput[] }): Promise<string> {
  const apiKey = config.geminiApiKey;
  const base = trimOrEmpty(config.geminiApiBase) || "https://generativelanguage.googleapis.com";
  const model = normalizeGeminiModel(config.geminiModel);

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }

  const url = `${base.replace(/\/$/, "")}/v1beta/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.geminiTimeoutMs);

  const parts: any[] = [{ text: args.prompt }];
  for (const img of args.images || []) {
    const mimeType = trimOrEmpty(img.mimeType);
    const dataBase64 = trimOrEmpty(img.dataBase64);
    if (!mimeType.startsWith("image/") || !dataBase64) continue;
    parts.push({
      inline_data: {
        mime_type: mimeType,
        data: dataBase64,
      },
    });
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: config.geminiTemperature,
          topP: config.geminiTopP,
          maxOutputTokens: config.geminiMaxOutputTokens,
          // Keep this minimal to avoid API incompatibilities; schema enforcement happens server-side.
        },
      }),
    });

    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `Gemini HTTP ${res.status}`;
      throw new Error(msg);
    }

    const outParts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(outParts) && outParts.length) {
      return outParts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim();
    }

    const text = data?.candidates?.[0]?.output || data?.text;
    if (typeof text === "string" && text.trim()) return text.trim();

    throw new Error("Gemini returned empty output");
  } finally {
    clearTimeout(timeout);
  }
}

function validateNarrativeOrThrow(obj: any): GeminiNarrative {
  const parsed = GeminiNarrativeSchema.parse(obj);

  if (!parsed.expectedUsp.full.includes(parsed.expectedUsp.highlight)) {
    throw new z.ZodError([
      {
        code: z.ZodIssueCode.custom,
        message: "expectedUsp.full must contain expectedUsp.highlight as a substring",
        path: ["expectedUsp", "full"],
      },
    ]);
  }

  for (const [idx, v] of parsed.uspVariants.entries()) {
    if (!v.full.includes(v.highlight)) {
      throw new z.ZodError([
        {
          code: z.ZodIssueCode.custom,
          message: "uspVariants.full must contain uspVariants.highlight as a substring",
          path: ["uspVariants", idx, "full"],
        },
      ]);
    }
  }

  // De-dup next questions (keep order)
  parsed.nextQuestions = uniqKeepOrder(parsed.nextQuestions);
  return parsed;
}

async function generateNarrative(args: {
  input: ItemAnalyzeInput;
  imagesForModel: ItemImageInput[];
  extractedKeywords: ExtractedKeyword[];
  trendContext: TrendContext;
  draft: GeminiNarrative;
  imageManifest: { imageCount: number; imageNames: string[]; imageUrls: string[] };
}): Promise<{ narrative: GeminiNarrative; validationFailCount: number; raw?: string }> {
  const inputJson = stringifyCompact(
    buildPromptPayload({
      input: args.input,
      extractedKeywords: args.extractedKeywords,
      trendContext: args.trendContext,
      draft: args.draft,
      imageManifest: args.imageManifest,
    })
  );
  const basePrompt = buildGeminiPrompt(inputJson);

  // If no key, skip LLM and return deterministic draft.
  if (!config.geminiApiKey) {
    return {
      narrative: args.draft,
      validationFailCount: 0,
      raw: undefined,
    };
  }

  let validationFailCount = 0;
  let lastRaw = "";
  let lastErrors: string[] = [];

  const maxRepair = config.geminiMaxRepairAttempts;

  for (let attempt = 0; attempt <= maxRepair; attempt++) {
    const prompt =
      attempt === 0
        ? basePrompt
        : buildRepairPrompt({ rawOutput: lastRaw, errors: lastErrors, inputJson });
    let raw = "";
    try {
      raw = await geminiGenerateText({ prompt, images: args.imagesForModel });
    } catch (e1: any) {
      // One immediate retry (network/timeout are common in production).
      try {
        raw = await geminiGenerateText({ prompt, images: args.imagesForModel });
      } catch (e2: any) {
        validationFailCount += 1;
        const m1 = e1?.message ? String(e1.message) : "";
        const m2 = e2?.message ? String(e2.message) : "";
        lastErrors = [`Gemini API call failed${m2 || m1 ? `: ${m2 || m1}` : ""}`];
        lastRaw = "";
        break;
      }
    }
    lastRaw = raw;

    const jsonText = safeJsonExtract(raw);
    let obj: any;
    try {
      obj = JSON.parse(jsonText);
    } catch {
      validationFailCount += 1;
      lastErrors = ["Output is not valid JSON"];
      continue;
    }

    try {
      const narrative = validateNarrativeOrThrow(obj);
      return { narrative, validationFailCount, raw };
    } catch (e: any) {
      validationFailCount += 1;
      if (e instanceof z.ZodError) {
        lastErrors = zodErrorSummary(e);
      } else {
        lastErrors = ["Schema validation failed"];
      }
      continue;
    }
  }

  // Fallback if repeatedly invalid.
  return {
    narrative: args.draft,
    validationFailCount,
    raw: lastRaw,
  };
}

export async function analyzeItem(args: { userId: string; input: ItemAnalyzeInput }): Promise<ItemAnalysisResponse> {
  const promptVersion = config.itemAnalysisPromptVersion;

  const MAX_INLINE_IMAGES = 6;
  const MAX_REMOTE_IMAGES = 6;
  const MAX_REMOTE_IMAGE_BYTES = 3 * 1024 * 1024; // 3MB per image (MVP)

  const normalizedInput: ItemAnalyzeInput = {
    productName: trimOrEmpty(args.input.productName),
    category: trimOrEmpty(args.input.category) || null,
    ingredientsOrFeaturesText: trimOrEmpty(args.input.ingredientsOrFeaturesText) || null,
    targetCustomer: trimOrEmpty(args.input.targetCustomer) || null,
    imageUrls: Array.isArray(args.input.imageUrls) ? args.input.imageUrls.filter(Boolean).slice(0, MAX_REMOTE_IMAGES) : [],
    images: Array.isArray(args.input.images)
      ? args.input.images
          .filter(Boolean)
          .map((img: any) => ({
            mimeType: trimOrEmpty(img?.mimeType),
            dataBase64: trimOrEmpty(img?.dataBase64),
            name: trimOrEmpty(img?.name) || null,
          }))
          .filter((img: any) => img.mimeType && img.dataBase64)
          .slice(0, MAX_INLINE_IMAGES)
      : [],
  };

  // Store a sanitized input snapshot for history/re-run UX.
  // NOTE: we intentionally exclude base64 blobs to keep DB size reasonable.
  const storedInput = {
    productName: normalizedInput.productName,
    category: normalizedInput.category,
    ingredientsOrFeaturesText: normalizedInput.ingredientsOrFeaturesText,
    targetCustomer: normalizedInput.targetCustomer,
    imageUrls: normalizedInput.imageUrls,
    images: (normalizedInput.images || []).map((img) => ({
      mimeType: img.mimeType,
      name: img.name || null,
    })),
  };

  // Cache key: avoid storing huge base64 blobs in the hash payload.
  const imageFingerprints = (normalizedInput.images || []).map((img) => ({
    mimeType: img.mimeType,
    sha1: sha1(img.dataBase64),
  }));

  const hashPayload = {
    productName: normalizedInput.productName,
    category: normalizedInput.category,
    ingredientsOrFeaturesText: normalizedInput.ingredientsOrFeaturesText,
    targetCustomer: normalizedInput.targetCustomer,
    imageUrls: normalizedInput.imageUrls,
    images: imageFingerprints,
    promptVersion,
  };
  const inputHash = sha1(JSON.stringify(hashPayload));

  // DB cache (per-user)
  const cached = await prisma.itemAnalysis.findUnique({
    where: { userId_inputHash: { userId: args.userId, inputHash } },
  });
  if (cached?.result) {
    // Backfill input snapshot for legacy rows that were created before input persistence.
    if (!cached.input) {
      prisma.itemAnalysis
        .update({ where: { id: cached.id }, data: { input: storedInput } })
        .catch(() => {
          /* best-effort */
        });
    }
    return cached.result as any;
  }

  const startedAt = Date.now();

  const extractedKeywords = extractKeywordsForContent({
    title: normalizedInput.productName,
    contentText: `${normalizedInput.ingredientsOrFeaturesText || ""}\n${normalizedInput.targetCustomer || ""}`.trim(),
    maxKeywords: 30,
  });

  const trendContext = await buildTrendContext(extractedKeywords);

  const scores = computeScores({
    input: normalizedInput,
    extractedKeywords,
    overlapKeywords: trendContext.overlapKeywords,
  });

  // Deterministic draft (also used as fallback)
  const draft = buildDeterministicNarrative({
    input: normalizedInput,
    extractedKeywords,
    overlapKeywords: trendContext.overlapKeywords,
  });

  const imageNames = [
    ...(normalizedInput.images || []).map((x) => trimOrEmpty(x.name) || "upload"),
    ...(normalizedInput.imageUrls || []).map((u) => {
      try {
        const url = new URL(u);
        return url.pathname.split("/").filter(Boolean).pop() || "remote-image";
      } catch {
        return "remote-image";
      }
    }),
  ];

  const imageManifest = {
    // The model can only see up to MAX_INLINE_IMAGES images. Keep the manifest consistent.
    imageCount: Math.min(MAX_INLINE_IMAGES, imageNames.length),
    imageNames: imageNames.slice(0, MAX_INLINE_IMAGES),
    imageUrls: (normalizedInput.imageUrls || []).slice(0, MAX_REMOTE_IMAGES),
  };

  // Resolve images for multimodal generation (inline uploads + fetched URLs)
  const imagesForModel: ItemImageInput[] = [...(normalizedInput.images || [])].slice(0, MAX_INLINE_IMAGES);

  async function fetchImageAsBase64(url: string): Promise<ItemImageInput | null> {
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(8000, config.geminiTimeoutMs));

      try {
        const res = await fetch(url, { method: "GET", signal: controller.signal });
        if (!res.ok) return null;
        const ct = (res.headers.get("content-type") || "").split(";")[0].trim();
        if (!ct.startsWith("image/")) return null;
        const ab = await res.arrayBuffer();
        if (ab.byteLength > MAX_REMOTE_IMAGE_BYTES) return null;
        return {
          mimeType: ct,
          dataBase64: Buffer.from(ab).toString("base64"),
          name: u.pathname.split("/").filter(Boolean).pop() || "remote-image",
        };
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      return null;
    }
  }

  if (config.geminiApiKey) {
    const remaining = Math.max(0, MAX_INLINE_IMAGES - imagesForModel.length);
    if (remaining > 0 && Array.isArray(normalizedInput.imageUrls)) {
      for (const url of normalizedInput.imageUrls.slice(0, remaining)) {
        const img = await fetchImageAsBase64(url);
        if (img) imagesForModel.push(img);
      }
    }
  }

  const { narrative, validationFailCount } = await generateNarrative({
    input: normalizedInput,
    imagesForModel,
    extractedKeywords,
    trendContext,
    draft,
    imageManifest,
  });

  const response: ItemAnalysisResponse = {
    version: VERSION,
    scores,
    expectedUsp: narrative.expectedUsp,
    uspFramework: narrative.uspFramework,
    uspVariants: narrative.uspVariants,
    detailPageFlow: narrative.detailPageFlow,
    promoTone: narrative.promoTone,
    imageInsights: narrative.imageInsights ?? null,
    analysisBullets: narrative.analysisBullets,
    nextQuestions: narrative.nextQuestions,
    meta: {
      trendContextUsed: trendContext.trendContextUsed,
      inputHash: `sha1:${inputHash}`,
      model: config.geminiModel,
      promptVersion,
    },
  };

  const latencyMs = Date.now() - startedAt;

  await prisma.itemAnalysis
    .create({
      data: {
        userId: args.userId,
        inputHash,
        promptVersion,
        model: config.geminiModel,
        input: storedInput as any,
        result: response as any,
        validationFailCount,
        latencyMs,
      },
    })
    .catch((e) => {
      // Cache write failure should not fail the request.
      console.error("[itemAnalysis] failed to persist cache", e);
    });

  return response;
}
