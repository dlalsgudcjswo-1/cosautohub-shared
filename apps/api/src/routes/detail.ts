import express from "express";
import { z } from "zod";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { analyzeDetailPage } from "../services/detailPageAnalysis";

const router = express.Router();

const ImageInputSchema = z
  .object({
    mimeType: z.string().trim().min(3).max(80),
    dataBase64: z.string().min(20).max(12_000_000),
    name: z.string().trim().max(160).optional().nullable(),
  })
  .strict();

const AnalyzeDetailRequestSchema = z
  .object({
    text: z.string().max(10_000),
    imageUrls: z.array(z.string().url()).max(10).optional().nullable(),
    // Base64 inline images (MVP)
    images: z.array(ImageInputSchema).max(6).optional().nullable(),
  })
  .strict();

router.post("/analyze", requireAuth, async (req: AuthRequest, res) => {
  const parsed = AnalyzeDetailRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
  }

  try {
    const result = await analyzeDetailPage({ userId: req.user!.id, input: parsed.data });
    return res.json(result);
  } catch (err: any) {
    const msg = err?.message ? String(err.message) : "Detail page analysis failed";
    console.error("[detail/analyze] error", err);
    return res.status(500).json({ error: msg });
  }
});

export default router;
