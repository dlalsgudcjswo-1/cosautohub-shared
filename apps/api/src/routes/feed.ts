import { Router } from "express";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";

const router = Router();

function clampInt(value: any, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function parseKeywordCategoryParam(value: any):
  | "INGREDIENT"
  | "EFFICACY"
  | "ISSUE"
  | "PRODUCT_TYPE"
  | "AUDIENCE"
  | "BRAND"
  | "OTHER"
  | null {
  const v = String(value ?? "").trim().toUpperCase();
  if (!v) return null;
  const allowed = new Set([
    "INGREDIENT",
    "EFFICACY",
    "ISSUE",
    "PRODUCT_TYPE",
    "AUDIENCE",
    "BRAND",
    "OTHER",
  ]);
  return allowed.has(v) ? (v as any) : null;
}

router.get("/global", requireAuth, async (req: AuthRequest, res) => {
  const limit = clampInt((req.query.limit as any), 50, 1, 200);
  const page = clampInt((req.query.page as any), 1, 1, 5000);
  const skip = (page - 1) * limit;

  const keywordCategory = parseKeywordCategoryParam(req.query.keywordCategory);

  const where = keywordCategory
    ? { userId: null, keywords: { some: { category: keywordCategory } } }
    : { userId: null };

  const [items, total] = await Promise.all([
    prisma.contentItem.findMany({
      where,
      orderBy: { collectedAt: "desc" },
      skip,
      take: limit,
      select: {
        id: true,
        uid: true,
        userId: true,
        collectionId: true,
        collection: { select: { id: true, name: true } },
        source: true,
        title: true,
        summary: true,
        url: true,
        query: true,
        publishedAt: true,
        collectedAt: true,
        keywords: {
          take: 5,
          orderBy: { weight: "desc" },
          select: { keyword: true, category: true, type: true, weight: true },
        },
      },
    }),
    prisma.contentItem.count({ where }),
  ]);

  return res.json({ page, limit, total, items });
});

router.get("/personal", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const limit = clampInt((req.query.limit as any), 10, 1, 200);
  const page = clampInt((req.query.page as any), 1, 1, 5000);
  const skip = (page - 1) * limit;

  const collectionId = req.query.collectionId ? String(req.query.collectionId) : "";

  const keywordCategory = parseKeywordCategoryParam(req.query.keywordCategory);

  const baseWhere = collectionId
    ? { userId: user.id, collectionId }
    : { userId: user.id };

  const where = keywordCategory
    ? { ...baseWhere, keywords: { some: { category: keywordCategory } } }
    : baseWhere;

  const [items, total] = await Promise.all([
    prisma.contentItem.findMany({
      where,
      orderBy: { collectedAt: "desc" },
      skip,
      take: limit,
      select: {
        id: true,
        uid: true,
        userId: true,
        collectionId: true,
        collection: { select: { id: true, name: true } },
        source: true,
        title: true,
        summary: true,
        url: true,
        query: true,
        publishedAt: true,
        collectedAt: true,
        keywords: {
          take: 5,
          orderBy: { weight: "desc" },
          select: { keyword: true, category: true, type: true, weight: true },
        },
      },
    }),
    prisma.contentItem.count({ where }),
  ]);

  return res.json({ page, limit, total, items });
});

// Content detail for keyword highlight + inspection.
router.get("/item/:id", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = String(req.params.id || "").trim();
  if (!id) return res.status(400).json({ error: "id is required" });

  const item = await prisma.contentItem.findFirst({
    where: {
      id,
      OR: [{ userId: null }, { userId: user.id }],
    },
    select: {
      id: true,
      uid: true,
      userId: true,
      collectionId: true,
      collection: { select: { id: true, name: true } },
      source: true,
      title: true,
      summary: true,
      url: true,
      query: true,
      publishedAt: true,
      collectedAt: true,
      contentText: true,
      keywords: {
        take: 30,
        orderBy: { weight: "desc" },
        select: { keyword: true, category: true, type: true, weight: true },
      },
    },
  });

  if (!item) return res.status(404).json({ error: "not found" });

  return res.json(item);
});

export default router;
