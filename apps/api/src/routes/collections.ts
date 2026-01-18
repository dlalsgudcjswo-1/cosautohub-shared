import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { queueCustomCollectForCollection } from "../services/collectors/customCollect";

const router = Router();

const SourceEnum = z.enum(["NAVER_NEWS", "NAVER_BLOG", "NAVER_SHOP", "NAVER_CAFE", "NAVER_KIN", "NAVER_WEBKR", "YOUTUBE", "GOOGLE_CSE", "GOOGLE_KG"]);

const CreateBody = z.object({
  name: z.string().min(1).max(100),
  queries: z.array(z.string().min(1).max(80)).min(1).max(10),
  sources: z.array(SourceEnum).min(1).max(3).optional(),
  targetCount: z.number().int().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
});

const UpdateBody = CreateBody.partial();

function jsonArrayOrEmpty(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
}

router.get("/", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;

  const [collections, groupedCounts] = await Promise.all([
    prisma.userCollection.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      include: {
        runs: {
          orderBy: { startedAt: "desc" },
          take: 1,
          select: {
            id: true,
            type: true,
            status: true,
            startedAt: true,
            finishedAt: true,
            meta: true,
          },
        },
      },
    }),
    prisma.contentItem.groupBy({
      by: ["collectionId"],
      where: { userId: user.id, collectionId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const countMap = new Map<string, number>();
  for (const row of groupedCounts) {
    if (row.collectionId) countMap.set(row.collectionId, row._count._all);
  }

  const items = collections.map((c) => {
    const queries = jsonArrayOrEmpty(c.queries);
    const sources = jsonArrayOrEmpty(c.sources);
    const lastRun = c.runs?.[0] ?? null;

    return {
      id: c.id,
      name: c.name,
      queries,
      sources,
      targetCount: c.targetCount,
      enabled: c.enabled,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      itemsCount: countMap.get(c.id) ?? 0,
      lastRun,
    };
  });

  return res.json({ items });
});

router.post("/", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const parsed = CreateBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
  }

  const data = parsed.data;
  const created = await prisma.userCollection.create({
    data: {
      userId: user.id,
      name: data.name,
      queries: data.queries,
      sources: data.sources ?? ["NAVER_NEWS", "NAVER_BLOG"],
      targetCount: data.targetCount ?? 20,
      enabled: data.enabled ?? true,
    },
  });

  return res.json({
    item: {
      id: created.id,
      name: created.name,
      queries: jsonArrayOrEmpty(created.queries),
      sources: jsonArrayOrEmpty(created.sources),
      targetCount: created.targetCount,
      enabled: created.enabled,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    },
  });
});

router.put("/:id", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = String(req.params.id || "");

  const parsed = UpdateBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
  }

  const existing = await prisma.userCollection.findFirst({ where: { id, userId: user.id } });
  if (!existing) {
    return res.status(404).json({ error: "Not found" });
  }

  const data = parsed.data;

  const updated = await prisma.userCollection.update({
    where: { id },
    data: {
      name: data.name ?? undefined,
      queries: data.queries ?? undefined,
      sources: data.sources ?? undefined,
      targetCount: data.targetCount ?? undefined,
      enabled: data.enabled ?? undefined,
    },
  });

  return res.json({
    item: {
      id: updated.id,
      name: updated.name,
      queries: jsonArrayOrEmpty(updated.queries),
      sources: jsonArrayOrEmpty(updated.sources),
      targetCount: updated.targetCount,
      enabled: updated.enabled,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    },
  });
});

router.delete("/:id", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = String(req.params.id || "");

  const existing = await prisma.userCollection.findFirst({ where: { id, userId: user.id } });
  if (!existing) {
    return res.status(404).json({ error: "Not found" });
  }

  await prisma.userCollection.delete({ where: { id } });
  return res.json({ ok: true });
});

router.post("/:id/run", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = String(req.params.id || "");

  const r = await queueCustomCollectForCollection(user.id, id);
  if (!r.queued) {
    return res.status(400).json({ ok: false, error: r.error });
  }

  return res.json({ ok: true, queued: true, runId: r.runId });
});

export default router;
