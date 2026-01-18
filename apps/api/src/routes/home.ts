import express from "express";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { aggregatePromoAnalysis } from "../services/promoAnalysis";
import { sha1 } from "../utils/sha1";
import { config } from "../env";
import { z } from "zod";

const router = express.Router();

// Korea uses UTC+9 without DST.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function dateKeyKST(d: Date): string {
  const t = new Date(d.getTime() + KST_OFFSET_MS);
  return t.toISOString().slice(0, 10);
}

function dayNameFromKstDate(d: Date): string {
  const t = new Date(d.getTime() + KST_OFFSET_MS);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
  return names[t.getUTCDay()] || "";
}

function coerceNonNegInt(v: any): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? "0"), 10);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function clampScore(v: any, fallback: number): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  const x = Number.isFinite(n) ? n : fallback;
  return Math.max(0, Math.min(100, Math.round(x)));
}

function pickStr(v: any): string {
  return String(v ?? "").trim();
}

function mapSeverityToCode(sev: any): "g" | "y" | "r" {
  const s = String(sev || "").toLowerCase();
  if (s === "green") return "g";
  if (s === "yellow") return "y";
  if (s === "red") return "r";
  return "y";
}

function mapWeakKey(w: any): "productMessage" | "detailPage" | "promoStrategy" | "customerReaction" {
  const k = String(w || "").toLowerCase();
  if (k === "pm" || k === "productmessage") return "productMessage";
  if (k === "dp" || k === "detailpage") return "detailPage";
  if (k === "ps" || k === "promostrategy") return "promoStrategy";
  if (k === "cr" || k === "customerreaction") return "customerReaction";
  return "promoStrategy";
}

function urgentMessage(weak: "productMessage" | "detailPage" | "promoStrategy" | "customerReaction") {
  if (weak === "promoStrategy") {
    return {
      title: "긴급 처방",
      message: "홍보전략이 가장 취약합니다. 인스타그램 릴스 광고 효율을 점검해보세요.",
    };
  }
  if (weak === "detailPage") {
    return {
      title: "긴급 처방",
      message: "상세페이지가 약합니다. 첫 문장을 타겟 기반 문장으로 교체해보세요.",
    };
  }
  if (weak === "productMessage") {
    return {
      title: "긴급 처방",
      message: "제품 메시지가 약합니다. USP를 한 문장으로 다시 정의해보세요.",
    };
  }
  return {
    title: "긴급 처방",
    message: "고객반응이 약합니다. 후기/댓글 기반 신뢰 요소를 강화해보세요.",
  };
}

function normalizeGeminiModel(model: string): string {
  const m = pickStr(model);
  if (!m) return "gemini-2.5-flash";
  if (m.startsWith("models/")) return m;
  if (m.includes("/")) return m;
  return `models/${m}`;
}

function safeJsonExtract(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return s;

  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) return fenceMatch[1].trim();

  const firstBrace = s.indexOf("{");
  if (firstBrace === -1) return s;
  const lastBrace = s.lastIndexOf("}");
  if (lastBrace === -1 || lastBrace <= firstBrace) return s;
  return s.slice(firstBrace, lastBrace + 1).trim();
}

async function geminiGenerateDiagnosis(prompt: string): Promise<string> {
  const apiKey = config.geminiApiKey;
  const base = pickStr(config.geminiApiBase) || "https://generativelanguage.googleapis.com";
  const model = normalizeGeminiModel(config.geminiModel);

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }

  const url = `${base.replace(/\/$/, "")}/v1beta/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.geminiTimeoutMs);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          topP: 0.95,
          maxOutputTokens: 128,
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

const DiagnosisLlmSchema = z
  .object({
    t: z.number().int().min(0).max(100),
    pm: z.number().int().min(0).max(100),
    dp: z.number().int().min(0).max(100),
    ps: z.number().int().min(0).max(100),
    cr: z.number().int().min(0).max(100),
    w: z.enum(["pm", "dp", "ps", "cr"]),
  })
  .strict();

type DiagnosisLlm = z.infer<typeof DiagnosisLlmSchema>;

function heuristicDiagnosis(input: {
  itemUsp?: number | null;
  detailOverall?: number | null;
  promoSev?: "green" | "yellow" | "red" | null;
  snsLikes?: number;
  snsComments?: number;
}): DiagnosisLlm {
  const pm = clampScore(input.itemUsp, 55);
  const dp = clampScore(input.detailOverall, 55);
  const ps = (() => {
    if (input.promoSev === "green") return 70;
    if (input.promoSev === "red") return 35;
    return 50;
  })();

  const cr = (() => {
    const likes = coerceNonNegInt(input.snsLikes);
    const comments = coerceNonNegInt(input.snsComments);
    const s = likes + comments * 5;
    if (s >= 600) return 65;
    if (s >= 300) return 55;
    if (s >= 120) return 45;
    if (s >= 40) return 40;
    return 35;
  })();

  const t = Math.round((pm + dp + ps + cr) / 4);

  const weak = (() => {
    const pairs: Array<["pm" | "dp" | "ps" | "cr", number]> = [
      ["pm", pm],
      ["dp", dp],
      ["ps", ps],
      ["cr", cr],
    ];
    pairs.sort((a, b) => a[1] - b[1]);
    return pairs[0]?.[0] || "ps";
  })();

  return { t: clampScore(t, 50), pm, dp, ps, cr, w: weak };
}

router.get("/overview", requireAuth, async (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const force = String(req.query.force || "") === "1";
  const days = 7;

  const now = new Date();
  const dateKeys: string[] = [];
  const dateObjs: Date[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * DAY_MS);
    dateObjs.push(d);
    dateKeys.push(dateKeyKST(d));
  }

  const [salesRows, promoPosts, latestItem, latestDetail, promoAgg] = await Promise.all([
    prisma.salesDailyMetric.findMany({
      where: {
        userId,
        dateKey: { in: dateKeys },
        channel: { in: ["SMARTSTORE", "OWN_MALL", "COUPANG"] as any },
      },
      select: { dateKey: true, channel: true, ordersCount: true, updatedAt: true },
    }),
    prisma.promoPost.findMany({
      where: {
        userId,
        OR: [
          { postedAt: { gte: new Date(now.getTime() - (days - 1) * DAY_MS) } },
          { postedAt: { equals: null }, createdAt: { gte: new Date(now.getTime() - (days - 1) * DAY_MS) } },
        ],
      },
      select: { postedAt: true, createdAt: true, metrics: true },
    }),
    prisma.itemAnalysis.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, result: true } }),
    prisma.detailPageAnalysis.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, result: true } }),
    aggregatePromoAnalysis({ userId, platform: "ALL" }),
  ]);

  // -----------------------------
  // Sales series (0-token)
  // -----------------------------
  const salesByKey = new Map<string, { smartStore: number; ownMall: number; coupang: number }>();
  for (const k of dateKeys) salesByKey.set(k, { smartStore: 0, ownMall: 0, coupang: 0 });

  let maxSalesUpdatedAt: Date | null = null;
  for (const r of salesRows) {
    const slot = salesByKey.get(r.dateKey);
    if (!slot) continue;
    const c = String(r.channel || "");
    if (c === "SMARTSTORE") slot.smartStore += coerceNonNegInt(r.ordersCount);
    if (c === "OWN_MALL") slot.ownMall += coerceNonNegInt(r.ordersCount);
    if (c === "COUPANG") slot.coupang += coerceNonNegInt(r.ordersCount);
    if (r.updatedAt) {
      if (!maxSalesUpdatedAt || r.updatedAt > maxSalesUpdatedAt) maxSalesUpdatedAt = r.updatedAt;
    }
  }

  const salesSeries = dateKeys.map((k, idx) => {
    const slot = salesByKey.get(k) || { smartStore: 0, ownMall: 0, coupang: 0 };
    return {
      dateKey: k,
      name: dayNameFromKstDate(dateObjs[idx] || new Date()),
      smartStore: slot.smartStore,
      ownMall: slot.ownMall,
      coupang: slot.coupang,
    };
  });

  const sales7d = salesSeries.reduce(
    (acc, d) => {
      acc.smart += coerceNonNegInt(d.smartStore);
      acc.own += coerceNonNegInt(d.ownMall);
      acc.coupang += coerceNonNegInt(d.coupang);
      return acc;
    },
    { smart: 0, own: 0, coupang: 0 }
  );

  // -----------------------------
  // SNS series (0-token)
  // -----------------------------
  const snsByKey = new Map<string, { likes: number; comments: number }>();
  for (const k of dateKeys) snsByKey.set(k, { likes: 0, comments: 0 });

  for (const p of promoPosts) {
    const dt = (p.postedAt as Date | null) || (p.createdAt as Date);
    const k = dateKeyKST(dt);
    const slot = snsByKey.get(k);
    if (!slot) continue;
    const m: any = p.metrics || {};
    slot.likes += coerceNonNegInt(m?.likes);
    slot.comments += coerceNonNegInt(m?.comments);
  }

  const snsSeries = dateKeys.map((k, idx) => {
    const slot = snsByKey.get(k) || { likes: 0, comments: 0 };
    return {
      dateKey: k,
      name: dayNameFromKstDate(dateObjs[idx] || new Date()),
      likes: slot.likes,
      comments: slot.comments,
    };
  });

  const sns7d = snsSeries.reduce(
    (acc, d) => {
      acc.likes += coerceNonNegInt(d.likes);
      acc.comments += coerceNonNegInt(d.comments);
      return acc;
    },
    { likes: 0, comments: 0 }
  );

  // -----------------------------
  // Key actions (0-token template)
  // -----------------------------
  const itemRes: any = latestItem?.result || {};
  const detailRes: any = latestDetail?.result || {};

  const detailCopySev = pickStr(detailRes?.copy?.problem?.severity) || "";
  const detailCopySummary = pickStr(detailRes?.copy?.problem?.summary) || "상세페이지 첫 문장에서 타겟/문제/해결을 더 명확히 전달해보세요.";

  const detailCore = pickStr(promoAgg?.consistency?.detailCore);
  const snsCore = pickStr(promoAgg?.consistency?.snsCore);

  const uspScore = clampScore(itemRes?.scores?.uspClarity, 55);
  const uspHighlight = pickStr(itemRes?.expectedUsp?.highlight) || pickStr(itemRes?.expectedUsp?.full) || "";

  const keyActions = [
    {
      id: 1,
      title: "상세페이지 첫문장을 타겟 기반문장으로 교체하세요",
      reason: {
        stat: detailCopySev ? `카피 진단: ${detailCopySev}` : "상세페이지 카피 진단 필요",
        description: detailCopySummary,
      },
      impact: "첫 문장에서 설득이 되면 이탈이 줄고 장바구니/구매 전환이 안정됩니다.",
      guides: [
        "첫 문장에 ‘타겟 + 문제 + 해결(USP)’를 한 번에 넣으세요.",
        "상세페이지의 핵심 키워드를 첫 문장에 고정하고, 아래 섹션에서 근거를 쌓으세요.",
      ],
    },
    {
      id: 2,
      title: "인스타그램 톤을 상세페이지 메시지와 정렬하세요",
      reason: {
        stat: detailCore || snsCore ? `상세페이지 핵심: ${detailCore || "—"} / SNS 핵심: ${snsCore || "—"}` : "SNS/상세페이지 메시지 정렬 필요",
        description: pickStr(promoAgg?.consistency?.description) || "SNS 게시물 메시지와 상세페이지 메시지가 다르면 클릭 후 이탈이 늘 수 있습니다.",
      },
      impact: "SNS에서 기대한 내용이 상세페이지에서 바로 이어지면 구매 전환이 좋아집니다.",
      guides: [
        "SNS 첫 2줄에서 ‘SNS 핵심 → 상세페이지 핵심’으로 연결 문장을 추가하세요.",
        "해시태그/키워드도 상세페이지 핵심 키워드로 일부 통일하세요.",
      ],
    },
    {
      id: 3,
      title: "USP를 한 문장으로 다시 정의하세요",
      reason: {
        stat: `USP 명확도: ${uspScore}/100`,
        description: uspHighlight ? `현재 강조 USP: ${uspHighlight}` : "제품의 USP를 한 문장으로 고정하면 모든 콘텐츠가 정렬됩니다.",
      },
      impact: "USP 한 문장이 정해지면 광고/상세페이지/콘텐츠 제작이 빨라지고 일관성이 올라갑니다.",
      guides: [
        "USP는 20~30자 내로 ‘대상 + 효과 + 차별점’을 담아보세요.",
        "상세페이지/인스타그램/광고 카피의 첫 문장을 USP로 통일하세요.",
      ],
    },
  ];

  // -----------------------------
  // Marketing diagnosis: cache first, LLM on force only
  // -----------------------------
  const promoSev = (promoAgg?.consistency?.severity as any) || "yellow";
  const detailOverall = clampScore(detailRes?.scores?.overallScore, 55);

  const inputSummary = {
    item: latestItem
      ? {
          usp: clampScore(itemRes?.scores?.uspClarity, 55),
          tone: clampScore(itemRes?.scores?.promoToneMatch, 55),
        }
      : null,
    detail: latestDetail
      ? {
          copySev: mapSeverityToCode(detailRes?.copy?.problem?.severity),
          imgSev: mapSeverityToCode(detailRes?.images?.problem?.severity),
        }
      : null,
    promoAgg: {
      sev: mapSeverityToCode(promoAgg?.consistency?.severity),
      ic: pickStr(promoAgg?.consistency?.issueCode),
      snsCore: snsCore,
      detailKey: detailCore,
    },
    sns7d: {
      likes: sns7d.likes,
      comments: sns7d.comments,
    },
    sales7d: {
      smart: sales7d.smart,
      own: sales7d.own,
      coupang: sales7d.coupang,
    },
  };

  const currentInputHash = sha1(
    JSON.stringify({
      v: config.marketingDiagnosisPromptVersion,
      input: inputSummary,
    })
  );

  const promptVersion = config.marketingDiagnosisPromptVersion;

  const cachedExact = await prisma.marketingDiagnosis.findUnique({
    where: {
      userId_version_inputHash: {
        userId,
        version: promptVersion,
        inputHash: currentInputHash,
      },
    },
    select: { result: true, model: true, inputHash: true },
  });

  const cachedLatest = !cachedExact
    ? await prisma.marketingDiagnosis.findFirst({
        where: { userId, version: promptVersion },
        orderBy: { createdAt: "desc" },
        select: { result: true, model: true, inputHash: true },
      })
    : null;

  let diag: DiagnosisLlm;
  let cached = false;
  let model = "heuristic";
  let inputHashForMeta = currentInputHash;

  if (cachedExact) {
    const parsed = DiagnosisLlmSchema.safeParse(cachedExact.result);
    if (parsed.success) {
      diag = parsed.data;
      cached = true;
      model = cachedExact.model || config.geminiModel;
      inputHashForMeta = cachedExact.inputHash;
    } else {
      diag = heuristicDiagnosis({ itemUsp: uspScore, detailOverall, promoSev, snsLikes: sns7d.likes, snsComments: sns7d.comments });
    }
  } else if (!force && cachedLatest) {
    const parsed = DiagnosisLlmSchema.safeParse(cachedLatest.result);
    if (parsed.success) {
      diag = parsed.data;
      cached = true;
      model = cachedLatest.model || config.geminiModel;
      inputHashForMeta = cachedLatest.inputHash;
    } else {
      diag = heuristicDiagnosis({ itemUsp: uspScore, detailOverall, promoSev, snsLikes: sns7d.likes, snsComments: sns7d.comments });
    }
  } else if (force && config.geminiApiKey) {
    try {
      const prompt = [
        "너는 Beauty Next Engine이다.",
        "아래 입력 요약 신호를 보고 마케팅 진단 점수를 계산하라.",
        "- 각 점수는 0~100 정수",
        "- 출력은 JSON 1개만 (설명 텍스트/마크다운 금지)",
        "- 형식: {\"t\":int,\"pm\":int,\"dp\":int,\"ps\":int,\"cr\":int,\"w\":\"pm|dp|ps|cr\"}",
        "입력:",
        JSON.stringify(inputSummary),
      ].join("\n");

      const raw = await geminiGenerateDiagnosis(prompt);
      const jsonText = safeJsonExtract(raw);
      const parsedJson = JSON.parse(jsonText);
      const parsed = DiagnosisLlmSchema.safeParse(parsedJson);

      if (parsed.success) {
        diag = parsed.data;
        cached = false;
        model = config.geminiModel;
        inputHashForMeta = currentInputHash;

        // Save cache
        await prisma.marketingDiagnosis.create({
          data: {
            userId,
            version: promptVersion,
            inputHash: currentInputHash,
            result: diag as any,
            model: config.geminiModel,
          },
        });
      } else {
        diag = heuristicDiagnosis({ itemUsp: uspScore, detailOverall, promoSev, snsLikes: sns7d.likes, snsComments: sns7d.comments });
        cached = false;
        model = "heuristic";
      }
    } catch {
      diag = heuristicDiagnosis({ itemUsp: uspScore, detailOverall, promoSev, snsLikes: sns7d.likes, snsComments: sns7d.comments });
      cached = false;
      model = "heuristic";
    }
  } else {
    diag = heuristicDiagnosis({ itemUsp: uspScore, detailOverall, promoSev, snsLikes: sns7d.likes, snsComments: sns7d.comments });
  }

  const weakKey = mapWeakKey(diag.w);
  const urgent = urgentMessage(weakKey);

  // Best-effort updatedAt: sales metrics update is the most frequent.
  const updatedAt = (maxSalesUpdatedAt || new Date()).toISOString();

  return res.json({
    ok: true,
    updatedAt,
    keyActions,
    salesSeries,
    snsSeries,
    diagnosis: {
      total: clampScore(diag.t, 50),
      productMessage: clampScore(diag.pm, 50),
      detailPage: clampScore(diag.dp, 50),
      promoStrategy: clampScore(diag.ps, 50),
      customerReaction: clampScore(diag.cr, 50),
      weak: weakKey,
      urgent,
      meta: {
        inputHash: `sha1:${inputHashForMeta}`,
        model,
        promptVersion,
        cached,
      },
    },
  });
});

export default router;
