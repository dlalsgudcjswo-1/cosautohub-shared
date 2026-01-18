import { Router } from "express";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";

const router = Router();

function clampInt(value: any, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

router.get("/", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;

  const limit = clampInt((req.query.limit as any), 20, 1, 100);
  const page = clampInt((req.query.page as any), 1, 1, 5000);
  const skip = (page - 1) * limit;

  const type = (req.query.type ? String(req.query.type) : "").toUpperCase();

  let where: any = undefined;
  if (type === "GLOBAL") {
    where = { type: "GLOBAL" };
  } else if (type === "PERSONAL" || type === "CUSTOM") {
    where = { type, userId: user.id };
  } else if (type) {
    // Unknown type
    return res.status(400).json({ error: "Invalid type" });
  } else {
    where = {
      OR: [{ type: "GLOBAL" }, { userId: user.id }],
    };
  }

  const [runs, total] = await Promise.all([
    prisma.collectorRun.findMany({
      where,
      orderBy: { startedAt: "desc" },
      skip,
      take: limit,
      include: {
        collection: {
          select: { id: true, name: true },
        },
      },
    }),
    prisma.collectorRun.count({ where }),
  ]);

  return res.json({ page, limit, total, runs });
});

router.get("/:id", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = String(req.params.id || "");

  const run = await prisma.collectorRun.findUnique({
    where: { id },
    include: {
      collection: {
        select: { id: true, name: true },
      },
    },
  });

  if (!run) {
    return res.status(404).json({ error: "Not found" });
  }

  if (run.type !== "GLOBAL" && run.userId !== user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }

  return res.json({ run });
});

export default router;
