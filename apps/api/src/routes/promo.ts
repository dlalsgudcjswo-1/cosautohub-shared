import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { prisma } from "../prisma";
import { analyzePromoPost, aggregatePromoAnalysis, getLatestPromoPostAnalysis } from "../services/promoAnalysis";

const router = Router();

const PlatformSchema = z.enum(["INSTAGRAM", "X", "YOUTUBE", "BLOG", "OTHER", "ALL", "TWITTER", "instagram", "x", "youtube", "blog", "other", "all", "twitter"]);

function normalizePlatform(input: string): "INSTAGRAM" | "X" | "YOUTUBE" | "BLOG" | "OTHER" {
  const p = String(input || "").trim().toUpperCase();
  if (p === "TWITTER") return "X";
  if (p === "X") return "X";
  if (p === "INSTAGRAM") return "INSTAGRAM";
  if (p === "YOUTUBE") return "YOUTUBE";
  if (p === "BLOG") return "BLOG";
  return "OTHER";
}

function normalizeOptionalDate(input: any): Date | null {
  const s = String(input || "").trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d : null;
}

function sanitizeMetrics(input: any): any {
  if (!input || typeof input !== "object") return null;
  const toInt = (v: any) => {
    const n = typeof v === "number" ? v : parseInt(String(v || ""), 10);
    if (!Number.isFinite(n)) return undefined;
    return Math.max(0, Math.floor(n));
  };
  const views = toInt((input as any).views);
  const likes = toInt((input as any).likes);
  const comments = toInt((input as any).comments);
  const out: any = {};
  if (views !== undefined) out.views = views;
  if (likes !== undefined) out.likes = likes;
  if (comments !== undefined) out.comments = comments;
  return Object.keys(out).length ? out : null;
}

function extractHashtagsFromText(text: string, limit = 12): string[] {
  const t = String(text || "");
  if (!t) return [];
  const m = t.match(/#[^\s#]{1,40}/g) || [];
  const tags = m
    .map((x) => x.replace(/^#/, "").trim())
    .filter(Boolean)
    .map((x) => (x.length > 24 ? x.slice(0, 24) : x));
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const k = tag.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(tag);
    if (uniq.length >= limit) break;
  }
  return uniq;
}

const CreatePromoPostSchema = z
  .object({
    platform: z.string().min(1),
    postedAt: z.string().optional().nullable(),
    url: z.string().url().optional().nullable(),
    contentText: z.string().min(1).max(20_000),
    hashtags: z.array(z.string().min(1).max(40)).optional().nullable(),
    imageUrls: z.array(z.string().url()).optional().nullable(),
    metrics: z.any().optional().nullable(),
    analyze: z.boolean().optional(),
  })
  .strict();

const UpdatePromoPostSchema = z
  .object({
    platform: z.string().optional(),
    postedAt: z.string().optional().nullable(),
    url: z.string().url().optional().nullable(),
    contentText: z.string().min(1).max(20_000).optional(),
    hashtags: z.array(z.string().min(1).max(40)).optional().nullable(),
    imageUrls: z.array(z.string().url()).optional().nullable(),
    metrics: z.any().optional().nullable(),
  })
  .strict();

router.get("/posts", requireAuth, async (req: AuthRequest, res) => {
  try {
    const platformRaw = String(req.query.platform || "ALL");
    const platformParsed = PlatformSchema.safeParse(platformRaw);
    const platform = platformParsed.success ? platformParsed.data : "ALL";

    const wherePlatform = String(platform).toUpperCase() === "ALL" ? undefined : normalizePlatform(String(platform));

    const items = await prisma.promoPost.findMany({
      where: {
        userId: req.user!.id,
        ...(wherePlatform ? { platform: wherePlatform as any } : {}),
      },
      orderBy: { createdAt: "desc" },
    });

    return res.json({ items });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

router.post("/posts", requireAuth, async (req: AuthRequest, res) => {
  try {
    const body = CreatePromoPostSchema.parse(req.body);

    const platform = normalizePlatform(body.platform);
    const postedAt = normalizeOptionalDate(body.postedAt);
    const metrics = sanitizeMetrics(body.metrics);

    const rawHashtags = Array.isArray(body.hashtags) ? body.hashtags : [];
    const extracted = extractHashtagsFromText(body.contentText);
    const hashtags = Array.from(new Set([...rawHashtags, ...extracted].map((s) => String(s).trim()).filter(Boolean))).slice(0, 20);

    const post = await prisma.promoPost.create({
      data: {
        userId: req.user!.id,
        source: "MANUAL" as any,
        platform: platform as any,
        postedAt: postedAt || undefined,
        url: body.url || undefined,
        contentText: body.contentText,
        hashtags: hashtags.length ? (hashtags as any) : undefined,
        imageUrls: body.imageUrls?.length ? (body.imageUrls as any) : undefined,
        metrics: metrics || undefined,
      },
    });

    if (body.analyze) {
      const analysis = await analyzePromoPost({ userId: req.user!.id, postId: post.id });
      return res.json({ post, analysis });
    }

    return res.json({ post });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

router.put("/posts/:id", requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id || "");
    if (!id) return res.status(400).json({ error: "Missing id" });

    const body = UpdatePromoPostSchema.parse(req.body);

    // Ensure ownership
    const exists = await prisma.promoPost.findFirst({ where: { id, userId: req.user!.id }, select: { id: true } });
    if (!exists) return res.status(404).json({ error: "Promo post not found" });

    const data: any = {};
    if (body.platform) data.platform = normalizePlatform(body.platform);
    if (body.postedAt !== undefined) {
      const d = normalizeOptionalDate(body.postedAt);
      data.postedAt = d || null;
    }
    if (body.url !== undefined) data.url = body.url || null;
    if (body.contentText !== undefined) data.contentText = body.contentText;

    if (body.hashtags !== undefined) {
      const tags = Array.isArray(body.hashtags) ? body.hashtags : [];
      data.hashtags = tags.length ? (tags as any) : null;
    }

    if (body.imageUrls !== undefined) {
      const urls = Array.isArray(body.imageUrls) ? body.imageUrls : [];
      data.imageUrls = urls.length ? (urls as any) : null;
    }

    if (body.metrics !== undefined) {
      const metrics = sanitizeMetrics(body.metrics);
      data.metrics = metrics || null;
    }

    const post = await prisma.promoPost.update({ where: { id }, data });

    return res.json({ post });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

router.delete("/posts/:id", requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id || "");
    if (!id) return res.status(400).json({ error: "Missing id" });

    const exists = await prisma.promoPost.findFirst({ where: { id, userId: req.user!.id }, select: { id: true } });
    if (!exists) return res.status(404).json({ error: "Promo post not found" });

    await prisma.promoPost.delete({ where: { id } });

    return res.json({ ok: true });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

// --- Analysis endpoints ---

router.post("/posts/:id/analyze", requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id || "");
    if (!id) return res.status(400).json({ error: "Missing id" });

    const analysis = await analyzePromoPost({ userId: req.user!.id, postId: id });
    return res.json(analysis);
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

router.get("/posts/:id/analysis/latest", requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id || "");
    if (!id) return res.status(400).json({ error: "Missing id" });

    const analysis = await getLatestPromoPostAnalysis({ userId: req.user!.id, postId: id });
    return res.json({ analysis });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

router.get("/analysis/aggregate", requireAuth, async (req: AuthRequest, res) => {
  try {
    const platformRaw = String(req.query.platform || "ALL");
    const platformParsed = PlatformSchema.safeParse(platformRaw);
    const platform = platformParsed.success ? platformParsed.data : "ALL";

    const analysis = await aggregatePromoAnalysis({ userId: req.user!.id, platform: String(platform) });
    return res.json(analysis);
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || "Bad Request" });
  }
});

export default router;
