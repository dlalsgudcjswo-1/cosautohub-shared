import { Router } from "express";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { queuePersonalCollectForUser } from "../services/collectors/personalCollect";

const router = Router();

// User-triggered personal collection (based on onboarding/profile)
router.post("/personal", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;

  try {
    const r = await queuePersonalCollectForUser(user.id);
    if (!r.queued) {
      return res.status(400).json({ ok: false, queued: false, skipped: r.skipped, error: r.error });
    }
    return res.json({ ok: true, queued: true, runId: r.runId });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err?.message || err) });
  }
});

export default router;
