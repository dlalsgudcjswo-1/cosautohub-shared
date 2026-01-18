import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { requireAdminToken } from "../middleware/admin";
import { listTrends, rebuildTrendsFromContent } from "../services/trends";
import { getTrendRanking } from "../services/trendRanking";

const router = Router();

function clampInt(value: any, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

// GET /api/trends/ranking?country=KR&platforms=YOUTUBE,TIKTOK&baseDays=7&compareDays=60&q=&limit=100
router.get("/ranking", requireAuth, async (req: AuthRequest, res) => {
  try {
    // requireAuth should always populate req.user, but keep a runtime guard to satisfy TS strictness.
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }

    const country = String(req.query.country || "KR").toUpperCase();
    const platformsRaw = String(req.query.platforms || "").trim();
    const platforms = platformsRaw
      ? platformsRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => s.toUpperCase())
      : [];

    const baseDays = clampInt(req.query.baseDays, 7, 1, 30);
    const compareDays = clampInt(req.query.compareDays, 60, 7, 365);
    const limit = clampInt(req.query.limit, 100, 1, 200);
    const q = typeof req.query.q === "string" ? req.query.q : undefined;

    const r = await getTrendRanking({
      userId,
      country,
      platforms,
      baseDays,
      compareDays,
      q,
      limit,
    });

    return res.json(r);
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

// GET /api/trends?days=90&limit=20
router.get("/", requireAuth, async (req: AuthRequest, res) => {
  try {
    const days = clampInt(req.query.days, 90, 1, 365);
    const limit = clampInt(req.query.limit, 20, 1, 100);

    const r = await listTrends({ days, limit, autoRebuild: true });

    return res.json({
      ok: true,
      windowStart: r.windowStart.toISOString(),
      windowEnd: r.windowEnd.toISOString(),
      items: r.items.map((t) => ({
        trendKey: t.trendKey,
        score: t.score,
        windowStart: t.windowStart.toISOString(),
        windowEnd: t.windowEnd.toISOString(),
        sourcesBreakdown: t.sourcesBreakdown,
        keywords: t.keywords,
      })),
    });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

// POST /api/trends/rebuild?days=90&limit=20
// Protected by x-admin-token to avoid heavy rebuild by regular users.
router.post("/rebuild", requireAdminToken, async (req, res) => {
  try {
    const days = clampInt((req.query as any).days, 90, 1, 365);
    const limit = clampInt((req.query as any).limit, 20, 10, 100);

    const r = await rebuildTrendsFromContent({ days, limit });

    return res.json({
      ok: true,
      windowStart: r.windowStart.toISOString(),
      windowEnd: r.windowEnd.toISOString(),
      count: r.items.length,
      items: r.items.map((t) => ({
        trendKey: t.trendKey,
        score: t.score,
        sourcesBreakdown: t.sourcesBreakdown,
        keywords: t.keywords,
      })),
    });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

export default router;
