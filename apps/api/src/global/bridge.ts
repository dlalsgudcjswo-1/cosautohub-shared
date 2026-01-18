import { Prisma, PrismaClient } from "@prisma/client";
import { sha1 } from "../utils/sha1";
import { logLine, maskConnString, parseBool, parseIntEnv, sleep } from "./lib";

// Advisory lock key for bridge (separate from collector)
const LOCK_ID = 91345011;

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ROWS = 200;

type GlobalPostRow = {
  platform: string;
  external_id: string;
  shortcode: string | null;
  permalink: string | null;
  influencer_handle: string | null;
  influencer_profile_url: string | null;
  media_type: string | null;
  posted_at: Date | null;
  caption: string | null;
  metric_date_key: Date | null;
  like_count: number | null;
  comment_count: number | null;
  view_count: number | null;
  play_count: number | null;
  reach_count: number | null;
  impression_count: number | null;
  saved_count: number | null;
  updated_at: Date | null;
};

function buildInstagramPostUrl(row: GlobalPostRow): string | null {
  const permalink = String(row.permalink || "").trim();
  if (permalink) return permalink;
  const sc = String(row.shortcode || "").trim();
  if (sc) return `https://www.instagram.com/p/${encodeURIComponent(sc)}/`;
  return null;
}

async function createDbClient(): Promise<PrismaClient> {
  const url = String(process.env.BRIDGE_DB_URL || process.env.DATABASE_URL || "").trim();
  if (!url) {
    throw new Error("DATABASE_URL is not set (or BRIDGE_DB_URL)");
  }
  const prisma = new PrismaClient({
    datasources: {
      db: { url },
    },
  });

  process.on("SIGINT", async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    await prisma.$disconnect();
    process.exit(0);
  });

  return prisma;
}

async function isViewsReady(prisma: PrismaClient): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<Array<{ ok: number }>>`
      SELECT 1 as ok
      FROM information_schema.views
      WHERE table_schema = 'public'
        AND table_name IN ('v_global_influencers_latest', 'v_global_instagram_posts_latest')
      LIMIT 1
    `;
    return rows.length > 0;
  } catch {
    return false;
  }
}

async function tryAdvisoryLock(prisma: PrismaClient): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_lock(${LOCK_ID}) as locked
  `;
  return Boolean(rows?.[0]?.locked);
}

async function releaseAdvisoryLock(prisma: PrismaClient): Promise<void> {
  try {
    await prisma.$executeRaw`
      SELECT pg_advisory_unlock(${LOCK_ID})
    `;
  } catch {
    // ignore
  }
}

async function fetchLatestPosts(prisma: PrismaClient, limit: number): Promise<GlobalPostRow[]> {
  // NOTE: view contract (public) only; does not require Prisma models for global schema.
  return await prisma.$queryRaw<GlobalPostRow[]>`
    SELECT *
    FROM public.v_global_instagram_posts_latest
    ORDER BY COALESCE(metric_date_key, posted_at::date, CURRENT_DATE) DESC NULLS LAST,
             updated_at DESC NULLS LAST
    LIMIT ${limit}
  `;
}

async function upsertProjectedContent(prisma: PrismaClient, rows: GlobalPostRow[]): Promise<number> {
  let upserted = 0;

  for (const r of rows) {
    const url = buildInstagramPostUrl(r);
    if (!url) continue;

    const influencerHandle = String(r.influencer_handle || "").trim();
    const title = influencerHandle ? `@${influencerHandle} Instagram` : "Instagram";
    const summary = String(r.caption || "").trim();

    // 1) RawItem
    const rawItem = await prisma.rawItem.upsert({
      where: { url },
      create: {
        url,
        primarySource: "INSTAGRAM",
        sources: ["INSTAGRAM"],
        title,
        snippet: summary ? summary.slice(0, 500) : null,
        contentText: summary || null,
        occurredAt: (r.posted_at as any) || new Date(),
        meta: {
          global: {
            external_id: r.external_id,
            metric_date_key: r.metric_date_key,
            like_count: r.like_count,
            comment_count: r.comment_count,
          },
        },
        raw: r as any,
      },
      update: {
        title,
        snippet: summary ? summary.slice(0, 500) : null,
        contentText: summary || null,
        occurredAt: (r.posted_at as any) || undefined,
        meta: {
          global: {
            external_id: r.external_id,
            metric_date_key: r.metric_date_key,
            like_count: r.like_count,
            comment_count: r.comment_count,
          },
        } as any,
        raw: r as any,
      },
      select: { id: true },
    });

    // 2) ContentItem (projection)
    const uid = sha1(`instagram|${r.external_id}|${url}`);
    const content = await prisma.contentItem.upsert({
      where: { url },
      create: {
        uid,
        userId: null,
        source: "INSTAGRAM",
        title,
        summary: summary ? summary.slice(0, 1000) : null,
        url,
        query: "global_bridge",
        publishedAt: (r.posted_at as any) || null,
        raw: {
          global: {
            external_id: r.external_id,
            metric_date_key: r.metric_date_key,
            like_count: r.like_count,
            comment_count: r.comment_count,
            view_count: r.view_count,
            play_count: r.play_count,
            saved_count: r.saved_count,
          },
        } as any,
        rawItemId: rawItem.id,
      },
      update: {
        title,
        summary: summary ? summary.slice(0, 1000) : null,
        publishedAt: (r.posted_at as any) || undefined,
        raw: {
          global: {
            external_id: r.external_id,
            metric_date_key: r.metric_date_key,
            like_count: r.like_count,
            comment_count: r.comment_count,
            view_count: r.view_count,
            play_count: r.play_count,
            saved_count: r.saved_count,
          },
        } as any,
        rawItemId: rawItem.id,
      },
      select: { id: true },
    });

    // 3) Influencer + map (optional)
    if (influencerHandle) {
      const influencer = await prisma.influencer.upsert({
        where: { platform_handle: { platform: "INSTAGRAM", handle: influencerHandle } } as any,
        create: {
          platform: "INSTAGRAM",
          handle: influencerHandle,
          displayName: influencerHandle,
          url: r.influencer_profile_url || null,
          followerCount: null,
          avatarUrl: null,
          role: "INFLUENCER",
        },
        update: {
          url: r.influencer_profile_url || undefined,
          displayName: influencerHandle,
          role: "INFLUENCER",
        },
        select: { id: true },
      });

      await prisma.influencerContentMap.upsert({
        where: { influencerId_contentId: { influencerId: influencer.id, contentId: content.id } } as any,
        create: { influencerId: influencer.id, contentId: content.id, role: "AUTHOR" },
        update: { role: "AUTHOR" },
      });
    }

    upserted += 1;
  }

  return upserted;
}

async function tick(prisma: PrismaClient): Promise<void> {
  const dbUrl = process.env.BRIDGE_DB_URL || process.env.DATABASE_URL;
  logLine("[global-bridge]", "tick", { db: maskConnString(dbUrl) });

  const ready = await isViewsReady(prisma);
  if (!ready) {
    logLine("[global-bridge]", "views not ready (apply ops/db/global_schema.sql). staying idle.");
    return;
  }

  const locked = await tryAdvisoryLock(prisma);
  if (!locked) {
    logLine("[global-bridge]", "skip: another bridge holds the lock");
    return;
  }

  try {
    const maxRows = parseIntEnv(process.env.GLOBAL_BRIDGE_MAX_ROWS, DEFAULT_MAX_ROWS);
    const rows = await fetchLatestPosts(prisma, maxRows);

    if (!rows.length) {
      logLine("[global-bridge]", "no rows to project");
      return;
    }

    const projected = await upsertProjectedContent(prisma, rows);
    logLine("[global-bridge]", "projection complete", { rows: rows.length, projected });
  } finally {
    await releaseAdvisoryLock(prisma);
  }
}

async function main() {
  const enable = parseBool(process.env.GLOBAL_BRIDGE_ENABLE, true);
  const intervalMs = parseIntEnv(process.env.GLOBAL_BRIDGE_INTERVAL_MS, DEFAULT_INTERVAL_MS);

  if (!enable) {
    logLine("[global-bridge]", "GLOBAL_BRIDGE_ENABLE=false (idle loop)");
  }

  let prisma: PrismaClient | null = null;

  while (true) {
    try {
      if (!prisma) prisma = await createDbClient();

      if (enable) {
        await tick(prisma);
      }
    } catch (e) {
      const msg = String((e as any)?.message || e);
      logLine("[global-bridge]", "fatal tick error (will retry)", { error: msg.slice(0, 400) });
      try {
        await prisma?.$disconnect();
      } catch {
        // ignore
      }
      prisma = null;
    }

    await sleep(intervalMs);
  }
}

main().catch((e) => {
  const msg = String((e as any)?.message || e);
  logLine("[global-bridge]", "unhandled main error", { error: msg.slice(0, 400) });
  setInterval(() => {}, 60_000);
});
