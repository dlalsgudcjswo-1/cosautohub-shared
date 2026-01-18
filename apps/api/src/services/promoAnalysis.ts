import { z } from "zod";
import { prisma } from "../prisma";
import { sha1 } from "../utils/sha1";
import { config } from "../env";
import { extractKeywordsForContent } from "./keywords";

// -----------------------------------------------------------------------------
// Promo post analysis (v1)
// - token-minimized: Gemini outputs only tiny JSON (severity, sns core, tags, issue code, copy)
// - all long UI explanations are server-side templates (0 token)
// - analysis cached per (userId, inputHash)
// -----------------------------------------------------------------------------

export const VERSION = "promo_analysis.v1" as const;

export type PromoAnalysisScope = "SINGLE" | "ALL";

export type PromoAnalysisResponse = {
  version: typeof VERSION;
  scope: PromoAnalysisScope;
  emphasisTags: string[]; // 2~4, first tag is highlighted in UI
  consistency: {
    severity: "red" | "yellow" | "green";
    detailCore: string;
    snsCore: string;
    issueCode: "M0" | "M1" | "M2" | "M3";
    description: string; // expanded by server template
  };
  recommend: {
    guide: string; // expanded by server template
    copy: string; // LLM generated
    alternatives: string[]; // LLM generated (0~1)
  };
  meta: {
    inputHash: string;
    model: string;
    promptVersion: string;
    detailAnchorSource: "item" | "detail" | "profile" | "default";
    detailAnchorQuality: "high" | "medium" | "low";
    postCount?: number;
    analyzedCount?: number;
  };
};

// --------------------
// LLM minimal schema
// --------------------

const LlmSevSchema = z.enum(["g", "y", "r"]);
const LlmIssueSchema = z.enum(["M0", "M1", "M2", "M3"]);

const LlmOutputSchema = z
  .object({
    s: LlmSevSchema,
    k: z.string().trim().min(1).max(10),
    t: z.array(z.string().trim().min(1).max(16)).min(2).max(4),
    ic: LlmIssueSchema,
    c: z.array(z.string().trim().min(1).max(70)).min(1).max(2),
  })
  .strict();

type LlmOutput = z.infer<typeof LlmOutputSchema>;

// --------------------
// Helpers
// --------------------

function trimOrEmpty(v: any): string {
  return String(v ?? "").trim();
}

function safeArrayOfStrings(v: any): string[] {
  if (!Array.isArray(v)) return [];
  return v.map(trimOrEmpty).filter(Boolean);
}

function uniqKeepOrder(arr: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of arr) {
    const k = trimOrEmpty(s);
    if (!k) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

function mapSev(s: z.infer<typeof LlmSevSchema>): "red" | "yellow" | "green" {
  if (s === "r") return "red";
  if (s === "y") return "yellow";
  return "green";
}

function safeJsonExtract(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return s;

  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) return fenceMatch[1].trim();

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
  if (m.includes("/")) return m;
  return `models/${m}`;
}

async function geminiGenerateText(args: { prompt: string; maxOutputTokens?: number }): Promise<string> {
  const apiKey = config.geminiApiKey;
  const base = trimOrEmpty(config.geminiApiBase) || "https://generativelanguage.googleapis.com";
  const model = normalizeGeminiModel(config.geminiModel);

  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

  const url = `${base.replace(/\/$/, "")}/v1beta/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.geminiTimeoutMs);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: args.prompt }] }],
        generationConfig: {
          temperature: config.geminiTemperature,
          topP: config.geminiTopP,
          maxOutputTokens: Math.max(256, Math.min(512, args.maxOutputTokens ?? 384)),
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

function normalizePlatformForPrompt(platform: string): string {
  const p = trimOrEmpty(platform).toUpperCase();
  if (p === "X" || p === "TWITTER") return "X";
  if (p === "INSTAGRAM") return "INSTAGRAM";
  if (p === "YOUTUBE") return "YOUTUBE";
  if (p === "BLOG") return "BLOG";
  return "OTHER";
}

function condensePostText(text: string, maxChars: number): string {
  const normalized = trimOrEmpty(text).replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.slice(0, Math.max(1, maxChars));
}

// --------------------
// Detail anchor (server-side, 0 token)
// --------------------

type DetailAnchor = {
  detailKey: string;
  detailKeywords: string[];
  source: "item" | "detail" | "profile" | "default";
  quality: "high" | "medium" | "low";
};

function pickDomainCoreFromText(text: string): { core: string; keywords: string[] } | null {
  const t = trimOrEmpty(text);
  if (!t) return null;

  // Small, deterministic domain cores.
  const RULES: Array<{ core: string; terms: string[]; keywords?: string[] }> = [
    { core: "장벽 강화", terms: ["피부장벽", "장벽", "장벽강화", "장벽 케어"], keywords: ["장벽", "세라마이드", "판테놀"] },
    { core: "보습", terms: ["보습", "수분", "촉촉", "속건조", "히알"], keywords: ["보습", "수분", "히알루론산"] },
    { core: "진정", terms: ["진정", "민감", "저자극", "홍조", "자극"], keywords: ["진정", "민감", "시카"] },
    { core: "탄력", terms: ["탄력", "주름", "리프팅", "콜라겐", "펩타이드"], keywords: ["탄력", "주름", "펩타이드"] },
    { core: "미백", terms: ["미백", "톤", "잡티", "기미", "멜라"], keywords: ["미백", "톤", "나이아신아마이드"] },
    { core: "트러블", terms: ["트러블", "여드름", "피지", "모공", "각질"], keywords: ["트러블", "모공", "BHA"] },
  ];

  const lower = t.toLowerCase();
  let best: { core: string; score: number; keywords: string[] } | null = null;

  for (const r of RULES) {
    let score = 0;
    for (const term of r.terms) {
      const termLower = term.toLowerCase();
      if (!termLower) continue;
      // occurrence count (simple)
      let idx = 0;
      while (true) {
        const next = lower.indexOf(termLower, idx);
        if (next === -1) break;
        score += 1;
        idx = next + termLower.length;
        if (idx >= lower.length) break;
      }
    }
    if (score <= 0) continue;
    const keywords = uniqKeepOrder([...(r.keywords || []), r.core]).slice(0, 3);
    if (!best || score > best.score) best = { core: r.core, score, keywords };
  }

  if (!best) return null;
  return { core: best.core, keywords: best.keywords };
}

async function deriveDetailAnchor(userId: string): Promise<DetailAnchor> {
  // 1) Latest ItemAnalysis
  try {
    const row = await prisma.itemAnalysis.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { result: true },
    });

    const r: any = row?.result;
    const highlight = trimOrEmpty(r?.expectedUsp?.highlight);
    const solution = trimOrEmpty(r?.uspFramework?.solution);
    const full = trimOrEmpty(r?.expectedUsp?.full);

    const detailKeyRaw = highlight || solution || full;
    const detailKey = detailKeyRaw ? detailKeyRaw.slice(0, 24) : "";

    if (detailKey) {
      const extracted = extractKeywordsForContent({
        title: "",
        contentText: `${detailKey}\n${solution}\n${full}`.trim(),
        maxKeywords: 12,
      })
        .map((k) => trimOrEmpty(k.keyword))
        .filter(Boolean);

      const keywords = uniqKeepOrder([detailKey, ...extracted]).slice(0, 3);
      return { detailKey, detailKeywords: keywords, source: "item", quality: "high" };
    }
  } catch (e) {
    console.error("[promoAnalysis] failed to read ItemAnalysis", e);
  }

  // 2) Latest DetailPageAnalysis (use condensedText if present)
  try {
    const row = await prisma.detailPageAnalysis.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { input: true },
    });

    const input: any = row?.input || {};
    const condensedText = trimOrEmpty(input?.condensedText || input?.text || "");

    const fromRules = pickDomainCoreFromText(condensedText);
    if (fromRules) {
      return {
        detailKey: fromRules.core,
        detailKeywords: uniqKeepOrder([fromRules.core, ...fromRules.keywords]).slice(0, 3),
        source: "detail",
        quality: "medium",
      };
    }

    if (condensedText) {
      const extracted = extractKeywordsForContent({ title: "", contentText: condensedText, maxKeywords: 12 })
        .map((k) => trimOrEmpty(k.keyword))
        .filter(Boolean);
      const first = extracted[0];
      if (first) {
        return {
          detailKey: first.slice(0, 24),
          detailKeywords: uniqKeepOrder([first, ...extracted]).slice(0, 3),
          source: "detail",
          quality: "medium",
        };
      }
    }
  } catch (e) {
    console.error("[promoAnalysis] failed to read DetailPageAnalysis", e);
  }

  // 3) UserProfile fallback
  try {
    const p = await prisma.userProfile.findUnique({
      where: { userId },
      select: { productFeatures: true, productName: true, targetIssues: true },
    });

    const features = trimOrEmpty(p?.productFeatures);
    const name = trimOrEmpty(p?.productName);
    const issues = safeArrayOfStrings(p?.targetIssues);

    const combined = [name, features, issues.join(" ")].filter(Boolean).join("\n");

    const fromRules = pickDomainCoreFromText(combined);
    if (fromRules) {
      return {
        detailKey: fromRules.core,
        detailKeywords: uniqKeepOrder([fromRules.core, ...fromRules.keywords]).slice(0, 3),
        source: "profile",
        quality: "low",
      };
    }

    const extracted = extractKeywordsForContent({ title: name, contentText: combined, maxKeywords: 12 })
      .map((k) => trimOrEmpty(k.keyword))
      .filter(Boolean);

    const first = extracted[0];
    if (first) {
      return {
        detailKey: first.slice(0, 24),
        detailKeywords: uniqKeepOrder([first, ...extracted]).slice(0, 3),
        source: "profile",
        quality: "low",
      };
    }
  } catch (e) {
    console.error("[promoAnalysis] failed to read UserProfile", e);
  }

  // 4) Default (quality low)
  return {
    detailKey: "보습",
    detailKeywords: ["보습", "수분", "속건조"].slice(0, 3),
    source: "default",
    quality: "low",
  };
}

// --------------------
// Templates (0 token)
// --------------------

type IssueTemplate = {
  description: (args: { detailKey: string; snsKey: string }) => string;
  guide: (args: { detailKey: string; snsKey: string }) => string;
};

const ISSUE_TEMPLATES: Record<z.infer<typeof LlmIssueSchema>, IssueTemplate[]> = {
  M0: [
    {
      description: ({ detailKey, snsKey }) =>
        `상세페이지의 ‘${detailKey}’ 포인트가 SNS에서도 자연스럽게 이어져요. ‘${snsKey}’ 강조가 구매 설득으로 연결됩니다.`,
      guide: ({ detailKey }) => `현재 톤을 유지하되, 본문/해시태그에 ‘${detailKey}’를 1회 더 고정하면 더 좋아요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `SNS에서 말하는 ‘${snsKey}’가 상세페이지의 ‘${detailKey}’와 같은 방향이라 클릭 후 기대가 유지됩니다.`,
      guide: ({ detailKey }) => `첫 문장 또는 CTA에 ‘${detailKey}’를 짧게 한 번 더 넣어 일관성을 굳히세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `홍보 메시지(‘${snsKey}’)와 상세 메시지(‘${detailKey}’)가 잘 맞습니다. 전환 흐름이 끊기지 않아요.`,
      guide: ({ detailKey }) => `지금 구성 그대로 OK. ‘${detailKey}’을 대표 키워드로 계속 반복하세요.`,
    },
  ],
  M1: [
    {
      description: ({ detailKey, snsKey }) =>
        `상세페이지에서는 ‘${detailKey}’을 강조하지만, SNS는 ‘${snsKey}’만 이야기하고 있어요.\n\n고객이 상세페이지에 들어왔을 때 “내가 보려던 제품이 맞나?” 하고 이탈할 수 있어요.`,
      guide: ({ detailKey, snsKey }) =>
        `‘${snsKey}’을 유지하되, ‘${detailKey}’ 키워드를 첫 문장 또는 CTA에 자연스럽게 연결하세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `상세 핵심은 ‘${detailKey}’인데, 게시글은 ‘${snsKey}’만 남아 메시지 축이 빠졌어요.\n\n클릭 후 기대가 어긋나면 구매 전환이 흔들릴 수 있습니다.`,
      guide: ({ detailKey, snsKey }) =>
        `지금 톤(‘${snsKey}’)은 살리고, ‘${detailKey}’을 “왜 그런지” 근거 문장으로 1줄 추가해보세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `SNS가 ‘${snsKey}’ 위주라 상세페이지의 ‘${detailKey}’ 신호가 보이지 않습니다.\n\n상세로 넘어가는 순간 설득 포인트가 바뀌어 이탈할 수 있어요.`,
      guide: ({ detailKey, snsKey }) =>
        `해시태그/첫 문장에 ‘${detailKey}’를 넣고, ‘${snsKey}’와 같이 말해 주세요(둘 다 유지).`,
    },
  ],
  M2: [
    {
      description: ({ detailKey, snsKey }) =>
        `게시글에 ‘${detailKey}’ 언급은 있지만, 중심은 ‘${snsKey}’로 더 크게 기울어 있어요.\n\n상세페이지 메시지와 온도가 달라져 설득이 약해질 수 있습니다.`,
      guide: ({ detailKey, snsKey }) =>
        `메인 포인트(‘${snsKey}’)를 유지하면서 ‘${detailKey}’을 “그래서 {snsKey}이 된다” 근거로 붙이세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `‘${snsKey}’가 주제고 ‘${detailKey}’은 스쳐 지나가요.\n\n고객은 상세페이지에서 다른 제품처럼 느낄 수 있어요.`,
      guide: ({ detailKey }) => `본문 상단 2~3줄 안에 ‘${detailKey}’을 1회 넣어 핵심을 끌어올려보세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `홍보 콘텐츠는 ‘${snsKey}’ 중심이라 ‘${detailKey}’이 약하게만 전달됩니다.\n\n클릭 후 메시지 연결이 느슨해질 수 있어요.`,
      guide: ({ detailKey, snsKey }) => `‘${snsKey}’ 뒤에 바로 ‘${detailKey}’을 붙여 한 문장으로 고정하세요.`,
    },
  ],
  M3: [
    {
      description: ({ detailKey, snsKey }) =>
        `SNS는 ‘${snsKey}’ 각(가성비/향/패키지 등)으로 전환되어, 상세페이지의 ‘${detailKey}’와 결이 많이 달라요.\n\n혜택 기대가 어긋나면 댓글/DM은 늘어도 구매 전환이 떨어질 수 있어요.`,
      guide: ({ detailKey, snsKey }) => `각(‘${snsKey}’)을 유지하더라도 ‘${detailKey}’을 “제품 정체성”으로 1문장 고정하세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `게시글이 ‘${snsKey}’ 중심으로 흘러 상세페이지 핵심(‘${detailKey}’)이 거의 보이지 않아요.\n\n클릭 후 설득 포인트가 바뀌면 이탈이 커질 수 있습니다.`,
      guide: ({ detailKey }) => `첫 문장에 ‘${detailKey}’을 넣고, 나머지는 자유롭게(가성비/후기/향 등) 확장하세요.`,
    },
    {
      description: ({ detailKey, snsKey }) =>
        `홍보 메시지의 중심이 ‘${snsKey}’라 상세페이지의 ‘${detailKey}’과 연결이 끊겨요.\n\n메시지 단절은 전환을 가장 먼저 깎습니다.`,
      guide: ({ detailKey, snsKey }) => `‘${snsKey}’을 말하더라도 마지막 문장에서 ‘${detailKey}’로 다시 수렴시키세요.`,
    },
  ],
};

function pickTemplateVariant(seed: string, ic: z.infer<typeof LlmIssueSchema>): IssueTemplate {
  const templates = ISSUE_TEMPLATES[ic] || ISSUE_TEMPLATES.M1;
  const h = sha1(seed);
  const n = parseInt(h.slice(0, 8), 16);
  const idx = Number.isFinite(n) ? n % templates.length : 0;
  return templates[idx] || templates[0];
}

// --------------------
// Prompt
// --------------------

function buildLitePrompt(args: {
  detailKey: string;
  detailKeywords: string[];
  platform: string;
  caption: string;
  hashtags: string[];
}): string {
  const detailKeyWord = trimOrEmpty(args.detailKeywords?.[0] || args.detailKey);

  // Hard caps for token control.
  const caption = condensePostText(args.caption, 400);
  const hashtags = uniqKeepOrder(args.hashtags).slice(0, 10);

  return [
    "너는 SNS 홍보문구가 상세페이지 메시지와 일치하는지 점검한다.",
    "JSON만 출력. 스키마:",
    '{"s":"g|y|r","k":str,"t":[str],"ic":"M0|M1|M2|M3","c":[str,str]}',
    "규칙:",
    "- JSON 외 출력 금지.",
    "- k는 SNS가 강조하는 핵심 1개(10자 이내).",
    "- t는 2~4개 태그(각 16자 이내). 첫 번째 태그가 강조 태그.",
    `- c[0], c[1]은 70자 이내. 원문 톤/플랫폼 말투를 유지하되 반드시 ‘${detailKeyWord}’를 자연스럽게 포함.`,
    "- 과장/치료/완치 표현 금지. 한국어.",
    "입력:",
    `- 상세페이지 핵심: ${trimOrEmpty(args.detailKey)}`,
    `- 상세 키워드: ${uniqKeepOrder(args.detailKeywords).slice(0, 3).join(", ") || "(없음)"}`,
    `- 플랫폼: ${normalizePlatformForPrompt(args.platform)}`,
    `- 게시글: ${caption || "(없음)"}`,
    `- 해시태그: ${hashtags.length ? hashtags.join(" ") : "(없음)"}`,
  ].join("\n");
}

function buildRepairPrompt(args: { rawOutput: string; errors: string[]; basePrompt: string }): string {
  return [
    "너의 이전 출력이 JSON 스키마를 위반했다.",
    "오직 JSON만 다시 출력. Markdown/설명/주석/코드펜스 금지.",
    "오류:",
    ...args.errors.map((e) => `- ${e}`),
    "이전 출력(참고용, 그대로 복붙 금지):",
    safeJsonExtract(args.rawOutput),
    "원래 프롬프트(재확인):",
    args.basePrompt,
  ].join("\n");
}

// --------------------
// Deterministic fallback (no GEMINI key)
// --------------------

function deriveDeterministicDraft(args: {
  detailKey: string;
  detailKeywords: string[];
  platform: string;
  caption: string;
  hashtags: string[];
}): LlmOutput {
  const caption = trimOrEmpty(args.caption);
  const hashtags = uniqKeepOrder(args.hashtags);
  const combined = `${caption}\n${hashtags.join(" ")}`.trim();

  const extracted = extractKeywordsForContent({ title: "", contentText: combined, maxKeywords: 12 }).map((k) => k.keyword);
  const candidates = uniqKeepOrder([...hashtags, ...extracted].map(trimOrEmpty).filter(Boolean));

  // Core SNS keyword
  let snsKey = candidates[0] || "보습";
  snsKey = snsKey.slice(0, 10);

  // Tags (prefer a couple stable ones)
  const tags: string[] = [];
  const lower = combined.toLowerCase();

  const pushTag = (tag: string) => {
    const t = trimOrEmpty(tag).slice(0, 16);
    if (!t) return;
    if (tags.includes(t)) return;
    tags.push(t);
  };

  if (/(보습|수분|촉촉|속건조|히알)/i.test(lower)) {
    pushTag("보습 집중케어");
    if (snsKey === candidates[0]) snsKey = "보습";
  }
  if (/(장벽|세라마이드|판테놀|피부장벽)/i.test(lower)) pushTag("장벽 강화");
  if (/(진정|민감|저자극|홍조|시카)/i.test(lower)) pushTag("민감 진정");
  if (/(가성비|가격|쿠폰|할인|특가)/i.test(lower)) pushTag("가성비 추천");
  if (/(겨울|환절기|건조)/i.test(lower)) pushTag("겨울철 필수템");

  for (const c of candidates) {
    if (tags.length >= 4) break;
    const v = trimOrEmpty(c);
    if (!v) continue;
    // Skip very short noise
    if (v.length <= 1) continue;
    pushTag(v);
  }

  while (tags.length < 2) pushTag(tags.length ? "추천템" : "내돈내산");

  // Issue code (very rough but deterministic)
  const detailWord = trimOrEmpty(args.detailKeywords?.[0] || args.detailKey);
  const hasDetail = detailWord ? lower.includes(detailWord.toLowerCase()) : false;

  let ic: z.infer<typeof LlmIssueSchema> = "M1";
  let s: z.infer<typeof LlmSevSchema> = "y";

  const isAngleSwitch = /(가성비|가격|쿠폰|향|패키지|용기|디자인|배송)/i.test(lower);

  if (hasDetail) {
    ic = "M0";
    s = "g";
  } else if (isAngleSwitch) {
    ic = "M3";
    s = "r";
  } else {
    ic = "M1";
    s = "y";
  }

  const copy0 = `‘${snsKey}’만 말하지 말고, ‘${detailWord || args.detailKey}’까지 같이 연결해보세요.`.slice(0, 70);
  const copy1 = `촉촉함은 기본! ‘${detailWord || args.detailKey}’까지 챙기는 루틴으로 바꿔보세요.`.slice(0, 70);

  return {
    s,
    k: snsKey,
    t: tags.slice(0, 4),
    ic,
    c: [copy0, copy1].slice(0, 2),
  };
}

async function generateWithRepair(args: {
  basePrompt: string;
  draft: LlmOutput;
}): Promise<{ out: LlmOutput; validationFailCount: number; raw?: string }> {
  if (!config.geminiApiKey) {
    return { out: args.draft, validationFailCount: 0, raw: undefined };
  }

  let validationFailCount = 0;
  let lastRaw = "";
  let lastErrors: string[] = [];

  const maxRepair = config.geminiMaxRepairAttempts;

  for (let attempt = 0; attempt <= maxRepair; attempt++) {
    const prompt =
      attempt === 0 ? args.basePrompt : buildRepairPrompt({ rawOutput: lastRaw, errors: lastErrors, basePrompt: args.basePrompt });

    let raw = "";
    try {
      raw = await geminiGenerateText({ prompt, maxOutputTokens: 384 });
    } catch (e1: any) {
      // One immediate retry
      try {
        raw = await geminiGenerateText({ prompt, maxOutputTokens: 384 });
      } catch (e2: any) {
        validationFailCount += 1;
        lastErrors = [String(e2?.message || e1?.message || "Gemini API call failed")];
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
      const parsed = LlmOutputSchema.parse(obj);

      // Normalize array lengths.
      parsed.t = uniqKeepOrder((parsed.t || []).map(trimOrEmpty).filter(Boolean)).slice(0, 4);
      while (parsed.t.length < 2) parsed.t.push(parsed.t[0] || "추천템");

      parsed.c = uniqKeepOrder((parsed.c || []).map(trimOrEmpty).filter(Boolean)).slice(0, 2);
      if (parsed.c.length === 1) parsed.c.push(parsed.c[0]);

      parsed.k = trimOrEmpty(parsed.k).slice(0, 10) || "보습";

      return { out: parsed, validationFailCount, raw };
    } catch (e: any) {
      validationFailCount += 1;
      if (e instanceof z.ZodError) lastErrors = zodErrorSummary(e);
      else lastErrors = ["Schema validation failed"];
      continue;
    }
  }

  return { out: args.draft, validationFailCount, raw: lastRaw };
}

function expandToUi(args: {
  scope: PromoAnalysisScope;
  llm: LlmOutput;
  detailKey: string;
  detailAnchor: DetailAnchor;
  templateSeed: string;
  inputHash: string;
  promptVersion: string;
  model: string;
  postCount?: number;
  analyzedCount?: number;
}): PromoAnalysisResponse {
  const detailKey = trimOrEmpty(args.detailKey) || "(상세 핵심 없음)";
  const snsKey = trimOrEmpty(args.llm.k) || "";

  const template = pickTemplateVariant(args.templateSeed, args.llm.ic);
  const description = template.description({ detailKey, snsKey });
  const guide = template.guide({ detailKey, snsKey });

  const emphasisTags = uniqKeepOrder((args.llm.t || []).map(trimOrEmpty).filter(Boolean)).slice(0, 4);

  const copy = trimOrEmpty(args.llm.c?.[0]) || "";
  const alt = trimOrEmpty(args.llm.c?.[1]) || "";

  return {
    version: VERSION,
    scope: args.scope,
    emphasisTags: emphasisTags.length ? emphasisTags : [snsKey || "보습", "추천템"].slice(0, 2),
    consistency: {
      severity: mapSev(args.llm.s),
      detailCore: detailKey,
      snsCore: snsKey,
      issueCode: args.llm.ic,
      description,
    },
    recommend: {
      guide,
      copy,
      alternatives: alt && alt !== copy ? [alt] : [],
    },
    meta: {
      inputHash: `sha1:${args.inputHash}`,
      model: args.model,
      promptVersion: args.promptVersion,
      detailAnchorSource: args.detailAnchor.source,
      detailAnchorQuality: args.detailAnchor.quality,
      ...(args.scope === "ALL"
        ? {
            postCount: args.postCount ?? 0,
            analyzedCount: args.analyzedCount ?? 0,
          }
        : {}),
    },
  };
}

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

export async function analyzePromoPost(args: {
  userId: string;
  postId: string;
}): Promise<PromoAnalysisResponse> {
  const promptVersion = config.promoAnalysisPromptVersion;

  const post = await prisma.promoPost.findFirst({
    where: { id: args.postId, userId: args.userId },
    select: {
      id: true,
      platform: true,
      contentText: true,
      hashtags: true,
      imageUrls: true,
      metrics: true,
      postedAt: true,
      url: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!post) throw new Error("Promo post not found");

  const anchor = await deriveDetailAnchor(args.userId);

  const hashtags = safeArrayOfStrings(post.hashtags);
  const caption = trimOrEmpty(post.contentText);

  const captionCondensed = condensePostText(caption, 400);
  const hashtagsCondensed = uniqKeepOrder(hashtags).slice(0, 10);

  const hashPayload = {
    postId: post.id,
    platform: String(post.platform),
    caption: captionCondensed,
    hashtags: hashtagsCondensed,
    detailKey: anchor.detailKey,
    detailKeywords: anchor.detailKeywords,
    promptVersion,
  };
  const inputHash = sha1(JSON.stringify(hashPayload));

  const cached = await prisma.promoPostAnalysis.findUnique({
    where: { userId_inputHash: { userId: args.userId, inputHash } },
  });
  if (cached?.result) {
    return cached.result as any;
  }

  const startedAt = Date.now();

  const basePrompt = buildLitePrompt({
    detailKey: anchor.detailKey,
    detailKeywords: anchor.detailKeywords,
    platform: String(post.platform),
    caption: captionCondensed,
    hashtags: hashtagsCondensed,
  });

  const draft = deriveDeterministicDraft({
    detailKey: anchor.detailKey,
    detailKeywords: anchor.detailKeywords,
    platform: String(post.platform),
    caption: captionCondensed,
    hashtags: hashtagsCondensed,
  });

  const { out: llm, validationFailCount } = await generateWithRepair({ basePrompt, draft });

  const response = expandToUi({
    scope: "SINGLE",
    llm,
    detailKey: anchor.detailKey,
    detailAnchor: anchor,
    templateSeed: post.id,
    inputHash,
    promptVersion,
    model: config.geminiModel,
  });

  const latencyMs = Date.now() - startedAt;

  const storedInput = {
    postId: post.id,
    platform: String(post.platform),
    postedAt: post.postedAt ? post.postedAt.toISOString() : null,
    url: post.url || null,
    caption: captionCondensed,
    hashtags: hashtagsCondensed,
    detailKey: anchor.detailKey,
    detailKeywords: anchor.detailKeywords,
  };

  await prisma.promoPostAnalysis
    .create({
      data: {
        userId: args.userId,
        postId: post.id,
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
      console.error("[promoAnalysis] failed to persist cache", e);
    });

  return response;
}

export async function getLatestPromoPostAnalysis(args: {
  userId: string;
  postId: string;
}): Promise<PromoAnalysisResponse | null> {
  const row = await prisma.promoPostAnalysis.findFirst({
    where: { userId: args.userId, postId: args.postId },
    orderBy: { createdAt: "desc" },
    select: { result: true },
  });

  if (!row?.result) return null;
  return row.result as any;
}

export async function aggregatePromoAnalysis(args: {
  userId: string;
  platform?: string | null;
}): Promise<PromoAnalysisResponse> {
  const platform = trimOrEmpty(args.platform || "").toUpperCase();
  const wherePlatform = platform && platform !== "ALL" ? platform : undefined;

  const posts = await prisma.promoPost.findMany({
    where: {
      userId: args.userId,
      ...(wherePlatform ? { platform: wherePlatform as any } : {}),
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

  const postIds = posts.map((p) => p.id);
  const postCount = postIds.length;

  const anchor = await deriveDetailAnchor(args.userId);

  if (!postIds.length) {
    // Empty state (0 token)
    const draft: LlmOutput = {
      s: "g",
      k: "",
      t: ["등록 필요", "샘플"],
      ic: "M1",
      c: ["게시물을 등록하면 분석이 가능합니다.", ""].filter(Boolean) as any,
    };

    return expandToUi({
      scope: "ALL",
      llm: draft,
      detailKey: anchor.detailKey,
      detailAnchor: anchor,
      templateSeed: `${args.userId}:aggregate:empty`,
      inputHash: sha1(JSON.stringify({ userId: args.userId, platform: wherePlatform || "ALL", promptVersion: config.promoAnalysisPromptVersion })),
      promptVersion: config.promoAnalysisPromptVersion,
      model: config.geminiModel,
      postCount,
      analyzedCount: 0,
    });
  }

  const rows = await prisma.promoPostAnalysis.findMany({
    where: { userId: args.userId, postId: { in: postIds } },
    orderBy: { createdAt: "desc" },
    select: { postId: true, createdAt: true, result: true },
  });

  // Pick latest analysis per postId.
  const latestByPost = new Map<string, any>();
  for (const r of rows) {
    if (!latestByPost.has(r.postId)) latestByPost.set(r.postId, r.result);
  }

  const analyzed = Array.from(latestByPost.values()).filter(Boolean) as PromoAnalysisResponse[];
  const analyzedCount = analyzed.length;

  // Aggregate tags
  const tagFreq = new Map<string, number>();
  const icFreq = new Map<string, number>();
  const snsFreq = new Map<string, number>();
  const sevFreq = new Map<string, number>();

  const bump = (m: Map<string, number>, k: string, inc = 1) => {
    const key = trimOrEmpty(k);
    if (!key) return;
    m.set(key, (m.get(key) || 0) + inc);
  };

  for (const a of analyzed) {
    for (const t of a.emphasisTags || []) bump(tagFreq, t, 1);
    bump(icFreq, a.consistency?.issueCode || "", 1);
    bump(snsFreq, a.consistency?.snsCore || "", 1);
    bump(sevFreq, a.consistency?.severity || "", 1);
  }

  const topTags = Array.from(tagFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)
    .slice(0, 4);

  const topIc = Array.from(icFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)[0] as z.infer<typeof LlmIssueSchema> | undefined;

  const topSns = Array.from(snsFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)[0];

  // Determine overall severity: most frequent; tie -> worst.
  const sevOrder = { red: 3, yellow: 2, green: 1 } as const;
  const overallSev = (() => {
    const entries = Array.from(sevFreq.entries()).filter(([k]) => k in sevOrder);
    if (!entries.length) return "yellow" as const;
    entries.sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return (sevOrder[b[0] as keyof typeof sevOrder] || 0) - (sevOrder[a[0] as keyof typeof sevOrder] || 0);
    });
    return (entries[0][0] as any) || "yellow";
  })();

  // Pick a representative copy (0 token)
  let pickCopy = "";
  let pickAlt = "";

  const candidates = analyzed
    .filter((a) => (topIc ? a.consistency?.issueCode === topIc : true))
    .filter((a) => (topSns ? a.consistency?.snsCore === topSns : true));

  const pool = candidates.length ? candidates : analyzed;

  for (const a of pool) {
    const c0 = trimOrEmpty(a.recommend?.copy);
    const alt = trimOrEmpty(a.recommend?.alternatives?.[0]);
    if (c0 && !pickCopy) pickCopy = c0;
    if (alt && !pickAlt) pickAlt = alt;
    if (pickCopy) break;
  }

  if (!pickCopy) {
    pickCopy = `‘${anchor.detailKey}’ 메시지로 통일감을 만들어보세요.`.slice(0, 70);
  }

  const llm: LlmOutput = {
    s: overallSev === "red" ? "r" : overallSev === "green" ? "g" : "y",
    k: trimOrEmpty(topSns || "보습").slice(0, 10),
    t: topTags.length ? topTags.slice(0, 4) : ["보습 집중케어", "겨울철 필수템"],
    ic: (topIc || "M1") as any,
    c: [pickCopy, pickAlt].filter(Boolean).slice(0, 2) as any,
  };

  const promptVersion = config.promoAnalysisPromptVersion;
  const inputHash = sha1(JSON.stringify({
    userId: args.userId,
    platform: wherePlatform || "ALL",
    postIds: postIds.slice(0, 50),
    promptVersion,
  }));

  const ui = expandToUi({
    scope: "ALL",
    llm,
    detailKey: anchor.detailKey,
    detailAnchor: anchor,
    templateSeed: `${args.userId}:aggregate:${wherePlatform || "ALL"}`,
    inputHash,
    promptVersion,
    model: config.geminiModel,
    postCount,
    analyzedCount,
  });

  return ui;
}
