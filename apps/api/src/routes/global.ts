import express from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";

const router = express.Router();

function clampInt(v: any, def: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

router.get("/influencers", async (req, res) => {
  const platform = String(req.query.platform || "").trim().toUpperCase();
  const limit = clampInt(req.query.limit, 200, 1, 1000);

  try {
    const platformFilter = platform ? Prisma.sql`WHERE platform = ${platform}` : Prisma.sql``;

    const rows = await prisma.$queryRaw<any[]>`
      SELECT *
      FROM public.v_global_influencers_latest
      ${platformFilter}
      ORDER BY followers_count DESC NULLS LAST, updated_at DESC NULLS LAST
      LIMIT ${limit}
    `;

    return res.json({ ok: true, rows });
  } catch (e) {
    const msg = String((e as any)?.message || e);
    // View가 아직 없거나(global_schema.sql 미적용) 일시적인 경우에도 서버가 죽지 않게 빈 배열로 응답
    return res.status(200).json({ ok: false, error: "GLOBAL_VIEW_NOT_READY", message: msg.slice(0, 200), rows: [] });
  }
});

router.get("/posts", async (req, res) => {
  const limit = clampInt(req.query.limit, 200, 1, 1000);
  const handle = String(req.query.handle || "").trim().toLowerCase();

  try {
    const handleFilter = handle ? Prisma.sql`WHERE influencer_handle = ${handle}` : Prisma.sql``;

    const rows = await prisma.$queryRaw<any[]>`
      SELECT *
      FROM public.v_global_instagram_posts_latest
      ${handleFilter}
      ORDER BY COALESCE(metric_date_key, posted_at::date, CURRENT_DATE) DESC NULLS LAST,
               updated_at DESC NULLS LAST
      LIMIT ${limit}
    `;

    return res.json({ ok: true, rows });
  } catch (e) {
    const msg = String((e as any)?.message || e);
    return res.status(200).json({ ok: false, error: "GLOBAL_VIEW_NOT_READY", message: msg.slice(0, 200), rows: [] });
  }
});

export default router;
