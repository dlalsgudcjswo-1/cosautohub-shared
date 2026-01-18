import path from "path";
import os from "os";
import { Prisma, PrismaClient } from "@prisma/client";
import { buildCollectorEnv } from "../services/collectors/collectorEnv";
import { runPythonScript } from "../services/collectors/pythonRunner";
import { ensureDir, findNewestChildDir } from "../services/collectors/fsHelpers";
import { parseGoogleCseRows, type NormalizedItem } from "../services/collectors/parsers";
import { readJsonl } from "../utils/jsonl";
import { logLine, maskConnString, parseBool, parseIntEnv, sleep } from "./lib";

// Advisory lock key for collector
const LOCK_ID = 91345010;

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;

type SeedRow = {
  handle: string;
  profileUrl: string;
  rawRef: Record<string, unknown>;
};

type AdapterInfluencerMetrics = {
  date_key?: string;
  followers_count?: number;
  following_count?: number;
  posts_count?: number;
  engagement_rate?: number;
  meta?: Record<string, unknown>;
};

type AdapterInfluencer = {
  handle: string;
  profile_url?: string;
  display_name?: string;
  bio?: string;
  avatar_url?: string;
  is_verified?: boolean;
  external_id?: string;
  metrics?: AdapterInfluencerMetrics;
  raw_ref?: Record<string, unknown>;
};

type AdapterPostMetrics = {
  date_key?: string;
  like_count?: number;
  comment_count?: number;
  view_count?: number;
  play_count?: number;
  reach_count?: number;
  impression_count?: number;
  saved_count?: number;
  meta?: Record<string, unknown>;
};

type AdapterPost = {
  external_id: string;
  influencer_handle: string;
  shortcode?: string;
  permalink?: string;
  caption?: string;
  media_type?: string;
  posted_at?: string;
  metrics?: AdapterPostMetrics;
  raw?: Record<string, unknown>;
};

type AdapterResult = {
  influencers: AdapterInfluencer[];
  posts: AdapterPost[];
};

interface InstagramAdapter {
  name: string;
  enrich(handles: string[]): Promise<AdapterResult>;
}

class NoopInstagramAdapter implements InstagramAdapter {
  public readonly name = "noop";
  async enrich(_handles: string[]): Promise<AdapterResult> {
    return { influencers: [], posts: [] };
  }
}

class VendorInstagramAdapter implements InstagramAdapter {
  public readonly name = "vendor";
  constructor(
    private readonly endpoint: string,
    private readonly apiKey?: string
  ) {}

  async enrich(handles: string[]): Promise<AdapterResult> {
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({ platform: "INSTAGRAM", handles }),
    });

    if (!res.ok) {
      throw new Error(`vendor adapter http ${res.status}`);
    }

    const data = (await res.json()) as Partial<AdapterResult> | null;
    const influencers = Array.isArray(data?.influencers) ? data!.influencers : [];
    const posts = Array.isArray(data?.posts) ? data!.posts : [];

    return {
      influencers: influencers as AdapterInfluencer[],
      posts: posts as AdapterPost[],
    };
  }
}

function getInstagramAdapter(): InstagramAdapter {
  const mode = String(process.env.GLOBAL_IG_ADAPTER ?? "noop").trim().toLowerCase();

  if (mode === "vendor") {
    const endpoint = String(process.env.GLOBAL_IG_VENDOR_ENDPOINT ?? "").trim();
    const apiKey = String(process.env.GLOBAL_IG_VENDOR_API_KEY ?? "").trim();

    if (!endpoint) {
      logLine("enrich adapter=vendor requested but GLOBAL_IG_VENDOR_ENDPOINT missing; fallback to noop");
      return new NoopInstagramAdapter();
    }

    return new VendorInstagramAdapter(endpoint, apiKey || undefined);
  }

  return new NoopInstagramAdapter();
}

function isoDateKeyUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function hasGoogleCseCreds(env: Record<string, string>): boolean {
  // collectorEnv.ts normalizes to GOOGLE_CSE_API_KEY / GOOGLE_CSE_CX
  // but keep backward compat as well.
  return Boolean(
    (env.GOOGLE_CSE_API_KEY && env.GOOGLE_CSE_CX) ||
      (env.COSRADAR_GOOGLE_CSE_APIKEY && env.COSRADAR_GOOGLE_CSE_CX)
  );
}

function normalizeInstagramHandle(handle: string): string | null {
  const h = handle.trim().toLowerCase();
  if (!h) return null;
  if (h.length > 30) return null;
  if (!/^[a-z0-9._]+$/.test(h)) return null;
  return h;
}

function extractInstagramHandleFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (!(host === "instagram.com" || host.endsWith(".instagram.com"))) return null;

    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length === 0) return null;

    const first = parts[0].toLowerCase();
    const reserved = new Set([
      "p",
      "reel",
      "tv",
      "explore",
      "stories",
      "tags",
      "accounts",
      "about",
      "developer",
      "directory",
      "graphql",
      "api",
    ]);
    if (reserved.has(first)) return null;

    return normalizeInstagramHandle(first);
  } catch {
    return null;
  }
}

function normalizeInstagramProfileUrl(handle: string): string {
  return `https://www.instagram.com/${handle}/`;
}

function getSeedQueries(): string[] {
  const raw = String(process.env.GLOBAL_IG_SEED_QUERIES ?? "").trim();
  if (raw) {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);
  }

  // 기본 seed 쿼리(최소/범용) — 키 없으면 자동 skip
  return [
    "뷰티 인플루언서 인스타그램",
    "스킨케어 리뷰 인스타그램",
    "메이크업 아티스트 인스타그램",
    "코스메틱 리뷰어 인스타그램",
    "올리브영 추천 인스타그램",
  ];
}

function buildIgProfileQuery(term: string): string {
  // profile-only heuristics
  return `(${term}) site:instagram.com -inurl:/p -inurl:/reel -inurl:/tv -inurl:/explore -inurl:/tags -inurl:/stories`;
}

async function runGoogleCseSeed(): Promise<NormalizedItem[]> {
  const env = buildCollectorEnv();
  if (!hasGoogleCseCreds(env)) {
    logLine("seed skipped: missing GOOGLE_CSE_* env (or COSRADAR_GOOGLE_CSE_*)");
    return [];
  }

  const seedQueries = getSeedQueries();

  const tmpRoot = path.join(os.tmpdir(), "cosautohub_global_seed");
  const outRoot = path.join(tmpRoot, `ig_profiles_${Date.now()}`);
  ensureDir(outRoot);

  const maxUnits = parseIntEnv("GLOBAL_IG_SEED_MAX_UNITS", 12);
  const numPerQuery = parseIntEnv("GLOBAL_IG_SEED_NUM_PER_QUERY", 10);
  const dateRestrict = String(process.env.GLOBAL_IG_SEED_DATE_RESTRICT ?? "d365").trim() || "d365";

  const args: string[] = [
    "--out_root",
    outRoot,
    "--max_units",
    String(maxUnits),
    "--pages",
    "1",
    "--num",
    String(numPerQuery),
    "--date_restrict",
    dateRestrict,
    "--hl",
    "ko",
    "--gl",
    "KR",
  ];

  for (const q of seedQueries) {
    args.push("--query", buildIgProfileQuery(q));
  }

  logLine("seed.run_google_cse", { queries: seedQueries.length, maxUnits, numPerQuery, dateRestrict });

  await runPythonScript(
    path.join("collectors", "scripts", "gcs_onefile_explore_mincost.py"),
    args,
    env,
    "global-ig-seed"
  );

  const newest = findNewestChildDir(outRoot);
  if (!newest) {
    logLine("seed: no output directory found");
    return [];
  }

  const itemsPath = path.join(newest, "tables", "items.jsonl");
  const rows = readJsonl(itemsPath);
  const items = parseGoogleCseRows(rows);

  return items;
}

function createDbClient(): PrismaClient {
  // Optional split (future hardening): use GLOBAL_DB_URL if provided
  // Default: reuse existing DATABASE_URL (serverpack DB user)
  const url = String(process.env.GLOBAL_DB_URL || process.env.DATABASE_URL || "").trim();
  if (!url) {
    throw new Error("GLOBAL_DB_URL/DATABASE_URL is missing");
  }
  logLine("db.connect", { url: maskConnString(url) });
  return new PrismaClient({ datasources: { db: { url } } });
}

async function isGlobalSchemaReady(prisma: PrismaClient): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ ok: number }>>`
    SELECT 1 as ok
    FROM information_schema.schemata
    WHERE schema_name = 'global'
    LIMIT 1
  `;
  return rows.length > 0;
}

async function isViewsReady(prisma: PrismaClient): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ ok: number }>>`
    SELECT 1 as ok
    FROM information_schema.views
    WHERE table_schema = 'public'
      AND table_name IN ('v_global_influencers_latest', 'v_global_instagram_posts_latest')
    LIMIT 1
  `;
  return rows.length > 0;
}

async function tryAcquireLock(prisma: PrismaClient): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_lock(${LOCK_ID}) as locked
  `;
  return Boolean(rows[0]?.locked);
}

async function releaseLock(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`
    SELECT pg_advisory_unlock(${LOCK_ID})
  `;
}

async function upsertSeedInfluencers(prisma: PrismaClient, rows: SeedRow[]): Promise<number> {
  if (rows.length === 0) return 0;

  const values = rows.map((r) =>
    Prisma.sql`(
      ${"INSTAGRAM"},
      ${r.handle},
      ${r.profileUrl},
      ${JSON.stringify(r.rawRef)}::jsonb,
      now(),
      now()
    )`
  );

  await prisma.$executeRaw`
    INSERT INTO global.influencer (
      platform,
      handle,
      profile_url,
      raw_ref,
      created_at,
      updated_at
    )
    VALUES ${Prisma.join(values)}
    ON CONFLICT (platform, handle) DO UPDATE SET
      profile_url = COALESCE(EXCLUDED.profile_url, global.influencer.profile_url),
      raw_ref = global.influencer.raw_ref || EXCLUDED.raw_ref,
      updated_at = now()
  `;

  return rows.length;
}

async function snapshotSeededInfluencers(prisma: PrismaClient, handles: string[], dateKey: string): Promise<number> {
  if (handles.length === 0) return 0;

  const influencers = await prisma.$queryRaw<Array<{ id: bigint; handle: string }>>`
    SELECT id, handle
    FROM global.influencer
    WHERE platform = 'INSTAGRAM'
      AND handle IN (${Prisma.join(handles)})
  `;

  if (influencers.length === 0) return 0;

  const meta = { seed_snapshot: true, source: "seed" };

  const values = influencers.map((r) =>
    Prisma.sql`(
      ${r.id}::bigint,
      ${dateKey}::date,
      ${JSON.stringify(meta)}::jsonb,
      now(),
      now()
    )`
  );

  await prisma.$executeRaw`
    INSERT INTO global.influencer_metrics_daily (
      influencer_id,
      date_key,
      meta,
      created_at,
      updated_at
    )
    VALUES ${Prisma.join(values)}
    ON CONFLICT (influencer_id, date_key) DO UPDATE SET
      meta = global.influencer_metrics_daily.meta || EXCLUDED.meta,
      updated_at = now()
  `;

  return influencers.length;
}

async function upsertEnrichedInfluencers(prisma: PrismaClient, influencerRows: AdapterInfluencer[], defaultDateKey: string): Promise<number> {
  if (influencerRows.length === 0) return 0;

  const nowIso = new Date().toISOString();

  const normalized = influencerRows
    .map((inf) => ({ ...inf, handle: normalizeInstagramHandle(inf.handle) }))
    .filter((inf) => Boolean(inf.handle)) as Array<AdapterInfluencer & { handle: string }>;

  if (normalized.length === 0) return 0;

  const values = normalized.map((inf) =>
    Prisma.sql`(
      ${"INSTAGRAM"},
      ${inf.handle},
      ${inf.profile_url ?? null},
      ${inf.display_name ?? null},
      ${inf.bio ?? null},
      ${inf.avatar_url ?? null},
      ${inf.is_verified ?? null},
      ${inf.external_id ?? null},
      ${nowIso}::timestamptz,
      ${JSON.stringify(inf.raw_ref ?? {})}::jsonb,
      now(),
      now()
    )`
  );

  await prisma.$executeRaw`
    INSERT INTO global.influencer (
      platform,
      handle,
      profile_url,
      display_name,
      bio,
      avatar_url,
      is_verified,
      external_id,
      last_enriched_at,
      raw_ref,
      created_at,
      updated_at
    )
    VALUES ${Prisma.join(values)}
    ON CONFLICT (platform, handle) DO UPDATE SET
      profile_url = COALESCE(EXCLUDED.profile_url, global.influencer.profile_url),
      display_name = COALESCE(EXCLUDED.display_name, global.influencer.display_name),
      bio = COALESCE(EXCLUDED.bio, global.influencer.bio),
      avatar_url = COALESCE(EXCLUDED.avatar_url, global.influencer.avatar_url),
      is_verified = COALESCE(EXCLUDED.is_verified, global.influencer.is_verified),
      external_id = COALESCE(EXCLUDED.external_id, global.influencer.external_id),
      last_enriched_at = COALESCE(EXCLUDED.last_enriched_at, global.influencer.last_enriched_at),
      raw_ref = global.influencer.raw_ref || EXCLUDED.raw_ref,
      updated_at = now()
  `;

  // metrics upsert (optional)
  const withMetrics = normalized.filter((inf) => {
    const m = inf.metrics;
    if (!m) return false;
    return (
      m.followers_count !== undefined ||
      m.following_count !== undefined ||
      m.posts_count !== undefined ||
      m.engagement_rate !== undefined ||
      (m.meta && Object.keys(m.meta).length > 0)
    );
  });

  if (withMetrics.length > 0) {
    const handles = [...new Set(withMetrics.map((inf) => inf.handle))];
    const idRows = await prisma.$queryRaw<Array<{ id: bigint; handle: string }>>`
      SELECT id, handle
      FROM global.influencer
      WHERE platform = 'INSTAGRAM'
        AND handle IN (${Prisma.join(handles)})
    `;
    const idByHandle = new Map(idRows.map((r) => [r.handle, r.id] as const));

    const metricValues = withMetrics
      .map((inf) => {
        const id = idByHandle.get(inf.handle);
        if (!id) return null;
        const m = inf.metrics!;
        const dateKey = (m.date_key || defaultDateKey).slice(0, 10);
        const meta = { ...(m.meta ?? {}), enrich: true };
        return Prisma.sql`(
          ${id}::bigint,
          ${dateKey}::date,
          ${m.followers_count ?? null},
          ${m.following_count ?? null},
          ${m.posts_count ?? null},
          ${m.engagement_rate ?? null},
          ${JSON.stringify(meta)}::jsonb,
          now(),
          now()
        )`;
      })
      .filter(Boolean) as Prisma.Sql[];

    if (metricValues.length > 0) {
      await prisma.$executeRaw`
        INSERT INTO global.influencer_metrics_daily (
          influencer_id,
          date_key,
          followers_count,
          following_count,
          posts_count,
          engagement_rate,
          meta,
          created_at,
          updated_at
        )
        VALUES ${Prisma.join(metricValues)}
        ON CONFLICT (influencer_id, date_key) DO UPDATE SET
          followers_count = COALESCE(EXCLUDED.followers_count, global.influencer_metrics_daily.followers_count),
          following_count = COALESCE(EXCLUDED.following_count, global.influencer_metrics_daily.following_count),
          posts_count = COALESCE(EXCLUDED.posts_count, global.influencer_metrics_daily.posts_count),
          engagement_rate = COALESCE(EXCLUDED.engagement_rate, global.influencer_metrics_daily.engagement_rate),
          meta = global.influencer_metrics_daily.meta || EXCLUDED.meta,
          updated_at = now()
      `;
    }
  }

  return normalized.length;
}

async function upsertEnrichedPosts(prisma: PrismaClient, postRows: AdapterPost[], defaultDateKey: string): Promise<number> {
  if (postRows.length === 0) return 0;

  const cleaned = postRows
    .map((p) => {
      const influencer_handle = normalizeInstagramHandle(p.influencer_handle);
      const external_id = String(p.external_id ?? "").trim();
      if (!influencer_handle || !external_id) return null;
      return { ...p, influencer_handle, external_id };
    })
    .filter(Boolean) as Array<AdapterPost & { influencer_handle: string; external_id: string }>;

  if (cleaned.length === 0) return 0;

  // Ensure influencer rows exist (minimal upsert)
  const uniqueHandles = [...new Set(cleaned.map((p) => p.influencer_handle))];
  if (uniqueHandles.length > 0) {
    const seedRows: SeedRow[] = uniqueHandles.map((h) => ({
      handle: h,
      profileUrl: normalizeInstagramProfileUrl(h),
      rawRef: { source: "post_enrich" },
    }));
    await upsertSeedInfluencers(prisma, seedRows);
  }

  const idRows = await prisma.$queryRaw<Array<{ id: bigint; handle: string }>>`
    SELECT id, handle
    FROM global.influencer
    WHERE platform = 'INSTAGRAM'
      AND handle IN (${Prisma.join(uniqueHandles)})
  `;
  const idByHandle = new Map(idRows.map((r) => [r.handle, r.id] as const));

  const nowIso = new Date().toISOString();

  const postValues = cleaned
    .map((p) => {
      const influencerId = idByHandle.get(p.influencer_handle);
      if (!influencerId) return null;
      const postedAtIso = p.posted_at ? String(p.posted_at) : null;
      return Prisma.sql`(
        ${"INSTAGRAM"},
        ${p.external_id},
        ${p.shortcode ?? null},
        ${p.permalink ?? null},
        ${influencerId}::bigint,
        ${p.caption ?? null},
        ${p.media_type ?? null},
        ${postedAtIso}::timestamptz,
        ${nowIso}::timestamptz,
        ${JSON.stringify(p.raw ?? {})}::jsonb,
        now(),
        now()
      )`;
    })
    .filter(Boolean) as Prisma.Sql[];

  if (postValues.length === 0) return 0;

  await prisma.$executeRaw`
    INSERT INTO global.post (
      platform,
      external_id,
      shortcode,
      permalink,
      influencer_id,
      caption,
      media_type,
      posted_at,
      last_enriched_at,
      raw,
      created_at,
      updated_at
    )
    VALUES ${Prisma.join(postValues)}
    ON CONFLICT (platform, external_id) DO UPDATE SET
      shortcode = COALESCE(EXCLUDED.shortcode, global.post.shortcode),
      permalink = COALESCE(EXCLUDED.permalink, global.post.permalink),
      influencer_id = COALESCE(EXCLUDED.influencer_id, global.post.influencer_id),
      caption = COALESCE(EXCLUDED.caption, global.post.caption),
      media_type = COALESCE(EXCLUDED.media_type, global.post.media_type),
      posted_at = COALESCE(EXCLUDED.posted_at, global.post.posted_at),
      last_enriched_at = COALESCE(EXCLUDED.last_enriched_at, global.post.last_enriched_at),
      raw = global.post.raw || EXCLUDED.raw,
      updated_at = now()
  `;

  // metrics upsert
  const withMetrics = cleaned.filter((p) => {
    const m = p.metrics;
    if (!m) return false;
    return (
      m.like_count !== undefined ||
      m.comment_count !== undefined ||
      m.view_count !== undefined ||
      m.play_count !== undefined ||
      m.reach_count !== undefined ||
      m.impression_count !== undefined ||
      m.saved_count !== undefined ||
      (m.meta && Object.keys(m.meta).length > 0)
    );
  });

  if (withMetrics.length > 0) {
    const externalIds = [...new Set(withMetrics.map((p) => p.external_id))];
    const postIdRows = await prisma.$queryRaw<Array<{ id: bigint; external_id: string }>>`
      SELECT id, external_id
      FROM global.post
      WHERE platform = 'INSTAGRAM'
        AND external_id IN (${Prisma.join(externalIds)})
    `;
    const idByExternalId = new Map(postIdRows.map((r) => [r.external_id, r.id] as const));

    const metricValues = withMetrics
      .map((p) => {
        const id = idByExternalId.get(p.external_id);
        if (!id) return null;
        const m = p.metrics!;
        const dateKey = (m.date_key || defaultDateKey).slice(0, 10);
        const meta = { ...(m.meta ?? {}), enrich: true };
        return Prisma.sql`(
          ${id}::bigint,
          ${dateKey}::date,
          ${m.like_count ?? null},
          ${m.comment_count ?? null},
          ${m.view_count ?? null},
          ${m.play_count ?? null},
          ${m.reach_count ?? null},
          ${m.impression_count ?? null},
          ${m.saved_count ?? null},
          ${JSON.stringify(meta)}::jsonb,
          now(),
          now()
        )`;
      })
      .filter(Boolean) as Prisma.Sql[];

    if (metricValues.length > 0) {
      await prisma.$executeRaw`
        INSERT INTO global.post_metrics_daily (
          post_id,
          date_key,
          like_count,
          comment_count,
          view_count,
          play_count,
          reach_count,
          impression_count,
          saved_count,
          meta,
          created_at,
          updated_at
        )
        VALUES ${Prisma.join(metricValues)}
        ON CONFLICT (post_id, date_key) DO UPDATE SET
          like_count = COALESCE(EXCLUDED.like_count, global.post_metrics_daily.like_count),
          comment_count = COALESCE(EXCLUDED.comment_count, global.post_metrics_daily.comment_count),
          view_count = COALESCE(EXCLUDED.view_count, global.post_metrics_daily.view_count),
          play_count = COALESCE(EXCLUDED.play_count, global.post_metrics_daily.play_count),
          reach_count = COALESCE(EXCLUDED.reach_count, global.post_metrics_daily.reach_count),
          impression_count = COALESCE(EXCLUDED.impression_count, global.post_metrics_daily.impression_count),
          saved_count = COALESCE(EXCLUDED.saved_count, global.post_metrics_daily.saved_count),
          meta = global.post_metrics_daily.meta || EXCLUDED.meta,
          updated_at = now()
      `;
    }
  }

  return cleaned.length;
}

async function tick(prisma: PrismaClient): Promise<void> {
  const dateKey = isoDateKeyUTC(new Date());

  // Avoid running if DB is not prepared yet
  const schemaReady = await isGlobalSchemaReady(prisma);
  const viewsReady = await isViewsReady(prisma);
  if (!schemaReady || !viewsReady) {
    logLine("db not ready (missing global schema or public views). apply ops/db/global_schema.sql first", {
      schemaReady,
      viewsReady,
    });
    return;
  }

  const locked = await tryAcquireLock(prisma);
  if (!locked) {
    logLine("skip: another collector instance holds the lock");
    return;
  }

  const enrichEnabled = parseBool(process.env.GLOBAL_IG_ENRICH_ENABLE, false);
  const adapter = enrichEnabled ? getInstagramAdapter() : new NoopInstagramAdapter();

  const runMeta = {
    service: "global-collector",
    date_key: dateKey,
    enrich_enabled: enrichEnabled,
    enrich_adapter: adapter.name,
    interval_ms: parseIntEnv("GLOBAL_COLLECTOR_INTERVAL_MS", DEFAULT_INTERVAL_MS),
  };

  const runIdRows = await prisma.$queryRaw<Array<{ id: bigint }>>`
    INSERT INTO global.ingest_run (run_type, status, meta)
    VALUES ('GLOBAL_COLLECTOR', 'RUNNING', ${JSON.stringify(runMeta)}::jsonb)
    RETURNING id
  `;
  const runId = runIdRows[0]?.id;

  try {
    // 1) Seed (google cse)
    const seedItems = await runGoogleCseSeed();

    const seedRows: SeedRow[] = [];
    for (const it of seedItems) {
      const handle = extractInstagramHandleFromUrl(it.url);
      if (!handle) continue;
      seedRows.push({
        handle,
        profileUrl: normalizeInstagramProfileUrl(handle),
        rawRef: {
          source: "google_cse",
          seed_queries: getSeedQueries().slice(0, 10),
          url: it.url,
          title: it.title,
        },
      });
    }

    const byHandle = new Map<string, SeedRow>();
    for (const r of seedRows) {
      if (!byHandle.has(r.handle)) byHandle.set(r.handle, r);
    }

    const maxSeed = parseIntEnv("GLOBAL_IG_SEED_MAX", 300);
    const uniqueSeedRows = [...byHandle.values()].slice(0, maxSeed);
    const seededHandles = uniqueSeedRows.map((r) => r.handle);

    const seedUpsertCount = await upsertSeedInfluencers(prisma, uniqueSeedRows);
    const seedSnapshotCount = await snapshotSeededInfluencers(prisma, seededHandles, dateKey);

    // 2) Enrich (optional adapter)
    let enrichInfluencerCount = 0;
    let enrichPostCount = 0;

    if (enrichEnabled && seededHandles.length > 0 && adapter.name !== "noop") {
      const maxHandles = parseIntEnv("GLOBAL_IG_ENRICH_MAX_HANDLES", 50);
      const targetHandles = seededHandles.slice(0, maxHandles);

      logLine("enrich.start", { adapter: adapter.name, handles: targetHandles.length });

      const result = await adapter.enrich(targetHandles);
      enrichInfluencerCount = await upsertEnrichedInfluencers(prisma, result.influencers ?? [], dateKey);
      enrichPostCount = await upsertEnrichedPosts(prisma, result.posts ?? [], dateKey);

      logLine("enrich.done", { influencers: enrichInfluencerCount, posts: enrichPostCount });
    } else if (enrichEnabled && adapter.name === "noop") {
      logLine("enrich enabled but adapter=noop. set GLOBAL_IG_ADAPTER=vendor (+ GLOBAL_IG_VENDOR_ENDPOINT) to activate");
    }

    // 3) Finish ingest_run
    await prisma.$executeRaw`
      UPDATE global.ingest_run
      SET status = 'SUCCEEDED',
          finished_at = now(),
          seed_count = ${seedItems.length},
          seed_upserted_count = ${seedUpsertCount},
          seed_new_count = NULL,
          enrich_influencer_count = ${enrichInfluencerCount},
          enrich_post_count = ${enrichPostCount},
          snapshot_date = ${dateKey}::date,
          meta = meta || ${JSON.stringify({
            seed_unique: uniqueSeedRows.length,
            seed_snapshot_count: seedSnapshotCount,
            enrich_adapter: adapter.name,
          })}::jsonb
      WHERE id = ${runId}::bigint
    `;

    logLine("tick.done", {
      seed_items: seedItems.length,
      seed_unique: uniqueSeedRows.length,
      seed_upsert: seedUpsertCount,
      seed_snapshot: seedSnapshotCount,
      enrich_influencers: enrichInfluencerCount,
      enrich_posts: enrichPostCount,
    });
  } catch (err: any) {
    const msg = String(err?.message || err);
    logLine("tick.error", { error: msg });

    if (runId) {
      await prisma.$executeRaw`
        UPDATE global.ingest_run
        SET status = 'FAILED',
            finished_at = now(),
            error = ${msg}
        WHERE id = ${runId}::bigint
      `;
    }
  } finally {
    await releaseLock(prisma);
  }
}

async function main(): Promise<void> {
  const enabled = parseBool(process.env.GLOBAL_COLLECTOR_ENABLE, true);
  const intervalMs = parseIntEnv("GLOBAL_COLLECTOR_INTERVAL_MS", DEFAULT_INTERVAL_MS);

  logLine("global-collector.start", { enabled, intervalMs });

  let prisma: PrismaClient | null = null;

  while (true) {
    try {
      if (!enabled) {
        logLine("disabled: GLOBAL_COLLECTOR_ENABLE=false (sleep)");
        await sleep(Math.max(60_000, intervalMs));
        continue;
      }

      if (!prisma) {
        prisma = createDbClient();
      }

      await tick(prisma);
    } catch (err: any) {
      logLine("fatal.loop", { error: String(err?.message || err) });
    }

    await sleep(intervalMs);
  }
}

main().catch((err) => {
  logLine("fatal", { error: String(err?.message || err) });
  // no process.exit => avoid restart storm
});
