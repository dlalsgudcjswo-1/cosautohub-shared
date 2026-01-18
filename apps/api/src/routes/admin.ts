import { Router } from "express";
import { requireAdminToken } from "../middleware/admin";
import { collectGlobalDaily } from "../services/collectors/globalCollect";
import { collectPersonalForAllUsers, collectPersonalForUser } from "../services/collectors/personalCollect";
import { collectCustomForAllEnabledCollections } from "../services/collectors/customCollect";
import { exportSnapshot } from "../services/snapshotExport";
import { prisma } from "../prisma";
import { extractKeywordsForContent } from "../services/keywords";

const router = Router();

router.post("/collect/global", requireAdminToken, async (req, res) => {
  try {
    const r = await collectGlobalDaily();
    return res.json({ ok: true, result: r });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

router.post("/collect/personal/all", requireAdminToken, async (req, res) => {
  try {
    const r = await collectPersonalForAllUsers();
    return res.json({ ok: true, result: r });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

router.post("/collect/personal/:userId", requireAdminToken, async (req, res) => {
  try {
    const userId = String(req.params.userId || "");
    const r = await collectPersonalForUser(userId);
    return res.json({ ok: true, result: r });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

router.post("/collect/custom/all", requireAdminToken, async (req, res) => {
  try {
    const r = await collectCustomForAllEnabledCollections();
    return res.json({ ok: true, result: r });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

// STEP02: CSV snapshots are exported from DB (SoT) only.
router.post("/snapshots/export", requireAdminToken, async (req, res) => {
  try {
    const r = await exportSnapshot();
    return res.json({ ok: true, result: r });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

// STEP03: Backfill / reindex keywords for existing content (useful after code updates).
//
// Examples:
//   POST /api/admin/keywords/reindex?scope=all&limit=500
//   POST /api/admin/keywords/reindex?scope=global
//   POST /api/admin/keywords/reindex?scope=personal
router.post("/keywords/reindex", requireAdminToken, async (req, res) => {
  try {
    const scope = String(req.query.scope || "all").toLowerCase();
    const limit = Math.max(1, Math.min(5000, parseInt(String(req.query.limit || "500"), 10) || 500));

    const where: any =
      scope === "global" ? { userId: null } : scope === "personal" ? { userId: { not: null } } : {};

    const contents = await prisma.contentItem.findMany({
      where,
      orderBy: { collectedAt: "desc" },
      take: limit,
      select: {
        id: true,
        title: true,
        summary: true,
        contentText: true,
      },
    });

    let processed = 0;
    let keywordsWritten = 0;

    for (const c of contents) {
      const extracted = extractKeywordsForContent({
        title: c.title,
        summary: c.summary || "",
        contentText: c.contentText || "",
        maxKeywords: 30,
      });

      await prisma.$transaction(async (tx) => {
        await tx.contentKeyword.deleteMany({ where: { contentId: c.id } });
        if (extracted.length) {
          await tx.contentKeyword.createMany({
            data: extracted.map((k) => ({
              contentId: c.id,
              keyword: k.keyword,
              type: k.type,
              category: k.category,
              weight: k.weight,
            })),
          });
        }
      });

      processed += 1;
      keywordsWritten += extracted.length;
    }

    return res.json({ ok: true, result: { scope, limit, processed, keywordsWritten } });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

export default router;
