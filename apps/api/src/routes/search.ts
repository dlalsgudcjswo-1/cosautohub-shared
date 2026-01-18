import { Router } from "express";
import { z } from "zod";
import path from "path";
import fs from "fs/promises";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";
import { readJsonl } from "../utils/jsonl";
import { canonicalizeUrl } from "../utils/url";
import { buildCollectorEnv } from "../services/collectors/collectorEnv";
import { ensureDir, findNewestChildDir } from "../services/collectors/fsHelpers";
import { runPythonScript } from "../services/collectors/pythonRunner";
import { runYoutubeVideoSearch } from "../services/collectors/youtubeVideoSearch";
import { runNaverSearchApi } from "../services/collectors/naverSearchApi";
import { ingestItems } from "../services/ingest";
import {
  dedupeByUid,
  parseNaverNewsRows,
  parseNaverBlogRows,
  parseNaverShopRows,
  parseGoogleCseRows,
  parseGoogleKgRows,
  type NormalizedItem,
} from "../services/collectors/parsers";

const router = Router();

const SourceEnum = z.enum([
  "NAVER_NEWS",
  "NAVER_BLOG",
  "NAVER_SHOP",
  "NAVER_CAFE",
  "NAVER_KIN",
  "NAVER_WEBKR",
  "GOOGLE_CSE",
  "GOOGLE_KG",
  "YOUTUBE",
]);

type Source = z.infer<typeof SourceEnum>;

const RunBody = z.object({
  query: z.string().min(1).max(120),
  sources: z.array(SourceEnum).min(1).max(6).optional(),
  targetCount: z.number().int().min(1).max(200).optional(),
  resetCursor: z.boolean().optional(),
});

function errMsg(err: any) {
  return String(err?.message || err);
}

function normalizeQueryKey(q: string): string {
  return String(q || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function cseQueryWithSites(q: string): string {
  const s = String(q || "").trim();
  if (!s) return s;
  const sites = [
    "dcinside.com",
    "theqoo.net",
    "ppomppu.co.kr",
    "reddit.com",
    "x.com",
    "twitter.com",
    "instagram.com",
    "threads.net",
    "tiktok.com",
  ];
  const filter = sites.map((d) => `site:${d}`).join(" OR ");
  return `(${s}) (${filter})`;
}


function supportsCursor(source: Source): boolean {
  return source.startsWith("NAVER_") || source === "GOOGLE_CSE" || source === "YOUTUBE";
}

function maxPagesForSource(source: Source): number {
  // Env overrides:
  // - SEARCH_MAX_PAGES_PER_SOURCE (global)
  // - SEARCH_MAX_PAGES_<SOURCE> (per source, e.g. SEARCH_MAX_PAGES_YOUTUBE=5)
  const per = process.env[`SEARCH_MAX_PAGES_${source}`];
  const perN = per ? parseInt(String(per), 10) : NaN;
  if (Number.isFinite(perN) && perN > 0) return Math.min(50, perN);

  const global = process.env.SEARCH_MAX_PAGES_PER_SOURCE;
  const gN = global ? parseInt(String(global), 10) : NaN;
  if (Number.isFinite(gN) && gN > 0) return Math.min(50, gN);

  // Defaults (cost-aware but still useful)
  if (source === "GOOGLE_KG") return 1;
  if (source === "GOOGLE_CSE") return 5;
  if (source === "YOUTUBE") return 5;
  // NAVER_*
  return 3;
}

function defaultCursorForSource(source: Source): any {
  if (source === "GOOGLE_CSE") return { pageStart: 0 };
  if (source === "YOUTUBE") return { pageToken: "" };
  // NAVER_* (Search API): start offset
  if (source.startsWith("NAVER_")) return { start: 1 };
  return {};
}

async function getOrCreateCursor(params: { userId: string; source: Source; query: string; queryKey: string }) {
  const { userId, source, query, queryKey } = params;
  const def = defaultCursorForSource(source);

  // We intentionally keep "cursor" as JSON so we can evolve without schema churn.
  return await prisma.searchCursor.upsert({
    where: { userId_source_queryKey: { userId, source, queryKey } } as any,
    create: {
      userId,
      source,
      queryKey,
      query,
      cursor: def,
      exhausted: false,
    },
    update: {
      query,
      // Keep existing cursor/exhausted by default.
    },
  });
}

async function updateCursor(params: { id: string; cursor: any; exhausted?: boolean }) {
  const { id, cursor, exhausted } = params;
  return await prisma.searchCursor.update({
    where: { id },
    data: {
      cursor,
      ...(typeof exhausted === "boolean" ? { exhausted } : {}),
    },
  });
}

async function filterOutAlreadyCollected(items: NormalizedItem[]): Promise<{ kept: NormalizedItem[]; skippedExisting: number }> {
  if (!items.length) return { kept: [], skippedExisting: 0 };

  const urlList: string[] = [];
  const uidList: string[] = [];

  // Canonicalize URLs so our check matches the DB uniqueness constraint.
  for (const it of items) {
    const u = it.url ? canonicalizeUrl(it.url) : "";
    if (u) {
      it.url = u;
      urlList.push(u);
    } else if (it.uid) {
      uidList.push(it.uid);
    }
  }

  const [existingByUrl, existingByUid] = await Promise.all([
    urlList.length
      ? prisma.contentItem.findMany({ where: { url: { in: Array.from(new Set(urlList)) } }, select: { url: true } })
      : Promise.resolve([]),
    uidList.length
      ? prisma.contentItem.findMany({ where: { uid: { in: Array.from(new Set(uidList)) } }, select: { uid: true } })
      : Promise.resolve([]),
  ]);

  const existingUrlSet = new Set(existingByUrl.map((r) => String(r.url || "")).filter(Boolean));
  const existingUidSet = new Set(existingByUid.map((r) => String(r.uid || "")).filter(Boolean));

  const kept: NormalizedItem[] = [];
  for (const it of items) {
    const u = it.url ? canonicalizeUrl(it.url) : "";
    if (u) {
      if (existingUrlSet.has(u)) continue;
      kept.push(it);
      continue;
    }

    const uid = String(it.uid || "").trim();
    if (uid && existingUidSet.has(uid)) continue;
    kept.push(it);
  }

  return { kept, skippedExisting: Math.max(0, items.length - kept.length) };
}

function filterOutSeenThisRun(items: NormalizedItem[], seen: { urls: Set<string>; uids: Set<string> }): { kept: NormalizedItem[]; skippedRunDup: number } {
  if (!items.length) return { kept: [], skippedRunDup: 0 };

  const kept: NormalizedItem[] = [];
  let skipped = 0;

  for (const it of items) {
    const url = it.url ? canonicalizeUrl(it.url) : "";
    const uid = String(it.uid || "").trim();

    if (url) {
      if (seen.urls.has(url)) {
        skipped += 1;
        continue;
      }
      seen.urls.add(url);
      kept.push(it);
      continue;
    }

    if (uid) {
      if (seen.uids.has(uid)) {
        skipped += 1;
        continue;
      }
      seen.uids.add(uid);
      kept.push(it);
      continue;
    }

    // No url and no uid: keep (should be rare)
    kept.push(it);
  }

  return { kept, skippedRunDup: skipped };
}

async function runNaverNews(outRoot: string, q: string, opts?: { start?: number; maxPages?: number }) {
  const start = Math.max(1, Math.trunc(opts?.start ?? 1));
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? 1));

  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "50",
    "--start",
    String(start),
    "--max_pages",
    String(maxPages),
    "--sort",
    "date",
    "--lookback_days",
    "3",
    "--sleep",
    "0.2",
    "--state",
    path.join(outRoot, "state.json"),
    "--query",
    q,
  ];

  const env = buildCollectorEnv();
  const r = await runPythonScript({
    scriptPath: "collectors/scripts/naver_news_minmax_collector.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });

  if (r.code !== 0) {
    throw new Error(`naver_news failed (code=${r.code}).\n${r.stderr}`);
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "items.jsonl"));
  return parseNaverNewsRows(rows);
}

async function runNaverBlog(outRoot: string, q: string, opts?: { start?: number; maxPages?: number }) {
  const start = Math.max(1, Math.trunc(opts?.start ?? 1));
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? 1));

  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "50",
    "--start",
    String(start),
    "--max_pages",
    String(maxPages),
    "--sort",
    "date",
    "--lookback_days",
    "3",
    "--sleep",
    "0.2",
    "--state",
    path.join(outRoot, "state.json"),
    "--query",
    q,
  ];

  const env = buildCollectorEnv();
  const r = await runPythonScript({
    scriptPath: "collectors/scripts/naver_blog_minmax_collector.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });

  if (r.code !== 0) {
    throw new Error(`naver_blog failed (code=${r.code}).\n${r.stderr}`);
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "items.jsonl"));
  return parseNaverBlogRows(rows);
}

async function runNaverShop(outRoot: string, q: string, opts?: { start?: number; maxPages?: number }) {
  const start = Math.max(1, Math.trunc(opts?.start ?? 1));
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? 1));

  const args: string[] = [
    "--out",
    outRoot,
    "--display",
    "50",
    "--start",
    String(start),
    "--max_pages",
    String(maxPages),
    "--sort",
    "date",
    "--sleep",
    "0.2",
    "--query",
    q,
  ];

  const env = buildCollectorEnv();
  const r = await runPythonScript({
    scriptPath: "collectors/scripts/naver_shop_minmax_collector.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 5,
  });

  if (r.code !== 0) {
    throw new Error(`naver_shop failed (code=${r.code}).\n${r.stderr}`);
  }

  const rows = await readJsonl<any>(path.join(outRoot, "items.jsonl"));
  return parseNaverShopRows(rows);
}


async function runNaverCafe(outRoot: string, q: string, opts?: { start?: number; maxPages?: number }) {
  const start = Math.max(1, Math.trunc(opts?.start ?? 1));
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? 1));
  // outRoot kept for parity with other collectors (not used - direct API)
  void outRoot;
  return await runNaverSearchApi({
    endpoint: "cafearticle",
    query: q,
    start,
    maxPages,
    display: 50,
    sort: "date",
    timeoutMs: 10_000,
  });
}

async function runNaverKin(outRoot: string, q: string, opts?: { start?: number; maxPages?: number }) {
  const start = Math.max(1, Math.trunc(opts?.start ?? 1));
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? 1));
  void outRoot;
  return await runNaverSearchApi({
    endpoint: "kin",
    query: q,
    start,
    maxPages,
    display: 50,
    sort: "date",
    timeoutMs: 10_000,
  });
}

async function runNaverWebkr(outRoot: string, q: string, opts?: { start?: number; maxPages?: number }) {
  const start = Math.max(1, Math.trunc(opts?.start ?? 1));
  const maxPages = Math.max(1, Math.trunc(opts?.maxPages ?? 1));
  void outRoot;
  return await runNaverSearchApi({
    endpoint: "webkr",
    query: q,
    start,
    maxPages,
    display: 50,
    sort: "date",
    timeoutMs: 10_000,
  });
}

async function runGoogleCse(outRoot: string, q: string, opts?: { pageStart?: number; pages?: number }) {
  const pageStart = Math.max(0, Math.trunc(opts?.pageStart ?? 0));
  const pages = Math.max(1, Math.trunc(opts?.pages ?? 1));

  const args: string[] = [
    "--out_root",
    outRoot,
    "--mode",
    "explore",
    "--max_units",
    String(Math.max(1, Math.min(20, pages * 2))),
    "--pages",
    String(pages),
    "--page_start",
    String(pageStart),
    "--num",
    "10",
    "--date_restrict",
    "d30",
    "--hl",
    "ko",
    "--gl",
    "KR",
    "--no_raw",
    "--query",
    cseQueryWithSites(q),
  ];

  const env = buildCollectorEnv();
  const r = await runPythonScript({
    scriptPath: "collectors/scripts/gcs_onefile_explore_mincost.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 6,
  });

  if (r.code !== 0) {
    throw new Error(`google_cse failed (code=${r.code}).\n${r.stderr}`);
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "tables", "items.jsonl"));
  return parseGoogleCseRows(rows);
}

async function runGoogleKg(outRoot: string, surfaces: string[]) {
  const args: string[] = ["--out_root", outRoot, "--max_units", "8", "--languages", "ko", "--limit", "10"];
  for (const s of surfaces) args.push("--surface", s);

  const env = buildCollectorEnv();
  const r = await runPythonScript({
    scriptPath: "collectors/scripts/kg_onefile_minunit_maxinfo.py",
    args,
    env,
    timeoutMs: 1000 * 60 * 6,
  });

  if (r.code !== 0) {
    throw new Error(`google_kg failed (code=${r.code}).\n${r.stderr}`);
  }

  const newest = await findNewestChildDir(outRoot);
  if (!newest) return [];
  const rows = await readJsonl<any>(path.join(newest, "tables", "best_entities.jsonl"));
  return parseGoogleKgRows(rows);
}

async function runYoutube(outRoot: string, term: string, opts?: { maxResults?: number; pageToken?: string | null }) {
  const maxResults = Math.max(1, Math.min(50, Math.trunc(opts?.maxResults ?? 30)));
  const pageToken = String(opts?.pageToken || "");

  // SEARCH mode: 실제 keyword 검색 + nextPageToken 지원
  return await runYoutubeVideoSearch({
    outRoot,
    query: term,
    maxResults,
    mode: "SEARCH",
    pageToken,
  });
}

router.post("/run", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const parsed = RunBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid request", details: parsed.error.flatten() });
  }

  const query = parsed.data.query.trim();
  const queryKey = normalizeQueryKey(query);

  const sources = parsed.data.sources ?? ["NAVER_NEWS", "NAVER_BLOG", "GOOGLE_CSE", "YOUTUBE"];
  const targetCount = parsed.data.targetCount ?? 30;

  const resetCursor = Boolean(parsed.data.resetCursor);
  if (resetCursor) {
    // Reset per-user pagination state for this query so the next run starts from the first page again.
    // Useful after hitting source limits (e.g., Naver start<=1000) or when the user wants a refresh.
    await prisma.searchCursor.deleteMany({
      where: {
        userId: user.id,
        queryKey,
        source: { in: sources.filter(supportsCursor) },
      },
    });
  }

  const run = await prisma.searchRun.create({
    data: {
      userId: user.id,
      query,
      sources,
      status: "RUNNING",
    },
  });

  const baseOutDir = path.join(process.cwd(), "outputs", "search", user.id, run.id);
  await ensureDir(baseOutDir);

  const meta: any = { query, queryKey, sources, targetCount, sourcesStatus: [] as any[], warnings: [] as any[] };
  const sourceStatus: Record<string, any> = {};

  // In-run de-dup across sources/pages
  const seen = { urls: new Set<string>(), uids: new Set<string>() };

  try {
    let all: NormalizedItem[] = [];

    // Cursor-backed pagination:
    // - Never re-collect the same page for (userId, source, queryKey)
    // - Prefer "next page" rather than re-ingesting duplicates
    for (const s of sources) {
      if (all.length >= targetCount) break;

      // --- CURSOR ---
      let cursorRow: any = null;
      if (supportsCursor(s)) {
        cursorRow = await getOrCreateCursor({ userId: user.id, source: s, query, queryKey });
      }

      if (cursorRow?.exhausted) {
        meta.sourcesStatus.push({ source: s, ok: true, got: 0, skipped: "exhausted" });
        sourceStatus[s.toLowerCase()] = { ok: true, got: 0, exhausted: true };
        continue;
      }

      try {
        if (s === "NAVER_NEWS") {
          const out = path.join(baseOutDir, "naver_news");
          await ensureDir(out);

          const start = Math.max(1, Math.trunc(cursorRow?.cursor?.start ?? 1));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 50)));

          const itemsRaw = await runNaverNews(out, query, { start, maxPages: pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextStart = start + 50 * pages;
          const exhausted = itemsRaw.length === 0 || nextStart > 1000;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { start: nextStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { start, nextStart, exhausted } });
          sourceStatus.naver_news = { ok: true, got: kept.length, cursor: { start, nextStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }

        if (s === "NAVER_BLOG") {
          const out = path.join(baseOutDir, "naver_blog");
          await ensureDir(out);

          const start = Math.max(1, Math.trunc(cursorRow?.cursor?.start ?? 1));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 50)));

          const itemsRaw = await runNaverBlog(out, query, { start, maxPages: pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextStart = start + 50 * pages;
          const exhausted = itemsRaw.length === 0 || nextStart > 1000;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { start: nextStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { start, nextStart, exhausted } });
          sourceStatus.naver_blog = { ok: true, got: kept.length, cursor: { start, nextStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }

        if (s === "NAVER_SHOP") {
          const out = path.join(baseOutDir, "naver_shop");
          await ensureDir(out);

          const start = Math.max(1, Math.trunc(cursorRow?.cursor?.start ?? 1));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 50)));

          const itemsRaw = await runNaverShop(out, query, { start, maxPages: pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextStart = start + 50 * pages;
          const exhausted = itemsRaw.length === 0 || nextStart > 1000;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { start: nextStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { start, nextStart, exhausted } });
          sourceStatus.naver_shop = { ok: true, got: kept.length, cursor: { start, nextStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }



        if (s === "NAVER_CAFE") {
          const out = path.join(baseOutDir, "naver_cafe");
          await ensureDir(out);

          const start = Math.max(1, Math.trunc(cursorRow?.cursor?.start ?? 1));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 50)));

          const itemsRaw = await runNaverCafe(out, query, { start, maxPages: pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextStart = start + 50 * pages;
          const exhausted = itemsRaw.length === 0 || nextStart > 1000;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { start: nextStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { start, nextStart, exhausted } });
          sourceStatus.naver_cafe = { ok: true, got: kept.length, cursor: { start, nextStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }

        if (s === "NAVER_KIN") {
          const out = path.join(baseOutDir, "naver_kin");
          await ensureDir(out);

          const start = Math.max(1, Math.trunc(cursorRow?.cursor?.start ?? 1));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 50)));

          const itemsRaw = await runNaverKin(out, query, { start, maxPages: pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextStart = start + 50 * pages;
          const exhausted = itemsRaw.length === 0 || nextStart > 1000;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { start: nextStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { start, nextStart, exhausted } });
          sourceStatus.naver_kin = { ok: true, got: kept.length, cursor: { start, nextStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }

        if (s === "NAVER_WEBKR") {
          const out = path.join(baseOutDir, "naver_webkr");
          await ensureDir(out);

          const start = Math.max(1, Math.trunc(cursorRow?.cursor?.start ?? 1));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 50)));

          const itemsRaw = await runNaverWebkr(out, query, { start, maxPages: pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextStart = start + 50 * pages;
          const exhausted = itemsRaw.length === 0 || nextStart > 1000;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { start: nextStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { start, nextStart, exhausted } });
          sourceStatus.naver_webkr = { ok: true, got: kept.length, cursor: { start, nextStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }
        if (s === "GOOGLE_CSE") {
          const out = path.join(baseOutDir, "google_cse");
          await ensureDir(out);

          const pageStart = Math.max(0, Math.trunc(cursorRow?.cursor?.pageStart ?? 0));
          const remaining = Math.max(0, targetCount - all.length);
          const desired = Math.max(1, Math.ceil(remaining * 2));
          const pages = Math.max(1, Math.min(maxPagesForSource(s), Math.ceil(desired / 10)));

          const itemsRaw = await runGoogleCse(out, query, { pageStart, pages });
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          const nextPageStart = pageStart + pages;
          const exhausted = itemsRaw.length === 0;
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { pageStart: nextPageStart }, exhausted });
          }

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: [query], got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup, cursor: { pageStart, nextPageStart, exhausted } });
          sourceStatus.google_cse = { ok: true, got: kept.length, cursor: { pageStart, nextPageStart }, skippedExisting, skippedRunDup, exhausted };
          continue;
        }

        if (s === "GOOGLE_KG") {
          const out = path.join(baseOutDir, "google_kg");
          await ensureDir(out);

          const surfaces = Array.from(new Set([query, query.split(/\s+/g)[0] || query])).slice(0, 3);
          const itemsRaw = await runGoogleKg(out, surfaces);
          const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(itemsRaw);
          const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

          all.push(...kept);

          meta.sourcesStatus.push({ source: s, ok: true, requestedQueries: surfaces, got: itemsRaw.length, kept: kept.length, skippedExisting, skippedRunDup });
          sourceStatus.google_kg = { ok: true, got: kept.length, skippedExisting, skippedRunDup };
          continue;
        }

        if (s === "YOUTUBE") {
          const outRoot = path.join(baseOutDir, "youtube");
          await ensureDir(outRoot);

          const cursorRow = await getOrCreateCursor({ userId: user.id, source: s, query, queryKey });

          if (cursorRow?.exhausted) {
            meta.sourcesStatus.push({
              source: s,
              ok: true,
              requestedQueries: [query],
              got: 0,
              note: "exhausted",
              cursor: cursorRow.cursor,
            });
            sourceStatus.youtube = { ok: true, got: 0, calls: [], note: "exhausted", mode: "SEARCH" };
            continue;
          }

          const maxPages = maxPagesForSource(s);
          let pageToken = String((cursorRow?.cursor as any)?.pageToken || "");
          let exhausted = false;

          let keptTotal = 0;
          let skippedExistingTotal = 0;
          let skippedRunDupTotal = 0;
          let callsTotal: any[] = [];
          let hadError = false;
          let youtubeErrorMsg = "";
          let usedQuery: string | undefined;

          for (let page = 0; page < maxPages && all.length < targetCount; page++) {
            const remaining = Math.max(0, targetCount - all.length);
            if (remaining <= 0) break;

            const desired = Math.max(1, Math.ceil(remaining * 2));
            // YouTube search API returns up to 50 results per page.
            const perPage = Math.max(1, Math.min(50, desired));

            const yt = await runYoutubeVideoSearch({ outRoot, query, maxResults: perPage, mode: "SEARCH", pageToken: pageToken || null });

            // Keep last query used by the collector (it may append a beauty context string).
            if (yt.status.ok) {
              usedQuery = (yt.status as any).usedQuery ?? usedQuery;
            }

            meta.sourcesStatus.push({
              source: s,
              ok: yt.status.ok,
              requestedQueries: [query],
              got: yt.status.got,
              youtube: yt.status,
              page: page + 1,
              cursor: { pageToken: pageToken ? "(set)" : "" },
            });

            if (!yt.status.ok) {
              const msg = yt.status.error?.message || "YouTube collector failed";
              meta.warnings.push({ source: s, error: msg });
              hadError = true;
              youtubeErrorMsg = msg;
              break;
            }

            callsTotal = callsTotal.concat(yt.status.calls || []);

            const rawCount = yt.items.length;
            const { kept: notYetInDb, skippedExisting } = await filterOutAlreadyCollected(yt.items);
            const { kept, skippedRunDup } = filterOutSeenThisRun(notYetInDb, seen);

            skippedExistingTotal += skippedExisting;
            skippedRunDupTotal += skippedRunDup;
            keptTotal += kept.length;
            all.push(...kept);

            const nextPageToken = String((yt.status as any).nextPageToken || "");
            pageToken = nextPageToken;

            exhausted = !nextPageToken || rawCount === 0;
            if (exhausted) break;
          }

          // Persist cursor regardless of whether we got new inserts: the whole point is to move forward.
          if (cursorRow) {
            await updateCursor({ id: cursorRow.id, cursor: { pageToken }, exhausted });
          }
          if (hadError) {
            sourceStatus.youtube = {
              ok: false,
              got: keptTotal,
              calls: callsTotal,
              mode: "SEARCH",
              usedQuery,
              nextPageToken: pageToken || null,
              error: { message: youtubeErrorMsg || "YouTube search failed" },
            };

            meta.sourcesStatus.push({
              source: s,
              ok: false,
              requestedQueries: [query],
              got: keptTotal,
              error: youtubeErrorMsg || "YouTube search failed",
            });
          } else {
            sourceStatus.youtube = {
              ok: true,
              got: keptTotal,
              calls: callsTotal,
              mode: "SEARCH",
              usedQuery,
              nextPageToken: pageToken || null,
              note: exhausted ? "exhausted" : undefined,
            };

            // Keep a compact summary in sourcesStatus too.
            meta.sourcesStatus.push({
              source: s,
              ok: true,
              requestedQueries: [query],
              got: keptTotal,
              skippedExisting: skippedExistingTotal,
              skippedRunDup: skippedRunDupTotal,
              exhausted,
            });
          }

          continue;
        }
      } catch (e) {
        const msg = errMsg(e);
        meta.sourcesStatus.push({ source: s, ok: false, requestedQueries: [query], got: 0, error: msg });
        sourceStatus[s.toLowerCase()] = { ok: false, error: { message: msg } };
        meta.warnings.push({ source: s, error: msg });
      }
    }

    all = dedupeByUid(all).slice(0, targetCount);

    const anySourceOk = meta.sourcesStatus.some((x: any) => x && x.ok === true);

    if (!anySourceOk) {
      const summary = meta.warnings
        .map((w: any) => {
          const e = w?.error;
          const msg = typeof e === "string" ? e : String(e?.message || e || "");
          return `${w.source}: ${msg.split("\n")[0]}`;
        })
        .join(" | ");
      throw new Error(`All sources failed. ${summary || "No items returned"}`);
    }

    const ingested = await ingestItems({ items: all, userId: user.id, collectionId: null, searchRunId: run.id });

    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        inserted: ingested.inserted,
        // Persist per-source failures (e.g. YouTube 401/403/quota) even if the overall run succeeded.
        error: meta.warnings.length ? JSON.stringify({ warnings: meta.warnings.slice(0, 10), sourcesStatus: meta.sourcesStatus }) : null,
      },
    });

    // Debug file
    await fs.writeFile(
      path.join(baseOutDir, "search_summary.json"),
      JSON.stringify({ searchRunId: run.id, ...meta, ingest: ingested }, null, 2),
      "utf8"
    );

    return res.json({ ok: true, searchRunId: run.id, inserted: ingested.inserted, sourceStatus, sourcesStatus: meta.sourcesStatus });
  } catch (e: any) {
    const msg = errMsg(e);
    await prisma.searchRun.update({
      where: { id: run.id },
      data: { status: "FAILED", error: msg },
    });

    return res.status(500).json({ ok: false, error: msg, searchRunId: run.id, sourceStatus, sourcesStatus: meta.sourcesStatus });
  }
});

router.get("/history", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const rows = await prisma.searchRun.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, query: true, sources: true, status: true, inserted: true, error: true, createdAt: true },
  });
  return res.json({ items: rows });
});

router.get("/:id/items", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  const id = String(req.params.id || "");
  const run = await prisma.searchRun.findFirst({ where: { id, userId: user.id } });
  if (!run) return res.status(404).json({ error: "Not found" });

  const items = await prisma.contentItem.findMany({
    where: { userId: user.id, searchRunId: id },
    orderBy: { collectedAt: "desc" },
    take: 200,
    select: {
      id: true,
      uid: true,
      userId: true,
      collectionId: true,
      collection: { select: { id: true, name: true } },
      source: true,
      title: true,
      summary: true,
      url: true,
      query: true,
      publishedAt: true,
      collectedAt: true,
    },
  });

  return res.json({ run: { id: run.id, query: run.query, status: run.status, createdAt: run.createdAt }, items });
});

export default router;
