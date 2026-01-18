import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { queuePersonalCollectForUser } from "../services/collectors/personalCollect";

const router = Router();

const SnsLink = z.object({
  type: z.string().min(1).max(50),
  url: z.string().min(1).max(2048),
});

const ProfileBody = z.object({
  brandName: z.string().max(200).optional().nullable(),
  keywords: z.array(z.string().max(50)).optional(),
  category: z.array(z.string().max(50)).optional(),
  targetIssues: z.array(z.string().max(50)).optional(),
  targetAudience: z.string().max(200).optional().nullable(),
  snsLinks: z.array(SnsLink).optional(),

  productName: z.string().max(200).optional().nullable(),
  productCategory: z.string().max(200).optional().nullable(),
  productIngredients: z.string().max(2000).optional().nullable(),
  productFeatures: z.string().max(2000).optional().nullable(),

  salesChannels: z.array(z.string().max(50)).optional(),
  referenceBrand: z.string().max(200).optional().nullable(),
  referenceBrandLink: z.string().max(2048).optional().nullable(),

  goals: z.array(z.string().max(100)).optional(),
  customGoal: z.string().max(200).optional().nullable(),
});

router.get("/me", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const profile = await prisma.userProfile.findUnique({ where: { userId: user.id } });
  return res.json({ user, profile });
});

router.put("/me", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const parsed = ProfileBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
  }

  const data = parsed.data;

  const profile = await prisma.userProfile.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      brandName: data.brandName ?? null,
      keywords: data.keywords ?? undefined,
      category: data.category ?? undefined,
      targetIssues: data.targetIssues ?? undefined,
      targetAudience: data.targetAudience ?? null,
      snsLinks: data.snsLinks ?? undefined,

      productName: data.productName ?? null,
      productCategory: data.productCategory ?? null,
      productIngredients: data.productIngredients ?? null,
      productFeatures: data.productFeatures ?? null,

      salesChannels: data.salesChannels ?? undefined,
      referenceBrand: data.referenceBrand ?? null,
      referenceBrandLink: data.referenceBrandLink ?? null,

      goals: data.goals ?? undefined,
      customGoal: data.customGoal ?? null,
    },
    update: {
      brandName: data.brandName ?? undefined,
      keywords: data.keywords ?? undefined,
      category: data.category ?? undefined,
      targetIssues: data.targetIssues ?? undefined,
      targetAudience: data.targetAudience ?? undefined,
      snsLinks: data.snsLinks ?? undefined,

      productName: data.productName ?? undefined,
      productCategory: data.productCategory ?? undefined,
      productIngredients: data.productIngredients ?? undefined,
      productFeatures: data.productFeatures ?? undefined,

      salesChannels: data.salesChannels ?? undefined,
      referenceBrand: data.referenceBrand ?? undefined,
      referenceBrandLink: data.referenceBrandLink ?? undefined,

      goals: data.goals ?? undefined,
      customGoal: data.customGoal ?? undefined,
    },
  });

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: { onboardingComplete: true },
  });

  // Kick off an immediate personal collect so the user sees data right away.
  // This will create a PERSONAL CollectorRun and execute it in the background.
  let personalCollectRunId: string | null = null;
  try {
    const q = await queuePersonalCollectForUser(user.id);
    if (q.queued) personalCollectRunId = q.runId;
  } catch (err) {
    console.error("[profile] queuePersonalCollectForUser failed", err);
  }

  return res.json({
    user: {
      id: updatedUser.id,
      email: updatedUser.email,
      name: updatedUser.name,
      onboardingComplete: updatedUser.onboardingComplete,
    },
    profile,
    personalCollectQueued: Boolean(personalCollectRunId),
    personalCollectRunId,
  });
});

export default router;
