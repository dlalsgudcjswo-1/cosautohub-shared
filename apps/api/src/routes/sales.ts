import express from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { aggregatePromoAnalysis } from "../services/promoAnalysis";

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

function clampInt(v: any, fallback: number, opts?: { min?: number; max?: number }): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  const x = Number.isFinite(n) ? n : fallback;
  const min = opts?.min ?? Number.NEGATIVE_INFINITY;
  const max = opts?.max ?? Number.POSITIVE_INFINITY;
  return Math.max(min, Math.min(max, x));
}

function coerceNonNegInt(v: any): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? "0"), 10);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function pickStr(v: any): string {
  return String(v ?? "").trim();
}

function safeArrayOfStrings(v: any): string[] {
  if (!Array.isArray(v)) return [];
  return v.map(pickStr).filter(Boolean);
}

function uniqKeepOrder(arr: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of arr) {
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function metricScore(m: any): number {
  const likes = coerceNonNegInt(m?.likes);
  const comments = coerceNonNegInt(m?.comments);
  const views = coerceNonNegInt(m?.views);
  // Simple weighted score; deterministic (0-token)
  return likes + comments * 3 + Math.floor(views / 50);
}

// GET /api/sales/overview?days=7
router.get("/overview", requireAuth, async (req: AuthRequest, res) => {
  const userId = req.user!.id;
  const days = clampInt(req.query.days, 7, { min: 1, max: 365 });

  const now = new Date();
  const dateKeys: string[] = [];
  const dateObjs: Date[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * DAY_MS);
    dateObjs.push(d);
    dateKeys.push(dateKeyKST(d));
  }

  const rows = await prisma.salesDailyMetric.findMany({
    where: {
      userId,
      dateKey: { in: dateKeys },
      channel: { in: ["SMARTSTORE", "OWN_MALL", "COUPANG"] as any },
    },
    select: { dateKey: true, channel: true, ordersCount: true, updatedAt: true },
  });

  const byKey = new Map<string, { smartStore: number; ownMall: number; coupang: number }>();
  for (const k of dateKeys) byKey.set(k, { smartStore: 0, ownMall: 0, coupang: 0 });

  let maxUpdatedAt: Date | null = null;
  for (const r of rows) {
    const slot = byKey.get(r.dateKey);
    if (!slot) continue;
    const c = String(r.channel || "");
    if (c === "SMARTSTORE") slot.smartStore += coerceNonNegInt(r.ordersCount);
    if (c === "OWN_MALL") slot.ownMall += coerceNonNegInt(r.ordersCount);
    if (c === "COUPANG") slot.coupang += coerceNonNegInt(r.ordersCount);

    if (r.updatedAt) {
      if (!maxUpdatedAt || r.updatedAt > maxUpdatedAt) maxUpdatedAt = r.updatedAt;
    }
  }

  const series = dateKeys.map((k, idx) => {
    const slot = byKey.get(k) || { smartStore: 0, ownMall: 0, coupang: 0 };
    return {
      dateKey: k,
      name: dayNameFromKstDate(dateObjs[idx] || new Date()),
      smartStore: slot.smartStore,
      ownMall: slot.ownMall,
      coupang: slot.coupang,
    };
  });

  const todayKey = dateKeyKST(now);
  const ydayKey = dateKeyKST(new Date(now.getTime() - DAY_MS));
  const today = byKey.get(todayKey) || { smartStore: 0, ownMall: 0, coupang: 0 };
  const yday = byKey.get(ydayKey) || { smartStore: 0, ownMall: 0, coupang: 0 };

  const todayTotal = today.smartStore + today.ownMall + today.coupang;
  const ydayTotal = yday.smartStore + yday.ownMall + yday.coupang;

  return res.json({
    ok: true,
    updatedAt: (maxUpdatedAt || new Date()).toISOString(),
    today: {
      dateKey: todayKey,
      totalOrders: todayTotal,
      delta: todayTotal - ydayTotal,
      byChannel: {
        SMARTSTORE: today.smartStore,
        OWN_MALL: today.ownMall,
        COUPANG: today.coupang,
      },
    },
    series,
  });
});

const SalesDailyInputSchema = z
  .object({
    dateKey: z.string().min(10).max(10),
    values: z
      .object({
        SMARTSTORE: z.union([z.number(), z.string()]).optional(),
        OWN_MALL: z.union([z.number(), z.string()]).optional(),
        COUPANG: z.union([z.number(), z.string()]).optional(),
        OTHER: z.union([z.number(), z.string()]).optional(),
      })
      .strict(),
    revenue: z
      .object({
        SMARTSTORE: z.union([z.number(), z.string()]).optional(),
        OWN_MALL: z.union([z.number(), z.string()]).optional(),
        COUPANG: z.union([z.number(), z.string()]).optional(),
        OTHER: z.union([z.number(), z.string()]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

// POST /api/sales/daily
router.post("/daily", requireAuth, async (req: AuthRequest, res) => {
  const userId = req.user!.id;

  const parsed = SalesDailyInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: "Invalid body" });
  }

  const dateKey = parsed.data.dateKey;
  const values = parsed.data.values || ({} as any);
  const revenue = parsed.data.revenue || ({} as any);

  const entries = [
    { channel: "SMARTSTORE", ordersCount: coerceNonNegInt(values.SMARTSTORE), revenue: revenue.SMARTSTORE },
    { channel: "OWN_MALL", ordersCount: coerceNonNegInt(values.OWN_MALL), revenue: revenue.OWN_MALL },
    { channel: "COUPANG", ordersCount: coerceNonNegInt(values.COUPANG), revenue: revenue.COUPANG },
    ...(values.OTHER !== undefined || revenue.OTHER !== undefined
      ? [{ channel: "OTHER", ordersCount: coerceNonNegInt(values.OTHER), revenue: revenue.OTHER }]
      : []),
  ];

  for (const e of entries) {
    const rev = e.revenue === undefined ? undefined : coerceNonNegInt(e.revenue);
    await prisma.salesDailyMetric.upsert({
      where: {
        userId_dateKey_channel: {
          userId,
          dateKey,
          channel: e.channel as any,
        },
      },
      create: {
        userId,
        dateKey,
        channel: e.channel as any,
        ordersCount: e.ordersCount,
        ...(rev !== undefined ? { revenue: rev } : {}),
      },
      update: {
        ordersCount: e.ordersCount,
        ...(rev !== undefined ? { revenue: rev } : {}),
      },
    });
  }

  return res.json({ ok: true, updatedAt: new Date().toISOString() });
});

// GET /api/sales/design-plan
router.get("/design-plan", requireAuth, async (req: AuthRequest, res) => {
  const userId = req.user!.id;

  const [latestItem, latestDetail, promoAgg] = await Promise.all([
    prisma.itemAnalysis.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, result: true } }),
    prisma.detailPageAnalysis.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, result: true } }),
    aggregatePromoAnalysis({ userId, platform: "ALL" }),
  ]);

  // Top-performing promo posts (0-token extraction)
  const recentPosts = await prisma.promoPost.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: { contentText: true, hashtags: true, metrics: true },
  });

  const top = [...recentPosts]
    .map((p) => ({ ...p, _score: metricScore(p.metrics) }))
    .sort((a, b) => b._score - a._score)
    .slice(0, 5);

  const topHashtags = uniqKeepOrder(
    top
      .flatMap((p) => safeArrayOfStrings(p.hashtags))
      .map((s) => s.replace(/^#/, ""))
      .filter(Boolean)
  ).slice(0, 6);

  const itemRes: any = latestItem?.result || {};
  const detailRes: any = latestDetail?.result || {};

  const detailCore = pickStr(promoAgg?.consistency?.detailCore);
  const snsCore = pickStr(promoAgg?.consistency?.snsCore);

  const uspHighlight = pickStr(itemRes?.expectedUsp?.highlight) || pickStr(itemRes?.expectedUsp?.full) || "";
  const toneKeywords = safeArrayOfStrings(itemRes?.promoTone?.keywords).slice(0, 4);

  const detailHookCopy =
    pickStr(detailRes?.copy?.solution?.example) ||
    pickStr(detailRes?.copy?.solution?.alternatives?.[0]) ||
    (detailCore ? `${detailCore}를 첫 문장에 고정해보세요.` : "상세페이지 첫 문장을 타겟 기반 문장으로 교체해보세요.");

  const igConnectCopy = pickStr(promoAgg?.recommend?.copy) ||
    (snsCore && detailCore ? `${snsCore}만 말하지 말고, ${detailCore}까지 같이 연결해보세요.` : "SNS 메시지와 상세페이지 메시지를 연결해보세요.");

  const uspOneLiner = pickStr(itemRes?.uspVariants?.[0]?.full) || uspHighlight || "USP를 한 문장으로 정리해보세요.";

  const plan = [
    {
      page: "상세페이지",
      section: "첫 문장(훅)",
      keywords: uniqKeepOrder([detailCore, uspHighlight, ...topHashtags].filter(Boolean)).slice(0, 4),
      copy: detailHookCopy,
      why: detailCore ? `상세페이지 핵심 메시지(‘${detailCore}’)를 첫 문장에 고정` : "상세페이지 첫 문장에서 타겟/문제/해결을 즉시 전달",
    },
    {
      page: "인스타그램",
      section: "첫 2줄",
      keywords: uniqKeepOrder([snsCore, detailCore, ...toneKeywords].filter(Boolean)).slice(0, 4),
      copy: igConnectCopy,
      why:
        snsCore && detailCore
          ? `SNS 핵심(‘${snsCore}’) → 상세 핵심(‘${detailCore}’)로 연결`
          : "SNS 핵심 메시지를 상세페이지 핵심 메시지로 자연스럽게 이어서 이탈을 줄임",
    },
    {
      page: "광고/전환",
      section: "USP 한 문장",
      keywords: uniqKeepOrder([uspHighlight, ...toneKeywords].filter(Boolean)).slice(0, 4),
      copy: uspOneLiner,
      why: "광고/상세페이지/콘텐츠의 문장을 통일하면 설득력과 전환이 같이 올라갑니다.",
    },
  ];

  const recommendedTop = "지금 구매하면 무료 배송! 놓치지 마세요.";
  const recommendedAlt = detailCore ? `${detailCore} 루틴, 오늘부터 시작해요.` : "오늘부터 전환을 올리는 한 문장을 고정해요.";

  return res.json({
    ok: true,
    plan,
    recommendedCopy: {
      top: recommendedTop,
      alt: recommendedAlt,
    },
    sources: {
      itemAnalysisId: latestItem?.id || null,
      detailAnalysisId: latestDetail?.id || null,
      promoAggregateHash: promoAgg?.meta?.inputHash || null,
    },
  });
});

export default router;
