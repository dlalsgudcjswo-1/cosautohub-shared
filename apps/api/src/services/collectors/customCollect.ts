import path from "path";
import fs from "fs/promises";
import { prisma } from "../../prisma";
import { ingestItems } from "../ingest";
import { readJsonl } from "../../utils/jsonl";
import { buildCollectorEnv } from "./collectorEnv";
import { ensureDir, findNewestChildDir } from "./fsHelpers";
import { runPythonScript } from "./pythonRunner";
import { runYoutubeVideoSearch } from "./youtubeVideoSearch";
import { runNaverSearchApi } from "./naverSearchApi";
import {
  dedupeByUid,
  parseNaverBlogRows,
  parseNaverNewsRows,
  parseNaverShopRows,
  parseGoogleCseRows,
  parseGoogleKgRows,
  type NormalizedItem,
} from "./parsers";

export type SupportedCustomSource = "NAVER_NEWS" | "NAVER_BLOG" | "NAVER_SHOP" | "NAVER_CAFE" | "NAVER_KIN" | "NAVER_WEBKR" | "YOUTUBE" | "GOOGLE_CSE" | "GOOGLE_KG";

const DEFAULT_TARGET = 20;
const DEFAULT_SOURCES: SupportedCustomSource[] = [
  "NAVER_NEWS",
  "NAVER_BLOG",
  "NAVER_SHOP",
  "YOUTUBE",
  "GOOGLE_CSE",
  "GOOGLE_KG",
];

const ALLOWED_SOURCES: SupportedCustomSource[] = [
  ...DEFAULT_SOURCES,
  "NAVER_CAFE",
  "NAVER_KIN",
  "NAVER_WEBKR",
];

function asStringArray(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    const s = String(v ?? "").trim();
    if (!s) continue;
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function asSources(value: unknown): SupportedCustomSource[] {
  const raw = asStringArray(value, 10);
  const allow = new Set<SupportedCustomSource>(ALLOWED_SOURCES);
  const out: SupportedCustomSource[] = [];
  for (const s of raw) {
    if (allow.has(s as SupportedCustomSource)) out.push(s as SupportedCustomSource);
  }
  return out.length ? out : [...DEFAULT_SOURCES];
}


function buildBeautyAnchor(): string {
  return "(화장품 OR 스킨케어 OR 메이크업 OR 뷰티 OR 피부)";
}

function buildCseNegatives(q: string): string {
  const s = String(q || "").trim();
  if (!s) return "";
  const neg: string[] = [];

  // Ambiguous terms that often pull non-beauty results.
  if (s.includes("크림")) {
    neg.push("-커피", "-라떼", "-크리머", "-프림", "-디저트", "-레시피", "-베이킹");
  }
  if (s.includes("토너")) {
    neg.push("-프린터", "-카트리지", "-복합기", "-잉크", "-인쇄");
  }
  if (s.includes("에센스")) {
    neg.push("-음료", "-주스");
  }

  return Array.from(new Set(neg)).join(" ");
}

function cseQueryWithSites(q: string): string {
  const s = String(q || "").trim();
  if (!s) return s;

  const beautyAnchor = buildBeautyAnchor();
  const neg = buildCseNegatives(s);

  // Keep multi-site OR for broad discovery, but make Instagram profile-only.
  const sites = [
    "dcinside.com",
    "theqoo.net",
    "ppomppu.co.kr",
    "reddit.com",
    "x.com",
    "twitter.com",
    "threads.net",
    "tiktok.com",
  ];

  const generalFilter = sites.map((d) => `site:${d}`).join(" OR ");
  const igProfileFilter =
    "(site:instagram.com -inurl:/p -inurl:/reel -inurl:/tv -inurl:/explore -inurl:/tags -inurl:/stories)";

  const filter = `(${generalFilter} OR ${igProfileFilter})`;

  return [`(${s})`, beautyAnchor, neg, filter].filter(Boolean).join(" ").trim();
}

async function runNaverNews(outRoot: string, queries: string[]) {
  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "50",
    "--max_pages",
    "1",
    "--sort",
    "date",
    "--lookback_days",
    "7",
    "--sleep",
    "0.2",
    "--state",
    path.join(outRoot, "state.json"),
  ];
  // V1: Naver Search API is not Google. Keep queries clean (no site: OR filters).
  for (const q of queries) args.push("--query", q);

  const env = buildCollectorEnv();
  const result = await runPythonScript({
    scriptPath: "collectors/scripts/naver_news_minmax_collector.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });

  if (result.code !== 0) {
    throw new Error(
      `naver_news collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`
    );
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];

  const rows = await readJsonl<any>(path.join(newest, "items.jsonl"));
  return parseNaverNewsRows(rows);
}

async function runNaverBlog(outRoot: string, queries: string[]) {
  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "50",
    "--max_pages",
    "1",
    "--sort",
    "date",
    "--lookback_days",
    "7",
    "--sleep",
    "0.2",
    "--state",
    path.join(outRoot, "state.json"),
  ];
  // V1: Naver Search API is not Google. Keep queries clean (no site: OR filters).
  for (const q of queries) args.push("--query", q);

  const env = buildCollectorEnv();
  const result = await runPythonScript({
    scriptPath: "collectors/scripts/naver_blog_minmax_collector.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });

  if (result.code !== 0) {
    throw new Error(
      `naver_blog collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`
    );
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];

  const rows = await readJsonl<any>(path.join(newest, "items.jsonl"));
  return parseNaverBlogRows(rows);
}

async function runNaverShop(outRoot: string, queries: string[]) {
  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "50",
    "--max_pages",
    "1",
    "--sort",
    "date",
    "--sleep",
    "0.2",
  ];
  // V1: Naver Search API is not Google. Keep queries clean (no site: OR filters).
  for (const q of queries) args.push("--query", q);

  const env = buildCollectorEnv();
  const result = await runPythonScript({
    scriptPath: "collectors/scripts/naver_shop_minmax_collector.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });

  if (result.code !== 0) {
    throw new Error(
      `naver_shop collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`
    );
  }

  const rows = await readJsonl<any>(path.join(outRoot, "items.jsonl"));
  return parseNaverShopRows(rows);

}


async function runNaverCafe(outRoot: string, queries: string[]) {
  // outRoot kept for parity with other collectors (not used - direct API)
  void outRoot;
  const out: NormalizedItem[] = [];
  for (const q of queries) {
    const items = await runNaverSearchApi({
      endpoint: "cafearticle",
      query: q,
      start: 1,
      maxPages: 1,
      display: 50,
      sort: "date",
      timeoutMs: 10_000,
    });
    out.push(...items);
  }
  return out;
}

async function runNaverKin(outRoot: string, queries: string[]) {
  void outRoot;
  const out: NormalizedItem[] = [];
  for (const q of queries) {
    const items = await runNaverSearchApi({
      endpoint: "kin",
      query: q,
      start: 1,
      maxPages: 1,
      display: 50,
      sort: "date",
      timeoutMs: 10_000,
    });
    out.push(...items);
  }
  return out;
}

async function runNaverWebkr(outRoot: string, queries: string[]) {
  void outRoot;
  const out: NormalizedItem[] = [];
  for (const q of queries) {
    const items = await runNaverSearchApi({
      endpoint: "webkr",
      query: q,
      start: 1,
      maxPages: 1,
      display: 50,
      sort: "date",
      timeoutMs: 10_000,
    });
    out.push(...items);
  }
  return out;
}

async function runGoogleCse(outRoot: string, queries: string[]) {
  const args: string[] = [
    "--out_root",
    outRoot,
    "--mode",
    "explore",
    "--max_units",
    "6",
    "--pages",
    "1",
    "--num",
    "10",
    "--date_restrict",
    "d7",
    "--hl",
    "ko",
    "--gl",
    "KR",
    "--no_raw",
  ];
  // V1: Google CSE는 멀티 사이트 OR 유지 + Instagram은 프로필 URL만 수집.
  for (const q of queries) args.push("--query", cseQueryWithSites(q));

  const env = buildCollectorEnv();
  const result = await runPythonScript({
    scriptPath: "collectors/scripts/gcs_onefile_explore_mincost.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });
  if (result.code !== 0) {
    throw new Error(`google_cse collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`);
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "tables", "items.jsonl"));
  return parseGoogleCseRows(rows);
}

async function runGoogleKg(outRoot: string, surfaces: string[]) {
  const args: string[] = [
    "--out_root",
    outRoot,
    "--max_units",
    "8",
    "--languages",
    "ko",
    "--limit",
    "10",
  ];
  for (const s of surfaces) args.push("--surface", s);

  const env = buildCollectorEnv();
  const result = await runPythonScript({
    scriptPath: "collectors/scripts/kg_onefile_minunit_maxinfo.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });
  if (result.code !== 0) {
    throw new Error(`google_kg collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`);
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "tables", "best_entities.jsonl"));
  return parseGoogleKgRows(rows);
}

async function runYoutube(outRoot: string, term: string) {
  // STEP01: switch from comment-based python collector to YouTube Data API v3 video search.
  return await runYoutubeVideoSearch({ outRoot, query: term, maxResults: 15, mode: "SEARCH" });
}

export async function queueCustomCollectForCollection(userId: string, collectionId: string) {
  const collection = await prisma.userCollection.findFirst({
    where: { id: collectionId, userId },
  });

  if (!collection) {
    return { queued: false, error: "Collection not found" } as const;
  }

  if (collection.enabled === false) {
    return { queued: false, error: "Collection is disabled" } as const;
  }

  const queries = asStringArray(collection.queries, 10);
  const sources = asSources(collection.sources);
  const targetCount = Math.max(1, Math.min(200, Number(collection.targetCount || DEFAULT_TARGET)));

  if (queries.length === 0) {
    return { queued: false, error: "Collection has no queries" } as const;
  }

  const run = await prisma.collectorRun.create({
    data: {
      type: "CUSTOM",
      status: "RUNNING",
      userId,
      collectionId,
      meta: { targetCount, queries, sources },
    },
  });

  setImmediate(() => {
    executeCustomCollectRun(run.id).catch((err) => {
      console.error("[customCollect] executeCustomCollectRun failed", err);
    });
  });

  return { queued: true, runId: run.id } as const;
}

export async function executeCustomCollectRun(runId: string) {
  const run = await prisma.collectorRun.findUnique({
    where: { id: runId },
    include: {
      collection: true,
    },
  });

  if (!run) {
    throw new Error("CollectorRun not found");
  }

  if (run.type !== "CUSTOM") {
    throw new Error(`CollectorRun type mismatch: expected CUSTOM got ${run.type}`);
  }

  if (!run.userId) {
    throw new Error("CollectorRun.userId is required for CUSTOM runs");
  }

  const collection = run.collection;
  if (!collection) {
    throw new Error("CollectorRun.collection is missing");
  }

  const queries = asStringArray((run.meta as any)?.queries ?? collection.queries, 10);
  const sources = asSources((run.meta as any)?.sources ?? collection.sources);
  const targetCount = Math.max(
    1,
    Math.min(200, Number((run.meta as any)?.targetCount ?? collection.targetCount ?? DEFAULT_TARGET))
  );

  const baseOutDir = path.join(
    process.cwd(),
    "outputs",
    "custom",
    run.userId,
    collection.id,
    run.id
  );
  await ensureDir(baseOutDir);

  const meta: any = { targetCount, queries, sources, sourcesMeta: [] as any[], warnings: [] as any[] };

  try {
    let all: NormalizedItem[] = [];

    for (const source of sources) {
      if (all.length >= targetCount) break;

      if (source === "NAVER_NEWS") {
        const out = path.join(baseOutDir, "naver_news");
        await ensureDir(out);
        const items = await runNaverNews(out, queries);
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: queries });
        all.push(...items);
        continue;
      }

      if (source === "NAVER_BLOG") {
        const out = path.join(baseOutDir, "naver_blog");
        await ensureDir(out);
        const items = await runNaverBlog(out, queries);
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: queries });
        all.push(...items);
        continue;
      }

      if (source === "NAVER_SHOP") {
        const out = path.join(baseOutDir, "naver_shop");
        await ensureDir(out);
        const items = await runNaverShop(out, queries.slice(0, 2));
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: queries.slice(0, 2) });
        all.push(...items);
        continue;
      }



      if (source === "NAVER_CAFE") {
        const out = path.join(baseOutDir, "naver_cafe");
        await ensureDir(out);
        const q = queries.slice(0, 2);
        const items = await runNaverCafe(out, q);
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: q });
        all.push(...items);
        continue;
      }

      if (source === "NAVER_KIN") {
        const out = path.join(baseOutDir, "naver_kin");
        await ensureDir(out);
        const q = queries.slice(0, 2);
        const items = await runNaverKin(out, q);
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: q });
        all.push(...items);
        continue;
      }

      if (source === "NAVER_WEBKR") {
        const out = path.join(baseOutDir, "naver_webkr");
        await ensureDir(out);
        const q = queries.slice(0, 2);
        const items = await runNaverWebkr(out, q);
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: q });
        all.push(...items);
        continue;
      }
      if (source === "GOOGLE_CSE") {
        const out = path.join(baseOutDir, "google_cse");
        await ensureDir(out);
        const items = await runGoogleCse(out, queries.slice(0, 4));
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: queries.slice(0, 4) });
        all.push(...items);
        continue;
      }

      if (source === "GOOGLE_KG") {
        const out = path.join(baseOutDir, "google_kg");
        await ensureDir(out);
        const items = await runGoogleKg(out, queries.slice(0, 8));
        meta.sourcesMeta.push({ source, got: items.length, requestedQueries: queries.slice(0, 8) });
        all.push(...items);
        continue;
      }

      if (source === "YOUTUBE") {
        const out = path.join(baseOutDir, "youtube");
        await ensureDir(out);
        const term = (queries[0] || "선크림").slice(0, 80);
        const yt = await runYoutube(out, term);
        meta.sourcesMeta.push({ source, ok: yt.status.ok, got: yt.status.got, requestedQueries: [term], youtube: yt.status });
        if (yt.status.ok) {
          all.push(...yt.items);
        } else {
          meta.warnings.push({ source, error: yt.status.error });
        }
        continue;
      }

    }

    all = dedupeByUid(all).slice(0, targetCount);

    const ingested = await ingestItems({ items: all, userId: run.userId, collectionId: collection.id });

    meta.totalNormalized = all.length;
    meta.inserted = ingested.inserted;
    meta.updated = ingested.updated;
    meta.keywordsInserted = ingested.keywordsInserted;

    await prisma.collectorRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        finishedAt: new Date(),
        meta,
        outputDir: baseOutDir,
      },
    });

    await fs.writeFile(
      path.join(baseOutDir, "run_summary.json"),
      JSON.stringify({ runId: run.id, ...meta }, null, 2),
      "utf8"
    );

    return { runId: run.id, inserted: ingested.inserted, totalNormalized: all.length };
  } catch (err: any) {
    await prisma.collectorRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        finishedAt: new Date(),
        meta: { ...meta, error: String(err?.message || err) },
        outputDir: baseOutDir,
      },
    });
    throw err;
  }
}

export async function collectCustomForAllEnabledCollections() {
  const collections = await prisma.userCollection.findMany({
    where: { enabled: true },
    select: { id: true, userId: true, targetCount: true, queries: true, sources: true },
  });

  const results: Array<{ collectionId: string; userId: string; runId: string | null; inserted: number; ok: boolean }> = [];

  for (const c of collections) {
    const queries = asStringArray(c.queries, 10);
    const sources = asSources(c.sources);
    const targetCount = Math.max(1, Math.min(200, Number(c.targetCount || DEFAULT_TARGET)));

    if (queries.length === 0) {
      results.push({ collectionId: c.id, userId: c.userId, runId: null, inserted: 0, ok: false });
      continue;
    }

    const run = await prisma.collectorRun.create({
      data: {
        type: "CUSTOM",
        status: "RUNNING",
        userId: c.userId,
        collectionId: c.id,
        meta: { targetCount, queries, sources },
      },
    });

    try {
      const r = await executeCustomCollectRun(run.id);
      results.push({ collectionId: c.id, userId: c.userId, runId: run.id, inserted: r.inserted, ok: true });
    } catch {
      results.push({ collectionId: c.id, userId: c.userId, runId: run.id, inserted: 0, ok: false });
    }
  }

  return { collections: collections.length, results };
}
