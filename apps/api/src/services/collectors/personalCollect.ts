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
  parseGoogleCseRows,
  type NormalizedItem,
} from "./parsers";

const PERSONAL_TARGET = 10;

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
    "(site:instagram.com -inurl:/p -inurl:/reel -inurl:/reels -inurl:/tv -inurl:/explore -inurl:/tags -inurl:/stories -inurl:/tagged)";

  const filter = `(${generalFilter} OR ${igProfileFilter})`;

  return [`(${s})`, beautyAnchor, neg, filter].filter(Boolean).join(" ").trim();
}

function buildPersonalQueries(profile: {
  brandName: string | null;
  keywords: any;
  category: any;
  targetIssues: any;
  referenceBrand: string | null;
}): string[] {
  const parts: string[] = [];

  const addList = (v: any, max = 2) => {
    if (!Array.isArray(v)) return;
    for (const x of v.slice(0, max)) {
      const s = String(x || "").trim();
      if (s) parts.push(s);
    }
  };

  if (profile.brandName) parts.push(profile.brandName);
  addList(profile.category, 2);
  addList(profile.keywords, 3);
  addList(profile.targetIssues, 2);
  if (profile.referenceBrand) parts.push(profile.referenceBrand);

  const joined = parts.filter(Boolean).join(" ").trim();
  if (!joined) return ["화장품 트렌드", "스킨케어"];

  return [joined, `${joined} 후기`];
}

async function runNaverNews(outRoot: string, queries: string[]) {
  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "20",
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
    "20",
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
    "d30",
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

async function runYoutube(outRoot: string, term: string) {
  // STEP01: switch from comment-based python collector to YouTube Data API v3 video search.
  return await runYoutubeVideoSearch({ outRoot, query: term, maxResults: 15, mode: "SEARCH" });
}

async function executePersonalCollectRun(opts: {
  runId: string;
  userId: string;
  queries: string[];
  targetCount: number;
}) {
  const { runId, userId, queries, targetCount } = opts;

  const baseOutDir = path.join(process.cwd(), "outputs", "personal", userId, runId);
  await ensureDir(baseOutDir);

  const meta: any = { targetCount, queries, sources: [] as any[], warnings: [] as any[] };

  try {
    let all: NormalizedItem[] = [];

    // NAVER_NEWS (primary)
    try {
      const out = path.join(baseOutDir, "naver_news");
      await ensureDir(out);
      const items = await runNaverNews(out, queries.slice(0, 1));
      meta.sources.push({ source: "NAVER_NEWS", requestedQueries: queries.slice(0, 1), got: items.length });
      all.push(...items);
    } catch (e) {
      const msg = errMsg(e);
      meta.sources.push({ source: "NAVER_NEWS", requestedQueries: queries.slice(0, 1), got: 0, error: msg });
      meta.warnings.push({ source: "NAVER_NEWS", error: msg });
    }

    // GOOGLE_CSE (coverage)
    if (all.length < targetCount) {
      try {
        const out = path.join(baseOutDir, "google_cse");
        await ensureDir(out);
        const items = await runGoogleCse(out, queries.slice(0, 2));
        meta.sources.push({ source: "GOOGLE_CSE", requestedQueries: queries.slice(0, 2), got: items.length });
        all.push(...items);
      } catch (e) {
        const msg = errMsg(e);
        meta.sources.push({ source: "GOOGLE_CSE", requestedQueries: queries.slice(0, 2), got: 0, error: msg });
        meta.warnings.push({ source: "GOOGLE_CSE", error: msg });
      }
    }

    // YOUTUBE (video search)
    if (all.length < targetCount) {
      try {
        const out = path.join(baseOutDir, "youtube");
        await ensureDir(out);
        const term = (queries[0] || "선크림").slice(0, 80);
        const yt = await runYoutube(out, term);
        meta.sources.push({ source: "YOUTUBE", requestedQueries: [term], ok: yt.status.ok, got: yt.status.got, youtube: yt.status });
        if (yt.status.ok) {
          all.push(...yt.items);
        } else {
          meta.warnings.push({ source: "YOUTUBE", error: yt.status.error });
        }
      } catch (e) {
        const msg = errMsg(e);
        meta.sources.push({ source: "YOUTUBE", requestedQueries: [queries[0]], ok: false, got: 0, error: msg });
        meta.warnings.push({ source: "YOUTUBE", error: msg });
      }
    }

    // NAVER_BLOG (fallback)
    if (all.length < targetCount) {
      try {
        const out = path.join(baseOutDir, "naver_blog");
        await ensureDir(out);
        const items = await runNaverBlog(out, queries.slice(0, 2));
        meta.sources.push({ source: "NAVER_BLOG", requestedQueries: queries.slice(0, 2), got: items.length });
        all.push(...items);
      } catch (e) {
        const msg = errMsg(e);
        meta.sources.push({ source: "NAVER_BLOG", requestedQueries: queries.slice(0, 2), got: 0, error: msg });
        meta.warnings.push({ source: "NAVER_BLOG", error: msg });
      }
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
      throw new Error(`PERSONAL collection produced 0 items. ${summary || "No items returned"}`);
    }

    const ingested = await ingestItems({ items: all, userId });

    meta.totalNormalized = all.length;
    meta.inserted = ingested.inserted;
    meta.updated = ingested.updated;
    meta.keywordsInserted = ingested.keywordsInserted;

    await prisma.collectorRun.update({
      where: { id: runId },
      data: {
        status: "SUCCEEDED",
        finishedAt: new Date(),
        meta,
        outputDir: baseOutDir,
      },
    });

    await fs.writeFile(
      path.join(baseOutDir, "run_summary.json"),
      JSON.stringify({ runId, ...meta }, null, 2),
      "utf8"
    );

    return { runId, inserted: ingested.inserted, totalNormalized: all.length, skipped: false };
  } catch (err: any) {
    await prisma.collectorRun.update({
      where: { id: runId },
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

export async function queuePersonalCollectForUser(userId: string, targetCount = PERSONAL_TARGET) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });

  if (!user || !user.profile) {
    return { queued: false, runId: null, skipped: true, error: "User/profile not found" } as const;
  }

  const queries = buildPersonalQueries({
    brandName: user.profile.brandName ?? null,
    keywords: user.profile.keywords,
    category: user.profile.category,
    targetIssues: user.profile.targetIssues,
    referenceBrand: user.profile.referenceBrand ?? null,
  });

  const run = await prisma.collectorRun.create({
    data: {
      type: "PERSONAL",
      status: "RUNNING",
      userId,
      meta: { targetCount, queries },
    },
  });

  setImmediate(() => {
    executePersonalCollectRun({ runId: run.id, userId, queries, targetCount }).catch((err) => {
      console.error("[personalCollect] executePersonalCollectRun failed", err);
    });
  });

  return { queued: true, runId: run.id, skipped: false } as const;
}

export async function collectPersonalForUser(userId: string, targetCount = PERSONAL_TARGET) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });

  if (!user || !user.profile) {
    return { runId: null, inserted: 0, totalNormalized: 0, skipped: true };
  }

  const queries = buildPersonalQueries({
    brandName: user.profile.brandName ?? null,
    keywords: user.profile.keywords,
    category: user.profile.category,
    targetIssues: user.profile.targetIssues,
    referenceBrand: user.profile.referenceBrand ?? null,
  });

  const run = await prisma.collectorRun.create({
    data: {
      type: "PERSONAL",
      status: "RUNNING",
      userId,
      meta: { targetCount, queries },
    },
  });

  return await executePersonalCollectRun({ runId: run.id, userId, queries, targetCount });
}

export async function collectPersonalForAllUsers(targetCount = PERSONAL_TARGET) {
  const users = await prisma.user.findMany({
    where: { onboardingComplete: true },
    select: { id: true },
  });

  const results: Array<{ userId: string; inserted: number; runId: string | null; skipped: boolean }> = [];

  for (const u of users) {
    try {
      const r = await collectPersonalForUser(u.id, targetCount);
      results.push({ userId: u.id, inserted: r.inserted, runId: r.runId, skipped: r.skipped });
    } catch {
      results.push({ userId: u.id, inserted: 0, runId: null, skipped: false });
    }
  }

  return { users: users.length, results };
}
