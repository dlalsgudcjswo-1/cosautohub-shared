import express from "express";
import { z } from "zod";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { analyzeItem } from "../services/itemAnalysis";
import { prisma } from "../prisma";

const router = express.Router();

const ImageInputSchema = z
  .object({
    mimeType: z.string().trim().min(3).max(80),
    dataBase64: z.string().min(20).max(12_000_000),
    name: z.string().trim().max(160).optional().nullable(),
  })
  .strict();

const AnalyzeItemRequestSchema = z
  .object({
    productName: z.string().trim().min(1).max(120),
    category: z.string().trim().max(80).optional().nullable(),
    ingredientsOrFeaturesText: z.string().max(10_000).optional().nullable(),
    targetCustomer: z.string().trim().max(300).optional().nullable(),
    imageUrls: z.array(z.string().url()).max(10).optional().nullable(),
    // Base64 inline images (preferred for MVP until signed uploads are wired).
    images: z.array(ImageInputSchema).max(6).optional().nullable(),
  })
  .strict();

router.post("/analyze", requireAuth, async (req: AuthRequest, res) => {
  const parsed = AnalyzeItemRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid request",
      details: parsed.error.flatten(),
    });
  }

  try {
    const result = await analyzeItem({ userId: req.user!.id, input: parsed.data });
    return res.json(result);
  } catch (err: any) {
    const msg = err?.message ? String(err.message) : "Item analysis failed";
    console.error("[items/analyze] error", err);
    return res.status(500).json({ error: msg });
  }
});

// --- Item analysis history (for "one-click reuse" UX) ---
// NOTE: Returns only sanitized inputs (base64 image blobs are not stored).

router.get("/history", requireAuth, async (req: AuthRequest, res) => {
  const limit = Math.max(1, Math.min(50, parseInt(String(req.query.limit || "20"), 10) || 20));

  try {
    const rows = await prisma.itemAnalysis.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        createdAt: true,
        inputHash: true,
        input: true,
      },
    });

    const items = rows
      .map((r) => {
        const input: any = r.input || {};
        const images = Array.isArray(input?.images) ? input.images : [];
        return {
          id: r.id,
          createdAt: r.createdAt,
          inputHash: `sha1:${r.inputHash}`,
          productName: typeof input?.productName === "string" ? input.productName : "",
          category: typeof input?.category === "string" ? input.category : null,
          hasImages: images.length > 0,
          imagesCount: images.length,
        };
      })
      .filter((x) => x.productName);

    return res.json({ items });
  } catch (err: any) {
    console.error("[items/history] error", err);
    return res.status(500).json({ error: "Failed to load history" });
  }
});

router.get("/history/latest", requireAuth, async (req: AuthRequest, res) => {
  try {
    const row = await prisma.itemAnalysis.findFirst({
      where: { userId: req.user!.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, input: true, result: true },
    });

    if (!row) return res.json({ item: null });
    return res.json({
      item: {
        id: row.id,
        createdAt: row.createdAt,
        input: row.input,
        result: row.result,
      },
    });
  } catch (err: any) {
    console.error("[items/history/latest] error", err);
    return res.status(500).json({ error: "Failed to load latest analysis" });
  }
});

router.get("/history/:id", requireAuth, async (req: AuthRequest, res) => {
  const id = String(req.params.id || "").trim();
  if (!id) return res.status(400).json({ error: "Missing id" });

  try {
    const row = await prisma.itemAnalysis.findFirst({
      where: { id, userId: req.user!.id },
      select: { id: true, createdAt: true, input: true, result: true },
    });
    if (!row) return res.status(404).json({ error: "Not found" });

    return res.json({
      item: {
        id: row.id,
        createdAt: row.createdAt,
        input: row.input,
        result: row.result,
      },
    });
  } catch (err: any) {
    console.error("[items/history/:id] error", err);
    return res.status(500).json({ error: "Failed to load analysis" });
  }
});

export default router;
