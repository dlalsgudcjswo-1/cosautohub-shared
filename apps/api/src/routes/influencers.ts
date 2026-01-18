import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";

const router = Router();

function clampInt(value: any, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function safeString(v: any): string {
  return v === null || v === undefined ? "" : String(v);
}

function safeInt(v: any): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  const s = safeString(v).trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function extractViewCountFromRaw(raw: any): number | null {
  if (!raw || typeof raw !== "object") return null;

  // YouTube (STEP01/STEP05): raw.video.statistics.viewCount
  const yt = raw?.video?.statistics?.viewCount ?? raw?.video?.statistics?.view_count;
  const n1 = safeInt(yt);
  if (typeof n1 === "number") return n1;

  // Some collectors may emit viewCount at the top level
  const n2 = safeInt(raw?.viewCount ?? raw?.view_count);
  if (typeof n2 === "number") return n2;

  return null;
}

function extractLikeCountFromRaw(raw: any): number | null {
  if (!raw || typeof raw !== "object") return null;
  const yt = raw?.video?.statistics?.likeCount ?? raw?.video?.statistics?.like_count;
  const n1 = safeInt(yt);
  if (typeof n1 === "number") return n1;
  const n2 = safeInt(raw?.likeCount ?? raw?.like_count);
  if (typeof n2 === "number") return n2;
  return null;
}

function extractCommentCountFromRaw(raw: any): number | null {
  if (!raw || typeof raw !== "object") return null;
  const yt = raw?.video?.statistics?.commentCount ?? raw?.video?.statistics?.comment_count;
  const n1 = safeInt(yt);
  if (typeof n1 === "number") return n1;
  const n2 = safeInt(raw?.commentCount ?? raw?.comment_count);
  if (typeof n2 === "number") return n2;
  return null;
}

function bigIntToNumberOrNull(v: bigint | null): number | null {
  if (v === null || v === undefined) return null;
  try {
    const max = BigInt(Number.MAX_SAFE_INTEGER);
    if (v > max) return Number.MAX_SAFE_INTEGER;
    if (v < BigInt(0)) return 0;
    return Number(v);
  } catch {
    return null;
  }
}

function avgOrNull(values: number[]): number | null {
  if (!values.length) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  const avg = sum / values.length;
  if (!Number.isFinite(avg)) return null;
  // Represent as an integer for UI stability
  return Math.round(avg);
}

function computeReachFromContentRows(
  rows: { publishedAt: Date | null; raw: any }[],
  now: Date
): { d1: number | null; d3: number | null; d7: number | null } {
  const t1 = now.getTime() - 1 * 24 * 60 * 60 * 1000;
  const t3 = now.getTime() - 3 * 24 * 60 * 60 * 1000;
  const t7 = now.getTime() - 7 * 24 * 60 * 60 * 1000;

  const v1: number[] = [];
  const v3: number[] = [];
  const v7: number[] = [];

  for (const r of rows) {
    const ts = r.publishedAt ? r.publishedAt.getTime() : 0;
    if (!ts) continue;
    const vc = extractViewCountFromRaw(r.raw);
    if (vc === null) continue;

    if (ts >= t7) v7.push(vc);
    if (ts >= t3) v3.push(vc);
    if (ts >= t1) v1.push(vc);
  }

  return { d1: avgOrNull(v1), d3: avgOrNull(v3), d7: avgOrNull(v7) };
}

router.get("/", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;

  const limit = clampInt((req.query.limit as any), 50, 1, 200);
  const baseDays = clampInt((req.query.baseDays as any), 7, 1, 30);
  const compareDays = clampInt((req.query.compareDays as any), 60, 7, 365);
  // V1: noise guard — require at least N mapped posts per influencer.
  // Default 2 to avoid one-off noisy accounts floating to the top.
  const minPosts = clampInt((req.query.minPosts as any), 2, 0, 50);
  const q = safeString(req.query.q).trim();

  const platformParam = safeString(req.query.platform).trim().toUpperCase();
  const platformsRaw = safeString(req.query.platforms).trim();
  const platforms = platformsRaw
    ? platformsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => s.toUpperCase())
    : [];
  if (platformParam) platforms.push(platformParam);

  // Access scope: global feed + this user's personal feed
  const accessibleContentWhere = { OR: [{ userId: null }, { userId: user.id }] } as const;

  // Mention counts (total / base window / compare window)
  const now = new Date();
  const baseStart = new Date(now.getTime() - baseDays * 24 * 60 * 60 * 1000);
  const compareStart = new Date(baseStart.getTime() - compareDays * 24 * 60 * 60 * 1000);

  const counts = await prisma.$queryRaw<
    Array<{ influencerId: string; totalCount: number; baseCount: number; compareCount: number }>
  >`
    SELECT
      icm."influencerId" AS "influencerId",
      COUNT(*)::int AS "totalCount",
      SUM(CASE WHEN COALESCE(ci."publishedAt", ci."collectedAt") >= ${baseStart} THEN 1 ELSE 0 END)::int AS "baseCount",
      SUM(
        CASE
          WHEN COALESCE(ci."publishedAt", ci."collectedAt") >= ${compareStart}
           AND COALESCE(ci."publishedAt", ci."collectedAt") < ${baseStart}
          THEN 1 ELSE 0 END
      )::int AS "compareCount"
    FROM "InfluencerContentMap" icm
    JOIN "ContentItem" ci ON ci.id = icm."contentId"
    WHERE (ci."userId" IS NULL OR ci."userId" = ${user.id})
    GROUP BY icm."influencerId"
    HAVING COUNT(*) >= ${minPosts};
  `;

  const influencerIdsAll = counts.map((g) => g.influencerId);
  if (influencerIdsAll.length === 0) {
    return res.json({
      computedAt: new Date().toISOString(),
      limit,
      total: 0,
      items: [],
      method: {
        reachApprox:
          "reach(1d/3d/7d) = AVG(viewCount) of mapped contents published within last N days; viewCount extracted from raw.video.statistics.viewCount (YouTube). Non-YouTube may return null.",
      },
    });
  }

  // Filter influencer records (optional platform filter)
  const influencerWhere: any = { id: { in: influencerIdsAll } };
  if (platforms.length) influencerWhere.platform = { in: Array.from(new Set(platforms)) };
  if (q) {
    influencerWhere.OR = [
      { displayName: { contains: q, mode: "insensitive" } },
      { handle: { contains: q, mode: "insensitive" } },
    ];
  }

  const influencers = await prisma.influencer.findMany({
    where: influencerWhere,
    select: {
      id: true,
      platform: true,
      handle: true,
      displayName: true,
      url: true,
      followerCount: true,
      avatarUrl: true,
      viewCount: true,
      videoCount: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  const influencerIds = influencers.map((i) => i.id);

  const countById = new Map<string, { total: number; base: number; compare: number }>();
  for (const c of counts) {
    countById.set(c.influencerId, {
      total: Number((c as any).totalCount ?? 0),
      base: Number((c as any).baseCount ?? 0),
      compare: Number((c as any).compareCount ?? 0),
    });
  }

  // Reach calc window: only need last 7 days
  const since7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const maps = await prisma.influencerContentMap.findMany({
    where: {
      influencerId: { in: influencerIds },
      content: {
        ...(accessibleContentWhere as any),
        publishedAt: { gte: since7 },
      },
    },
    select: {
      influencerId: true,
      content: { select: { publishedAt: true, raw: true } },
    },
  });

  const contentRowsByInfluencer = new Map<string, { publishedAt: Date | null; raw: any }[]>();
  for (const m of maps) {
    const arr = contentRowsByInfluencer.get(m.influencerId) || [];
    arr.push({ publishedAt: m.content.publishedAt, raw: m.content.raw });
    contentRowsByInfluencer.set(m.influencerId, arr);
  }

  const rows = influencers.map((i) => {
    const rows7 = contentRowsByInfluencer.get(i.id) || [];
    const reach = computeReachFromContentRows(rows7, now);

    const c = countById.get(i.id) || { total: 0, base: 0, compare: 0 };

    const d1 = reach.d1 ?? 0;
    const d7 = reach.d7 ?? 0;
    const trending = reach.d1 !== null && reach.d7 !== null && d1 > 0 && d1 > d7 * 1.25;

    return {
      id: i.id,
      platform: i.platform,
      handle: i.handle,
      displayName: i.displayName,
      url: i.url,
      followerCount: i.followerCount,
      avatarUrl: i.avatarUrl,
      postsCount: c.total,
      recentMentions: c.base,
      compareMentions: c.compare,
      viewCount: bigIntToNumberOrNull(i.viewCount),
      videoCount: i.videoCount ?? null,
      reach,
      trending,
      updatedAt: i.updatedAt.toISOString(),
    };
  });

  rows.sort((a, b) => {
    const fa = a.followerCount ?? -1;
    const fb = b.followerCount ?? -1;
    if (fb !== fa) return fb - fa;

    const ra = a.reach.d7 ?? -1;
    const rb = b.reach.d7 ?? -1;
    if (rb !== ra) return rb - ra;

    if (b.postsCount !== a.postsCount) return b.postsCount - a.postsCount;

    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const items = rows.slice(0, limit);

  // ---- Enrichment: topKeywords + evidence (baseDays window only) ----
  const topIds = items.map((x) => x.id);
  const evidenceLimit = 5;

  if (!topIds.length) {
    return res.json({
      computedAt: now.toISOString(),
      limit,
      total: rows.length,
      items: [],
      method: {
        reachApprox:
          "reach(1d/3d/7d) = AVG(viewCount) of mapped contents published within last N days; viewCount extracted from raw.video.statistics.viewCount (YouTube). Non-YouTube may return null.",
      },
    });
  }

  const kwRows = await prisma.$queryRaw<
    Array<{ influencerId: string; keyword: string; cnt: number }>
  >`
    WITH base AS (
      SELECT
        icm."influencerId" AS "influencerId",
        ck.keyword AS keyword,
        COUNT(DISTINCT ck."contentId")::int AS cnt
      FROM "InfluencerContentMap" icm
      JOIN "ContentItem" ci ON ci.id = icm."contentId"
      JOIN "ContentKeyword" ck ON ck."contentId" = ci.id
      WHERE (ci."userId" IS NULL OR ci."userId" = ${user.id})
        AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${baseStart}
        AND icm."influencerId" IN (${Prisma.join(topIds)})
      GROUP BY icm."influencerId", ck.keyword
    ), ranked AS (
      SELECT
        "influencerId",
        keyword,
        cnt,
        ROW_NUMBER() OVER(
          PARTITION BY "influencerId"
          ORDER BY cnt DESC, keyword ASC
        ) AS rn
      FROM base
    )
    SELECT "influencerId", keyword, cnt
    FROM ranked
    WHERE rn <= 5
    ORDER BY "influencerId", cnt DESC;
  `;

  const topKeywordsById = new Map<string, string[]>();
  for (const r of kwRows) {
    const id = (r as any).influencerId;
    const arr = topKeywordsById.get(id) || [];
    if (arr.length < 5) arr.push(String((r as any).keyword || "").trim());
    topKeywordsById.set(id, arr.filter(Boolean));
  }

  const evidenceRows = await prisma.$queryRaw<
    Array<{ influencerId: string; title: string; source: string; url: string | null; raw: any }>
  >`
    WITH ranked AS (
      SELECT
        icm."influencerId" AS "influencerId",
        ci.title AS title,
        ci.source AS source,
        ci.url AS url,
        ci.raw AS raw,
        ROW_NUMBER() OVER(
          PARTITION BY icm."influencerId"
          ORDER BY COALESCE(ci."publishedAt", ci."collectedAt") DESC, icm."createdAt" DESC
        ) AS rn
      FROM "InfluencerContentMap" icm
      JOIN "ContentItem" ci ON ci.id = icm."contentId"
      WHERE (ci."userId" IS NULL OR ci."userId" = ${user.id})
        AND COALESCE(ci."publishedAt", ci."collectedAt") >= ${baseStart}
        AND icm."influencerId" IN (${Prisma.join(topIds)})
    )
    SELECT "influencerId", title, source, url, raw
    FROM ranked
    WHERE rn <= ${evidenceLimit}
    ORDER BY "influencerId", rn;
  `;

  const evidenceById = new Map<
    string,
    Array<{ title: string; source: string; url: string | null; viewCount: number | null; likeCount: number | null; commentCount: number | null }>
  >();
  for (const r of evidenceRows) {
    const id = (r as any).influencerId;
    const raw = (r as any).raw;
    const vc = extractViewCountFromRaw(raw);
    const lc = extractLikeCountFromRaw(raw);
    const cc = extractCommentCountFromRaw(raw);
    const arr = evidenceById.get(id) || [];
    if (arr.length < evidenceLimit) {
      arr.push({
        title: String((r as any).title || "").trim(),
        source: String((r as any).source || "").trim(),
        url: (r as any).url ? String((r as any).url) : null,
        viewCount: vc,
        likeCount: lc,
        commentCount: cc,
      });
    }
    evidenceById.set(id, arr);
  }

  const itemsEnriched = items.map((it) => ({
    ...it,
    topKeywords: topKeywordsById.get(it.id) || [],
    evidence: evidenceById.get(it.id) || [],
  }));

  return res.json({
    computedAt: now.toISOString(),
    limit,
    total: rows.length,
    items: itemsEnriched,
    method: {
      reachApprox:
        "reach(1d/3d/7d) = AVG(viewCount) of mapped contents published within last N days; viewCount extracted from raw.video.statistics.viewCount (YouTube). Non-YouTube may return null.",
    },
  });
});

router.get("/:id", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = safeString(req.params.id).trim();
  if (!id) return res.status(400).json({ error: "id is required" });

  const limit = clampInt((req.query.limit as any), 50, 1, 200);

  const accessibleContentWhere = { OR: [{ userId: null }, { userId: user.id }] } as const;

  const influencer = await prisma.influencer.findUnique({
    where: { id },
    select: {
      id: true,
      platform: true,
      handle: true,
      displayName: true,
      url: true,
      followerCount: true,
      avatarUrl: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!influencer) return res.status(404).json({ error: "not found" });

  const postsCount = await prisma.influencerContentMap.count({
    where: {
      influencerId: id,
      content: accessibleContentWhere as any,
    },
  });

  if (postsCount === 0) {
    // Do not leak other users' content mappings.
    return res.status(404).json({ error: "not found" });
  }

  const now = new Date();
  const since7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const forReach = await prisma.influencerContentMap.findMany({
    where: {
      influencerId: id,
      content: {
        ...(accessibleContentWhere as any),
        publishedAt: { gte: since7 },
      },
    },
    select: {
      content: { select: { publishedAt: true, raw: true } },
    },
  });

  const reach = computeReachFromContentRows(
    forReach.map((m) => ({ publishedAt: m.content.publishedAt, raw: m.content.raw })),
    now
  );

  const maps = await prisma.influencerContentMap.findMany({
    where: {
      influencerId: id,
      content: accessibleContentWhere as any,
    },
    orderBy: [{ content: { publishedAt: "desc" } }, { createdAt: "desc" }],
    take: limit,
    select: {
      role: true,
      content: {
        select: {
          id: true,
          uid: true,
          source: true,
          title: true,
          summary: true,
          url: true,
          query: true,
          publishedAt: true,
          collectedAt: true,
          raw: true,
          keywords: {
            take: 5,
            orderBy: { weight: "desc" },
            select: { keyword: true, category: true, type: true, weight: true },
          },
        },
      },
    },
  });

  const items = maps.map((m) => {
    const vc = extractViewCountFromRaw(m.content.raw);
    const { raw, ...rest } = m.content as any;
    return {
      ...rest,
      role: m.role,
      viewCount: vc,
    };
  });

  return res.json({
    influencer,
    stats: {
      postsCount,
      reach,
      method: {
        reachApprox:
          "reach(1d/3d/7d) = AVG(viewCount) of mapped contents published within last N days; viewCount extracted from raw.video.statistics.viewCount (YouTube). Non-YouTube may return null.",
      },
    },
    items,
  });
});

export default router;
