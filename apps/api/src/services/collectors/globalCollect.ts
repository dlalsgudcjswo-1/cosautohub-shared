import path from "path";
import fs from "fs/promises";
import { prisma } from "../../prisma";
import { ingestItems } from "../ingest";
import { readJsonl } from "../../utils/jsonl";
import { buildCollectorEnv } from "./collectorEnv";
import { ensureDir, findNewestChildDir } from "./fsHelpers";
import { runPythonScript } from "./pythonRunner";
import { runYoutubeVideoSearch } from "./youtubeVideoSearch";
import {
  dedupeByUid,
  parseNaverBlogRows,
  parseNaverNewsRows,
  parseNaverShopRows,
  parseGoogleCseRows,
  parseGoogleKgRows,
  type NormalizedItem,
} from "./parsers";

const DEFAULT_TARGET = 500;

const NEWS_QUERIES_PRIMARY = [
  "화장품 트렌드",
  "K-뷰티",
  "올리브영",
  "선크림",
  "클린뷰티",
];

const BLOG_QUERIES_PRIMARY = ["선크림 후기", "트러블 케어", "레티놀 부작용"];

const SHOP_QUERIES_PRIMARY = ["선크림"];

const GOOGLE_KG_SURFACES = [
  "아모레퍼시픽",
  "이니스프리",
  "라네즈",
  "COSRX",
  "닥터자르트",
  "라로슈포제",
  "올리브영",
];

const YT_TERMS_PRIMARY = ["선크림", "레티놀", "여드름", "피부장벽"];

function errMsg(err: any) {
  return String(err?.message || err);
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
    "100",
    "--max_pages",
    "1",
    "--sort",
    "date",
    "--lookback_days",
    "3",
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
    "100",
    "--max_pages",
    "1",
    "--sort",
    "date",
    "--lookback_days",
    "3",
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
    "100",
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

async function runGoogleCse(outRoot: string, queries: string[]) {
  const args: string[] = [
    "--out_root",
    outRoot,
    "--mode",
    "explore",
    "--max_units",
    "8",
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
  for (const q of queries) args.push("--query", cseQueryWithSites(q));

  const env = buildCollectorEnv();
  const result = await runPythonScript({
    scriptPath: "collectors/scripts/gcs_onefile_explore_mincost.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 6,
  });
  if (result.code !== 0) {
    throw new Error(
      `google_cse collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`
    );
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
    "10",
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
    timeoutMs: 1000 * 60 * 6,
  });
  if (result.code !== 0) {
    throw new Error(
      `google_kg collector failed (code=${result.code}).\nCMD: ${result.command}\nSTDERR: ${result.stderr}`
    );
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "tables", "best_entities.jsonl"));
  return parseGoogleKgRows(rows);
}

async function runYoutube(outRoot: string, term: string) {
  // STEP01: switch from comment-based python collector to YouTube Data API v3 video search.
  return await runYoutubeVideoSearch({ outRoot, query: term, maxResults: 15 });
}

export async function collectGlobalDaily(targetCount = DEFAULT_TARGET) {
  const run = await prisma.collectorRun.create({
    data: {
      type: "GLOBAL",
      status: "RUNNING",
      meta: { targetCount },
    },
  });

  const baseOutDir = path.join(process.cwd(), "outputs", "global", run.id);
  await ensureDir(baseOutDir);

  const meta: any = { targetCount, sources: [] as any[], warnings: [] as any[] };

  try {
    let all: NormalizedItem[] = [];

    // NAVER_NEWS
    try {
      const newsOut = path.join(baseOutDir, "naver_news");
      await ensureDir(newsOut);
      const newsItems = await runNaverNews(newsOut, NEWS_QUERIES_PRIMARY);
      meta.sources.push({ source: "NAVER_NEWS", requestedQueries: NEWS_QUERIES_PRIMARY, got: newsItems.length });
      all.push(...newsItems);
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "NAVER_NEWS", requestedQueries: NEWS_QUERIES_PRIMARY, got: 0, error: msg });
      meta.warnings.push({ source: "NAVER_NEWS", error: msg });
    }

    // NAVER_BLOG
    try {
      const blogOut = path.join(baseOutDir, "naver_blog");
      await ensureDir(blogOut);
      const blogItems = await runNaverBlog(blogOut, BLOG_QUERIES_PRIMARY);
      meta.sources.push({ source: "NAVER_BLOG", requestedQueries: BLOG_QUERIES_PRIMARY, got: blogItems.length });
      all.push(...blogItems);
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "NAVER_BLOG", requestedQueries: BLOG_QUERIES_PRIMARY, got: 0, error: msg });
      meta.warnings.push({ source: "NAVER_BLOG", error: msg });
    }

    // NAVER_SHOP
    try {
      const shopOut = path.join(baseOutDir, "naver_shop");
      await ensureDir(shopOut);
      const shopItems = await runNaverShop(shopOut, SHOP_QUERIES_PRIMARY);
      meta.sources.push({ source: "NAVER_SHOP", requestedQueries: SHOP_QUERIES_PRIMARY, got: shopItems.length });
      all.push(...shopItems);
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "NAVER_SHOP", requestedQueries: SHOP_QUERIES_PRIMARY, got: 0, error: msg });
      meta.warnings.push({ source: "NAVER_SHOP", error: msg });
    }

    // GOOGLE_CSE
    try {
      const out = path.join(baseOutDir, "google_cse");
      await ensureDir(out);
      const items = await runGoogleCse(out, NEWS_QUERIES_PRIMARY.slice(0, 4));
      meta.sources.push({ source: "GOOGLE_CSE", requestedQueries: NEWS_QUERIES_PRIMARY.slice(0, 4), got: items.length });
      all.push(...items);
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "GOOGLE_CSE", requestedQueries: NEWS_QUERIES_PRIMARY.slice(0, 4), got: 0, error: msg });
      meta.warnings.push({ source: "GOOGLE_CSE", error: msg });
    }

    // GOOGLE_KG
    try {
      const out = path.join(baseOutDir, "google_kg");
      await ensureDir(out);
      const items = await runGoogleKg(out, GOOGLE_KG_SURFACES);
      meta.sources.push({ source: "GOOGLE_KG", requestedQueries: GOOGLE_KG_SURFACES, got: items.length });
      all.push(...items);
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "GOOGLE_KG", requestedQueries: GOOGLE_KG_SURFACES, got: 0, error: msg });
      meta.warnings.push({ source: "GOOGLE_KG", error: msg });
    }

    // YOUTUBE
    try {
      const out = path.join(baseOutDir, "youtube");
      await ensureDir(out);
      const term = YT_TERMS_PRIMARY[0] || "선크림";
      const yt = await runYoutube(out, term);
      meta.sources.push({ source: "YOUTUBE", requestedQueries: [term], ok: yt.status.ok, got: yt.status.got, youtube: yt.status });
      if (yt.status.ok) {
        all.push(...yt.items);
      } else {
        meta.warnings.push({ source: "YOUTUBE", error: yt.status.error });
      }
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "YOUTUBE", requestedQueries: [YT_TERMS_PRIMARY[0]], ok: false, got: 0, error: msg });
      meta.warnings.push({ source: "YOUTUBE", error: msg });
    }

    all = dedupeByUid(all).slice(0, targetCount);

    if (all.length === 0) {
      const summary = (meta.warnings || [])
        .map((w: any) => {
          const e = w?.error;
          const msg = typeof e === "string" ? e : String(e?.message || e || "");
          return `${w.source}: ${msg.split("\n")[0]}`;
        })
        .join(" | ");
      throw new Error(`GLOBAL collection produced 0 items. ${summary || "No items returned"}`);
    }

    const ingested = await ingestItems({ items: all, userId: null });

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
