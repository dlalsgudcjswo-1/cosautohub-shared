import fs from "fs/promises";
import path from "path";
import { prisma } from "../../prisma";
import { sha1 } from "../../utils/sha1";
import { geminiGenerateJson } from "../gemini";
import { expandBeautySearchTerms, scoreBeautyRelevanceLexicon } from "../keywords";
import type { ExtractedKeyword } from "../keywords";
import { parseYoutubeVideoRows } from "./parsers";
import type { NormalizedItem } from "./parsers";

type YoutubeCallLog = {
  endpoint: string;
  status: number;
  elapsedMs: number;
  resultCount?: number;
};

export type YoutubeRunStatus =
  | {
      ok: true;
      got: number;
      calls: YoutubeCallLog[];
      note?: string;
      mode?: "MOST_POPULAR" | "SEARCH";
      usedQuery?: string;
      nextPageToken?: string | null;
    }
  | {
      ok: false;
      got: 0;
      calls: YoutubeCallLog[];
      mode?: "MOST_POPULAR" | "SEARCH";
      error: {
        endpoint?: string;
        status?: number;
        reason?: string;
        message: string;
        elapsedMs?: number;
        paramsSummary?: Record<string, any>;
        responseSnippet?: string;
      };
    };
function maskApiKey(key: string) {
  const k = String(key || "").trim();
  if (!k) return "";
  if (k.length <= 12) return "****";
  return `${k.slice(0, 6)}****${k.slice(-4)}`;
}

function snippet(text: string, max = 800) {
  const s = String(text || "");
  if (s.length <= max) return s;
  return s.slice(0, max) + "…";
}

function safeInt(v: any): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(String(v));
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function safeDateFromIso(s: string): Date | null {
  const raw = String(s || "").trim();
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? d : null;
}

function parseIntEnv(name: string, fallback: number, opts?: { min?: number; max?: number }): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? fallback : parseInt(String(raw), 10);
  const v = Number.isFinite(n) ? n : fallback;
  const min = opts?.min ?? Number.NEGATIVE_INFINITY;
  const max = opts?.max ?? Number.POSITIVE_INFINITY;
  return Math.max(min, Math.min(max, v));
}

function parseFloatEnv(name: string, fallback: number, opts?: { min?: number; max?: number }): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? fallback : parseFloat(String(raw));
  const v = Number.isFinite(n) ? n : fallback;
  const min = opts?.min ?? Number.NEGATIVE_INFINITY;
  const max = opts?.max ?? Number.POSITIVE_INFINITY;
  return Math.max(min, Math.min(max, v));
}

function parseCommaSeparatedIds(raw: string): string[] {
  const s = String(raw || "")
    .split(",")
    .map((x) => String(x || "").trim())
    .filter(Boolean);
  // Keep order, de-dup
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of s) {
    if (seen.has(x)) continue;
    seen.add(x);
    out.push(x);
  }
  return out;
}

async function ensureDir(dir: string) {
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch {
    // ignore
  }
}

async function youtubeGet(endpoint: string, params: Record<string, string>, apiKey: string, calls: YoutubeCallLog[]) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    url.searchParams.set(k, String(v));
  }
  url.searchParams.set("key", apiKey);

  const started = Date.now();
  let res: any;
  let bodyText = "";
  try {
    res = await fetch(url.toString(), { method: "GET" });
    bodyText = await res.text();
  } catch (e: any) {
    const elapsedMs = Date.now() - started;
    console.error(`[youtube] ${endpoint} network_error elapsedMs=${elapsedMs} err=${String(e?.message || e)}`);
    throw {
      endpoint,
      status: undefined,
      elapsedMs,
      message: `Network error calling YouTube API (${endpoint}): ${String(e?.message || e)}`,
      responseSnippet: undefined,
    };
  }

  const elapsedMs = Date.now() - started;
  let json: any = null;
  try {
    json = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    json = null;
  }

  const resultCount = Array.isArray(json?.items) ? json.items.length : undefined;
  calls.push({ endpoint, status: res.status, elapsedMs, resultCount });

  console.info(
    `[youtube] ${endpoint} status=${res.status} elapsedMs=${elapsedMs}${typeof resultCount === "number" ? ` count=${resultCount}` : ""}`
  );

  if (!res.ok) {
    const err = json?.error;
    const reason = err?.errors?.[0]?.reason ? String(err.errors[0].reason) : undefined;
    const message = err?.message ? String(err.message) : res.statusText || `HTTP ${res.status}`;
    throw {
      endpoint,
      status: res.status,
      elapsedMs,
      reason,
      message,
      responseSnippet: snippet(bodyText),
    };
  }

  return json;
}

type YoutubeCategoryCache = {
  region: string;
  fetchedAt: string; // ISO
  items: { id: string; title: string }[];
  selectedIds: string[];
};

function pickBeautyCategoryIds(items: { id: string; title: string }[]): string[] {
  // NOTE:
  // User requirement: fetch ONLY cosmetics/beauty-related categories (no keyword-search endpoint).
  // We intentionally avoid hardcoding numeric IDs (e.g. 26) and instead select by localized
  // category titles from `videoCategories.list(regionCode=...)`.
  const keys = [
    // English
    "howto",
    "how to",
    "style",
    "beauty",
    "cosmetics",
    "makeup",
    "skin care",
    "skincare",
    // Korean (defensive / localized titles)
    "노하우",
    "하우투",
    "스타일",
    "뷰티",
    "화장품",
    "코스메틱",
    "메이크업",
    "스킨케어",
    "피부관리",
  ];

  const out: string[] = [];
  for (const it of items || []) {
    const title = String(it?.title || "").toLowerCase();
    if (!title) continue;
    if (!keys.some((k) => title.includes(k.toLowerCase()))) continue;
    const id = String(it?.id || "").trim();
    if (!id) continue;
    out.push(id);
  }

  // de-dup keep order
  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const id of out) {
    if (seen.has(id)) continue;
    seen.add(id);
    uniq.push(id);
  }
  return uniq;
}

async function loadCategoryCache(cacheFile: string, ttlMs: number): Promise<YoutubeCategoryCache | null> {
  try {
    const st = await fs.stat(cacheFile);
    const ageMs = Date.now() - st.mtimeMs;
    if (ageMs > ttlMs) return null;
    const raw = await fs.readFile(cacheFile, "utf8");
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return null;
    if (!Array.isArray(obj.items) || !Array.isArray(obj.selectedIds)) return null;
    if (!obj.region || !obj.fetchedAt) return null;
    return obj as YoutubeCategoryCache;
  } catch {
    return null;
  }
}

async function saveCategoryCache(cacheFile: string, data: YoutubeCategoryCache): Promise<void> {
  try {
    await ensureDir(path.dirname(cacheFile));
    await fs.writeFile(cacheFile, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // ignore
  }
}

async function getBeautyCategories(args: {
  region: string;
  apiKey: string;
  calls: YoutubeCallLog[];
}): Promise<{ categoryIds: string[]; categoryTitleById: Record<string, string>; note: string }> {
  const region = String(args.region || "KR").trim() || "KR";

  // Env override (highest priority)
  const overrideIds = parseCommaSeparatedIds(String(process.env.YOUTUBE_CATEGORY_IDS || ""));

  const ttlHours = parseIntEnv("YOUTUBE_CATEGORIES_CACHE_TTL_HOURS", 24, { min: 1, max: 168 });
  const ttlMs = ttlHours * 3600 * 1000;
  const cacheFile = path.join(process.cwd(), "outputs", "cache", `youtube_categories_${region}.json`);

  // If override is set, still try to load cached titles to provide category_title.
  const cached = await loadCategoryCache(cacheFile, ttlMs);
  const cachedTitleById: Record<string, string> = {};
  if (cached) {
    for (const it of cached.items || []) {
      const id = String(it?.id || "").trim();
      const title = String(it?.title || "").trim();
      if (!id || !title) continue;
      cachedTitleById[id] = title;
    }
  }

  if (overrideIds.length) {
    return {
      categoryIds: overrideIds,
      categoryTitleById: cachedTitleById,
      note: "env_override",
    };
  }

  if (cached) {
    const titleById: Record<string, string> = {};
    for (const it of cached.items || []) {
      const id = String(it?.id || "").trim();
      const title = String(it?.title || "").trim();
      if (!id || !title) continue;
      titleById[id] = title;
    }

    return {
      categoryIds: Array.isArray(cached.selectedIds) ? cached.selectedIds.map((x) => String(x || "").trim()).filter(Boolean) : [],
      categoryTitleById: titleById,
      note: "cache",
    };
  }

  // Fetch categories once per TTL window
  const json = await youtubeGet(
    "videoCategories",
    {
      part: "snippet",
      regionCode: region,
      hl: "ko-KR",
      fields: "items(id,snippet(title))",
    },
    args.apiKey,
    args.calls
  );

  const items: { id: string; title: string }[] = (json?.items || [])
    .map((x: any) => ({ id: String(x?.id || "").trim(), title: String(x?.snippet?.title || "").trim() }))
    .filter((x: any) => x.id && x.title);

  const selectedIds = pickBeautyCategoryIds(items);

  const titleById: Record<string, string> = {};
  for (const it of items) {
    titleById[it.id] = it.title;
  }

  await saveCategoryCache(cacheFile, {
    region,
    fetchedAt: new Date().toISOString(),
    items,
    selectedIds,
  });

  return {
    categoryIds: selectedIds,
    categoryTitleById: titleById,
    note: "api",
  };
}

async function fetchMostPopularVideos(args: {
  apiKey: string;
  calls: YoutubeCallLog[];
  region: string;
  categoryId?: string;
  maxResults: number;
}): Promise<any[]> {
  const region = String(args.region || "KR").trim() || "KR";
  // YouTube `videos.list` supports maxResults<=50 per request, but we can page using nextPageToken.
  // We allow collecting more candidates per category (for better recall) while keeping an upper bound.
  const hardCap = parseIntEnv("YOUTUBE_MOSTPOPULAR_MAX_PER_CATEGORY", 400, { min: 10, max: 1000 });
  const maxResults = Math.max(1, Math.min(hardCap, args.maxResults));

  const out: any[] = [];
  let pageToken = "";

  while (out.length < maxResults) {
    const perPage = Math.min(50, maxResults - out.length);
    const json = await youtubeGet(
      "videos",
      {
        part: "snippet,statistics",
        chart: "mostPopular",
        regionCode: region,
        videoCategoryId: args.categoryId ? String(args.categoryId) : "",
        maxResults: String(perPage),
        pageToken: pageToken || "",
        fields:
          "items(id,snippet(publishedAt,title,description,channelId,channelTitle,tags,categoryId,thumbnails),statistics(viewCount,likeCount,commentCount)),nextPageToken",
      },
      args.apiKey,
      args.calls
    );

    const items = Array.isArray(json?.items) ? json.items : [];
    for (const it of items) out.push(it);

    const next = String(json?.nextPageToken || "").trim();
    if (!next) break;
    pageToken = next;
  }

  return out;
}

async function fetchSearchVideoIds(args: {
  apiKey: string;
  calls: YoutubeCallLog[];
  region: string;
  query: string;
  maxResults: number;
  pageToken?: string | null;
}): Promise<{ ids: string[]; nextPageToken: string }> {
  const region = String(args.region || "KR").trim() || "KR";
  const perPage = Math.max(1, Math.min(50, args.maxResults));
  const json = await youtubeGet(
    "search",
    {
      part: "snippet",
      q: String(args.query || "").trim(),
      type: "video",
      regionCode: region,
      relevanceLanguage: String(process.env.YOUTUBE_RELEVANCE_LANGUAGE || "ko"),
      maxResults: String(perPage),
      pageToken: String(args.pageToken || "").trim(),
      fields: "items(id(videoId)),nextPageToken",
    },
    args.apiKey,
    args.calls
  );

  const items = Array.isArray(json?.items) ? json.items : [];
  const ids: string[] = [];
  for (const it of items) {
    const vid = String(it?.id?.videoId || "").trim();
    if (!vid) continue;
    ids.push(vid);
  }
  const nextPageToken = String(json?.nextPageToken || "").trim();
  return { ids, nextPageToken };
}

async function fetchVideosById(args: { apiKey: string; calls: YoutubeCallLog[]; ids: string[] }): Promise<any[]> {
  const ids = Array.from(new Set((args.ids || []).map((x) => String(x || "").trim()).filter(Boolean))).slice(0, 50);
  if (!ids.length) return [];

  const json = await youtubeGet(
    "videos",
    {
      part: "snippet,statistics",
      id: ids.join(","),
      fields:
        "items(id,snippet(publishedAt,title,description,channelId,channelTitle,tags,categoryId,thumbnails),statistics(viewCount,likeCount,commentCount))",
    },
    args.apiKey,
    args.calls
  );

  const items = Array.isArray(json?.items) ? json.items : [];
  return items;
}

type YoutubeChannel = {
  channelId: string;
  title?: string;
  customUrl?: string;
  subscriberCount?: number | null;
  viewCount?: number | null;
  videoCount?: number | null;
  thumbnailUrl?: string;
  // Keep original fields too (debugging)
  snippet?: any;
  statistics?: any;
};

async function fetchChannelsById(args: { apiKey: string; calls: YoutubeCallLog[]; ids: string[] }): Promise<Record<string, YoutubeChannel>> {
  const out: Record<string, YoutubeChannel> = {};
  const ids = args.ids.map((x) => String(x || "").trim()).filter(Boolean);
  if (ids.length === 0) return out;

  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const json = await youtubeGet(
      "channels",
      {
        part: "snippet,statistics",
        id: batch.join(","),
        fields: "items(id,snippet(title,customUrl,thumbnails),statistics(subscriberCount,viewCount,videoCount))",
      },
      args.apiKey,
      args.calls
    );

    for (const ch of json?.items || []) {
      const id = String(ch?.id || "").trim();
      if (!id) continue;
      const sn = ch?.snippet || {};
      const st = ch?.statistics || {};
      const thumb =
        String(sn?.thumbnails?.high?.url || "").trim() ||
        String(sn?.thumbnails?.default?.url || "").trim() ||
        String(sn?.thumbnails?.medium?.url || "").trim();

      out[id] = {
        channelId: id,
        title: String(sn?.title || "").trim(),
        customUrl: String(sn?.customUrl || "").trim() || undefined,
        subscriberCount: safeInt(st?.subscriberCount),
        viewCount: safeInt(st?.viewCount),
        videoCount: safeInt(st?.videoCount),
        thumbnailUrl: thumb || undefined,
        snippet: sn,
        statistics: st,
      };
    }
  }

  return out;
}

function buildFingerprint(meta: { videoId: string; channelId: string; publishedAt: string; title: string }): string {
  return sha1(`yt_beauty_v1|${meta.videoId}|${meta.channelId}|${meta.publishedAt}|${meta.title}`);
}

function extractYoutubeMeta(it: NormalizedItem): {
  videoId: string;
  channelId: string;
  publishedAt: string;
  title: string;
  tags: string[];
  shortDesc: string;
  categoryId: string;
  categoryTitle: string;
  channelTitle: string;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
} {
  const raw: any = it.raw || {};
  const videoId = String(raw?.videoId || raw?.video?.id || "").trim();
  const channelId = String(raw?.channelId || raw?.video?.snippet?.channelId || "").trim();
  const publishedAt = String(raw?.publishedAt || raw?.video?.snippet?.publishedAt || "").trim();
  const title = String(it.title || raw?.title || raw?.video?.snippet?.title || "").trim();
  const tags = Array.isArray(raw?.tags) ? raw.tags.map((x: any) => String(x || "").trim()).filter(Boolean) : [];
  const descRaw = String(raw?.video?.snippet?.description || "").trim();
  const shortDesc = descRaw.length > 200 ? descRaw.slice(0, 200) : descRaw;
  const categoryId = String(raw?.categoryId || raw?.video?.snippet?.categoryId || "").trim();
  const categoryTitle = String(raw?.categoryTitle || "").trim();
  const channelTitle = String(raw?.channelTitle || raw?.video?.snippet?.channelTitle || "").trim();
  const viewCount = typeof raw?.viewCount === "number" ? raw.viewCount : safeInt(raw?.video?.statistics?.viewCount);
  const likeCount = typeof raw?.likeCount === "number" ? raw.likeCount : safeInt(raw?.video?.statistics?.likeCount);
  const commentCount = typeof raw?.commentCount === "number" ? raw.commentCount : safeInt(raw?.video?.statistics?.commentCount);

  return {
    videoId,
    channelId,
    publishedAt,
    title,
    tags,
    shortDesc,
    categoryId,
    categoryTitle,
    channelTitle,
    viewCount,
    likeCount,
    commentCount,
  };
}

function isHighEngagement(meta: { viewCount: number | null; likeCount: number | null; commentCount: number | null }): boolean {
  const v = meta.viewCount || 0;
  const l = meta.likeCount || 0;
  const c = meta.commentCount || 0;
  // Conservative thresholds (avoid missing high-signal videos)
  return v >= 200_000 || l >= 8_000 || c >= 800;
}

async function getChannelPriorBonus(channelId: string, cache: Map<string, number>): Promise<number> {
  const id = String(channelId || "").trim();
  if (!id) return 0;
  const prev = cache.get(id);
  if (typeof prev === "number") return prev;

  const N = 30;
  const rows = await prisma.youtubeBeautyRelevance.findMany({
    where: { channelId: id },
    orderBy: { createdAt: "desc" },
    take: N,
    select: { keep: true },
  });

  const total = rows.length;
  if (total < 10) {
    cache.set(id, 0);
    return 0;
  }

  const kept = rows.filter((r) => r.keep).length;
  const ratio = total ? kept / total : 0;

  // Bonus only when the channel is consistently cosmetics-focused.
  // ratio=0.70 -> +0.05, ratio=1.00 -> +0.20 (capped)
  const bonus = Math.max(0, Math.min(0.2, (ratio - 0.7) * 0.5 + 0.05));
  cache.set(id, bonus);
  return bonus;
}

function coerceStringArray(v: any): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .slice(0, 12);
}

function parseJsonSafe(text: string): any {
  const raw = String(text || "").trim();
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    // Attempt to extract JSON payload
    const a = raw.indexOf("[");
    const b = raw.lastIndexOf("]");
    if (a !== -1 && b !== -1 && b > a) {
      const sub = raw.slice(a, b + 1);
      try {
        return JSON.parse(sub);
      } catch {
        return null;
      }
    }

    const o1 = raw.indexOf("{");
    const o2 = raw.lastIndexOf("}");
    if (o1 !== -1 && o2 !== -1 && o2 > o1) {
      const sub = raw.slice(o1, o2 + 1);
      try {
        return JSON.parse(sub);
      } catch {
        return null;
      }
    }

    return null;
  }
}

async function classifyAmbiguousWithGemini(args: {
  model: string;
  rows: {
    fingerprint: string;
    meta: ReturnType<typeof extractYoutubeMeta>;
    score: number;
    baseScore: number;
    priorBonus: number;
    matches: ExtractedKeyword[];
    item: NormalizedItem;
  }[];
}): Promise<
  {
    fingerprint: string;
    keep: boolean;
    type: string;
    reason: string;
    normalized_topics: string[];
  }[]
> {
  const items = args.rows;

  const schema = {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        keep: { type: "boolean" },
        type: { type: "string" },
        reason: { type: "string" },
        normalized_topics: { type: "array", items: { type: "string" } },
      },
      required: ["keep", "type", "reason", "normalized_topics"],
    },
  };

  const payload = items.map((x) => ({
    title: x.meta.title,
    top_tags: x.meta.tags.slice(0, 10),
    short_desc: x.meta.shortDesc,
    category_title: x.meta.categoryTitle || x.meta.categoryId,
    channel_title: x.meta.channelTitle,
  }));

  const basePrompt =
    [
      "You are a strict classifier for Korean YouTube videos.",
      "Goal: keep ONLY videos that are truly about cosmetics products (skincare/makeup) such as product reviews, ingredient analysis, routines focused on cosmetics items, or comparisons.",
      "Drop (keep=false) videos primarily about: hair styling, fashion outfits, nails, perfume only, diet/health, general lifestyle/vlog, celebrity gossip, entertainment, ASMR not about cosmetics products, unboxing unrelated to cosmetics.",
      "Return JSON ONLY. No markdown. No extra keys.",
      "Output MUST be a JSON array with the same length and order as the input array.",
      "For each element:",
      "- keep: boolean",
      "- type: 'COSMETICS' or 'NON_COSMETICS'",
      "- reason: Korean, <=20 characters",
      "- normalized_topics: array of 1~8 short topics (Korean), empty if keep=false",
      "",
      "Input array:",
      JSON.stringify(payload),
    ].join("\n");

  let lastRaw = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt =
      attempt === 0
        ? basePrompt
        : [
            "Your previous output was not valid JSON for the required schema.",
            "Fix it and output ONLY a JSON array matching the schema.",
            "Do NOT include any explanation.",
            "Required length:",
            String(payload.length),
            "Previous output:",
            lastRaw,
            "Input array:",
            JSON.stringify(payload),
          ].join("\n");

    try {
      const raw = await geminiGenerateJson({
        prompt,
        model: args.model,
        responseSchema: schema,
        maxOutputTokens: 512,
        temperature: 0.1,
        topP: 0.95,
      });
      lastRaw = raw;

      const parsed = parseJsonSafe(raw);
      if (!Array.isArray(parsed) || parsed.length !== payload.length) {
        continue;
      }

      const out: any[] = [];
      for (const it of parsed) {
        const keep = Boolean(it?.keep);
        const type = String(it?.type || "").trim() || (keep ? "COSMETICS" : "NON_COSMETICS");
        const reason = String(it?.reason || "").trim().slice(0, 20) || (keep ? "화장품" : "비화장품");
        const normalized_topics = keep ? coerceStringArray(it?.normalized_topics).slice(0, 8) : [];
        out.push({ keep, type, reason, normalized_topics });
      }

      return out.map((r, i) => ({ fingerprint: items[i].fingerprint, ...r }));
    } catch (e: any) {
      lastRaw = String(e?.message || e);
      continue;
    }
  }

  // Fail safe: keep=false for all
  return items.map((x) => ({ fingerprint: x.fingerprint, keep: false, type: "NON_COSMETICS", reason: "파싱실패", normalized_topics: [] }));
}

async function writeDebugFile(outRoot: string, query: string, status: YoutubeRunStatus) {
  try {
    await ensureDir(outRoot);
    const payload = {
      ts: new Date().toISOString(),
      query,
      status,
    };
    await fs.writeFile(path.join(outRoot, "youtube_debug.json"), JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // ignore
  }
}

export async function runYoutubeVideoSearch(opts: {
  outRoot?: string;
  query: string;
  maxResults?: number;
  mode?: "MOST_POPULAR" | "SEARCH";
  pageToken?: string | null;
}): Promise<{ items: NormalizedItem[]; status: YoutubeRunStatus }> {
  const q = String(opts.query || "").trim();
  const maxResults = Math.max(10, Math.min(50, opts.maxResults ?? 15));

  const apiKey = String(process.env.YT_API_KEY || process.env.COSRADAR_YOUTUBE_APIKEY || "").trim();
  const maskedKey = maskApiKey(apiKey);
  const calls: YoutubeCallLog[] = [];

  const region = String(process.env.YOUTUBE_REGION || "KR").trim() || "KR";

  if (!apiKey) {
    const status: YoutubeRunStatus = {
      ok: false,
      got: 0,
      calls,
      error: {
        message: "Missing YouTube API key (set YT_API_KEY or COSRADAR_YOUTUBE_APIKEY)",
        paramsSummary: { region, maxResults },
      },
    };
    console.error(`[youtube] missing_api_key maxResults=${maxResults}`);
    if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
    return { items: [], status };
  }

  

  const mode = opts.mode ?? "MOST_POPULAR";

  if (mode === "SEARCH") {
    const appendContext = parseIntEnv("YOUTUBE_SEARCH_APPEND_CONTEXT", 1, { min: 0, max: 1 }) === 1;
    const context = String(
      process.env.YOUTUBE_SEARCH_CONTEXT || "화장품 스킨케어 메이크업 skincare makeup cosmetics"
    ).trim();

    let usedQuery = q;
    if (appendContext && context) {
      const lex = scoreBeautyRelevanceLexicon({ title: q, tags: [], shortDesc: "" });
      const looksBeauty =
        lex.beautyScore >= 0.35 || /화장품|스킨케어|메이크업|cosmetic|makeup|skincare/i.test(q);
      if (!looksBeauty) usedQuery = `${q} ${context}`.trim();
    }

    console.info(
      `[youtube] start search region=${region} maxResults=${maxResults} pageToken=${opts.pageToken ? "(set)" : ""} apiKey=${maskedKey}`
    );

    try {
      const { ids, nextPageToken } = await fetchSearchVideoIds({
        apiKey,
        calls,
        region,
        query: usedQuery,
        maxResults,
        pageToken: opts.pageToken ?? null,
      });

      if (!ids.length) {
        const status: YoutubeRunStatus = {
          ok: true,
          got: 0,
          calls,
          mode: "SEARCH",
          usedQuery,
          nextPageToken: nextPageToken || null,
          note: "No search results",
        };
        if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
        return { items: [], status };
      }

      const videoRows = await fetchVideosById({ apiKey, calls, ids });

      // Preserve original order from `search.list`
      const order = new Map(ids.map((id, i) => [id, i] as const));
      videoRows.sort(
        (a, b) =>
          (order.get(String(a?.id || "").trim()) ?? 0) -
          (order.get(String(b?.id || "").trim()) ?? 0)
      );

      const channelIds = Array.from(
        new Set(
          videoRows
            .map((r: any) => String(r?.snippet?.channelId || "").trim())
            .filter(Boolean)
            .slice(0, 2000)
        )
      );

      // Try DB first to avoid calling channels.list for already-known influencers.
      const existingInfluencers = await prisma.influencer.findMany({
        where: { platform: "YOUTUBE", handle: { in: channelIds } },
        select: {
          handle: true,
          displayName: true,
          followerCount: true,
          avatarUrl: true,
          customUrl: true,
          viewCount: true,
          videoCount: true,
        },
      });

      const channelById: Record<string, YoutubeChannel> = {};
      for (const inf of existingInfluencers) {
        const id = String(inf.handle || "").trim();
        if (!id) continue;
        channelById[id] = {
          channelId: id,
          title: inf.displayName || undefined,
          customUrl: inf.customUrl || undefined,
          subscriberCount: typeof inf.followerCount === "number" ? inf.followerCount : null,
          viewCount: typeof inf.viewCount === "bigint" ? Number(inf.viewCount) : null,
          videoCount: typeof inf.videoCount === "number" ? inf.videoCount : null,
          thumbnailUrl: inf.avatarUrl || undefined,
        };
      }

      const missingChannelIds = channelIds.filter((id) => !channelById[id]);
      if (missingChannelIds.length) {
        const fetched = await fetchChannelsById({ apiKey, calls, ids: missingChannelIds });
        Object.assign(channelById, fetched);
      }

      const collectedAt = new Date();
      const parsed = parseYoutubeVideoRows(videoRows, {
        query: q,
        collectedAt,
        channelById,
      });

      const status: YoutubeRunStatus = {
        ok: true,
        got: parsed.length,
        calls,
        mode: "SEARCH",
        usedQuery,
        nextPageToken: nextPageToken || null,
      };

      if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
      return { items: parsed.slice(0, maxResults), status };
    } catch (e: any) {
      const status: YoutubeRunStatus = {
        ok: false,
        got: 0,
        calls,
        mode: "SEARCH",
        error: {
          endpoint: e?.endpoint,
          status: e?.status,
          reason: e?.reason,
          message: String(e?.message || e),
          elapsedMs: e?.elapsedMs,
          responseSnippet: e?.responseSnippet,
          paramsSummary: {
            region,
            maxResults,
            pageToken: opts.pageToken || "",
          },
        },
      };
      console.error(`[youtube] search failed: ${status.error.message}`);
      if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
      return { items: [], status };
    }
  }
console.info(`[youtube] start mostPopular region=${region} maxResults=${maxResults} apiKey=${maskedKey}`);

  try {
    const cat = await getBeautyCategories({ region, apiKey, calls });
    const categoryIds = Array.from(new Set((cat.categoryIds || []).map((x) => String(x || "").trim()).filter(Boolean)));

    // User requirement: fetch videos from cosmetics/beauty categories ONLY.
    // We do not fall back to "all categories" unless the caller explicitly overrides IDs.
    // If selection fails (unexpected), return 0 with a clear note; callers can set
    // YOUTUBE_CATEGORY_IDS to override.
    const categoriesToFetch = categoryIds;
    if (categoriesToFetch.length === 0) {
      const status: YoutubeRunStatus = {
        ok: true,
        got: 0,
        calls,
        note: `No cosmetics categories selected. Set YOUTUBE_CATEGORY_IDS to override. categoriesSource=${cat.note}`,
      };
      if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
      return { items: [], status };
    }

    // IMPORTANT:
    // YouTube mostPopular is NOT query-based. To improve recall for downstream filtering and
    // query-aware ranking, we fetch a larger candidate pool per category (paged; maxResults<=50 per request).
    const candidateBudget = parseIntEnv("YOUTUBE_MOSTPOPULAR_CANDIDATE_BUDGET", 400, { min: 50, max: 2000 });
    const candidatesPerCategory = Math.max(50, Math.ceil(candidateBudget / Math.max(1, categoriesToFetch.length)));

    const videoRows: any[] = [];
    for (const categoryId of categoriesToFetch) {
      const rows = await fetchMostPopularVideos({
        apiKey,
        calls,
        region,
        categoryId: categoryId || undefined,
        maxResults: candidatesPerCategory,
      });
      for (const r of rows) videoRows.push(r);
    }

    // De-dup videos
    const byVideoId = new Map<string, any>();
    for (const r of videoRows) {
      const id = String(r?.id || "").trim();
      if (!id) continue;
      if (!byVideoId.has(id)) byVideoId.set(id, r);
    }
    const uniqRows = Array.from(byVideoId.values());

    if (uniqRows.length === 0) {
      const status: YoutubeRunStatus = { ok: true, got: 0, calls, note: "No mostPopular videos returned" };
      if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
      return { items: [], status };
    }

    // Channel enrichment (batch=50)
    const channelIds = Array.from(
      new Set(
        uniqRows
          .map((r: any) => String(r?.snippet?.channelId || "").trim())
          .filter(Boolean)
          .slice(0, 2000)
      )
    );

    // Try DB first to avoid calling channels.list for already-known influencers.
    // (추가 API 거의 0: 신규 channelId만 channels.list 배치 호출)
    const existingInfluencers = await prisma.influencer.findMany({
      where: { platform: "YOUTUBE", handle: { in: channelIds } },
      select: {
        handle: true,
        displayName: true,
        followerCount: true,
        avatarUrl: true,
        customUrl: true,
        viewCount: true,
        videoCount: true,
      },
    });

    const channelById: Record<string, YoutubeChannel> = {};
    for (const inf of existingInfluencers) {
      const id = String(inf.handle || "").trim();
      if (!id) continue;
      channelById[id] = {
        channelId: id,
        title: inf.displayName || undefined,
        customUrl: inf.customUrl || undefined,
        subscriberCount: typeof inf.followerCount === "number" ? inf.followerCount : null,
        // Prisma BigInt -> JS bigint
        viewCount: typeof inf.viewCount === "bigint" ? Number(inf.viewCount) : null,
        videoCount: typeof inf.videoCount === "number" ? inf.videoCount : null,
        thumbnailUrl: inf.avatarUrl || undefined,
      };
    }

    const missingChannelIds = channelIds.filter((id) => !channelById[id]);
    if (missingChannelIds.length) {
      const fetched = await fetchChannelsById({ apiKey, calls, ids: missingChannelIds });
      Object.assign(channelById, fetched);
    }

    // Parse into normalized items
    const collectedAt = new Date();
    const parsed = parseYoutubeVideoRows(uniqRows, {
      query: q,
      collectedAt,
      channelById,
      categoryTitleById: cat.categoryTitleById,
    });

    // --- STEP10: Beauty relevance filter (lexicon -> Gemini only for ambiguous) ---
    const metas = parsed.map((it) => ({ it, meta: extractYoutubeMeta(it) }));

    // Query-time bilingual expansion (Korean <-> English) for relevance scoring/ranking.
    // NOTE: This is intentionally NOT part of the "keep/drop" decision so caching remains valid.
    const expandedQueryTerms = expandBeautySearchTerms(q, { maxExpanded: 100 });
    // Keep query-match info in-memory only (do not persist into ContentItem.raw).
    const queryMatchByUid = new Map<string, { score: number; matched: string[] }>();
    if (expandedQueryTerms.length) {
      for (const { it, meta } of metas) {
        const title = String(meta.title || "").toLowerCase();
        const tags = Array.isArray(meta.tags) ? meta.tags.join(" ").toLowerCase() : "";
        const desc = String(meta.shortDesc || "").toLowerCase();

        let score = 0;
        const matched: string[] = [];
        for (const term of expandedQueryTerms) {
          const t = String(term || "").trim().toLowerCase();
          if (!t || t.length < 2) continue;

          if (title && title.includes(t)) {
            score += 2;
            matched.push(t);
            continue;
          }
          if (tags && tags.includes(t)) {
            score += 1.5;
            matched.push(t);
            continue;
          }
          if (desc && desc.includes(t)) {
            score += 1;
            matched.push(t);
            continue;
          }
        }

        queryMatchByUid.set(it.uid, {
          score: Math.round(score * 100) / 100,
          matched: Array.from(new Set(matched)).slice(0, 10),
        });
      }
    }
    const fingerprints = metas
      .map(({ meta }) => (meta.videoId && meta.channelId && meta.publishedAt ? buildFingerprint(meta) : ""))
      .filter(Boolean);

    const cachedRows = fingerprints.length
      ? await prisma.youtubeBeautyRelevance.findMany({
          where: { fingerprint: { in: fingerprints } },
          select: { fingerprint: true, keep: true, reason: true, normalizedTopics: true, beautyScore: true, method: true, model: true },
        })
      : [];

    const cachedByFp = new Map<string, any>();
    for (const r of cachedRows) cachedByFp.set(r.fingerprint, r);

    const priorCache = new Map<string, number>();

    type Pending = {
      fingerprint: string;
      meta: ReturnType<typeof extractYoutubeMeta>;
      score: number;
      baseScore: number;
      priorBonus: number;
      matches: ExtractedKeyword[];
      item: NormalizedItem;
    };

    const geminiCandidates: Pending[] = [];
    const decided: { item: NormalizedItem; keep: boolean }[] = [];

    // Pre-compute channel priors for channels that appear in uncached items.
    for (const { it, meta } of metas) {
      if (!meta.videoId || !meta.channelId || !meta.publishedAt) {
        decided.push({ item: it, keep: false });
        continue;
      }

      const fp = buildFingerprint(meta);
      const cached = cachedByFp.get(fp);
      if (cached) {
        (it.raw as any).beautyRelevance = {
          fingerprint: fp,
          keep: Boolean(cached.keep),
          reason: String(cached.reason || ""),
          normalized_topics: Array.isArray(cached.normalizedTopics) ? cached.normalizedTopics : [],
          beautyScore: typeof cached.beautyScore === "number" ? cached.beautyScore : null,
          method: String(cached.method || "CACHE"),
          model: String(cached.model || ""),
        };
        decided.push({ item: it, keep: Boolean(cached.keep) });
        continue;
      }

      const { beautyScore: baseScore, matches, topTags } = scoreBeautyRelevanceLexicon({
        title: meta.title,
        tags: meta.tags,
        shortDesc: meta.shortDesc,
      });

      const priorBonus = await getChannelPriorBonus(meta.channelId, priorCache);
      const score = Math.round((baseScore + priorBonus) * 100) / 100;

      // Cosmetics categories are already scoped (videoCategories.list + mostPopular(videoCategoryId)).
      // Apply a weaker lexicon threshold to improve recall.
      const thresholdCosmetics = parseFloatEnv("YOUTUBE_BEAUTY_SCORE_THRESHOLD_COSMETICS", 0.4, { min: 0, max: 10 });
      const thresholdOther = parseFloatEnv("YOUTUBE_BEAUTY_SCORE_THRESHOLD_OTHER", 1.0, { min: 0, max: 10 });
      const inCosmeticsCategory = categoryIds.includes(String(meta.categoryId || "").trim());
      const threshold = inCosmeticsCategory ? thresholdCosmetics : thresholdOther;

      const ambiguousLow = parseFloatEnv("YOUTUBE_BEAUTY_AMBIGUOUS_LOW", 0.8, { min: 0, max: 10 });
      const ambiguousHigh = parseFloatEnv("YOUTUBE_BEAUTY_AMBIGUOUS_HIGH", 1.2, { min: 0, max: 10 });

      const engagementHigh = isHighEngagement({
        viewCount: meta.viewCount,
        likeCount: meta.likeCount,
        commentCount: meta.commentCount,
      });

      const near = score >= ambiguousLow && score < ambiguousHigh;
      // User requirement: "화장품 카테고리에서는 필터 약하게".
      // In cosmetics-scoped categories, do not spend Gemini budget; rely on lexicon only.
      const wantGemini = !inCosmeticsCategory && (near || (engagementHigh && score >= 0.5 && score < ambiguousHigh));

      if (!wantGemini || !process.env.GEMINI_API_KEY) {
        // If Gemini is not available, fall back to lexicon threshold decision.
        const keep = score >= threshold;
        (it.raw as any).beautyRelevance = {
          fingerprint: fp,
          keep,
          type: keep ? "COSMETICS" : "NON_COSMETICS",
          reason: keep ? "lexicon" : "low_score",
          normalized_topics: [],
          beautyScore: score,
          baseScore,
          priorBonus,
          top_tags: topTags,
          matched: matches.slice(0, 10).map((m: any) => ({ keyword: m.keyword, category: m.category, weight: m.weight })),
          method: process.env.GEMINI_API_KEY ? "LEXICON" : "LEXICON_ONLY",
        };

        await prisma.youtubeBeautyRelevance.upsert({
          where: { fingerprint: fp },
          create: {
            fingerprint: fp,
            channelId: meta.channelId,
            videoId: meta.videoId,
            publishedAt: safeDateFromIso(meta.publishedAt),
            title: meta.title,
            beautyScore: score,
            keep,
            reason: keep ? "lexicon" : "low_score",
            normalizedTopics: [],
            method: process.env.GEMINI_API_KEY ? "LEXICON" : "LEXICON_ONLY",
            model: null,
          },
          update: {
            beautyScore: score,
            keep,
            reason: keep ? "lexicon" : "low_score",
            normalizedTopics: [],
            method: process.env.GEMINI_API_KEY ? "LEXICON" : "LEXICON_ONLY",
            model: null,
          },
        });

        decided.push({ item: it, keep });
        continue;
      }

      // Gemini path (ambiguous only)
      (it.raw as any).beautyRelevance = {
        fingerprint: fp,
        keep: null,
        beautyScore: score,
        baseScore,
        priorBonus,
        top_tags: topTags,
        matched: matches.slice(0, 10).map((m: any) => ({ keyword: m.keyword, category: m.category, weight: m.weight })),
        method: "PENDING_GEMINI",
      };

      geminiCandidates.push({ fingerprint: fp, meta, score, baseScore, priorBonus, matches, item: it });
    }

    // Batch Gemini calls (Flash-Lite by default)
    if (geminiCandidates.length) {
      const model = String(process.env.YOUTUBE_GEMINI_MODEL || "gemini-2.0-flash-lite").trim() || "gemini-2.0-flash-lite";
      const batchSize = 20;
      for (let i = 0; i < geminiCandidates.length; i += batchSize) {
        const batch = geminiCandidates.slice(i, i + batchSize);
        const results = await classifyAmbiguousWithGemini({ model, rows: batch });

        const byFp = new Map(results.map((r) => [r.fingerprint, r]));

        for (const row of batch) {
          const r = byFp.get(row.fingerprint) || {
            fingerprint: row.fingerprint,
            keep: false,
            type: "NON_COSMETICS",
            reason: "파싱실패",
            normalized_topics: [],
          };

          const t = String(r.type || "").trim().toUpperCase();
          const keep = Boolean(r.keep) && t === "COSMETICS";
          const reason = String(r.reason || "").trim().slice(0, 20) || (keep ? "화장품" : "비화장품");
          const topics = keep ? coerceStringArray(r.normalized_topics).slice(0, 8) : [];

          (row.item.raw as any).beautyRelevance = {
            ...(row.item.raw as any).beautyRelevance,
            keep,
            type: keep ? "COSMETICS" : "NON_COSMETICS",
            reason,
            normalized_topics: topics,
            method: "GEMINI",
            model,
          };

          await prisma.youtubeBeautyRelevance.upsert({
            where: { fingerprint: row.fingerprint },
            create: {
              fingerprint: row.fingerprint,
              channelId: row.meta.channelId,
              videoId: row.meta.videoId,
              publishedAt: safeDateFromIso(row.meta.publishedAt),
              title: row.meta.title,
              beautyScore: row.score,
              keep,
              reason,
              normalizedTopics: topics,
              method: "GEMINI",
              model,
            },
            update: {
              beautyScore: row.score,
              keep,
              reason,
              normalizedTopics: topics,
              method: "GEMINI",
              model,
            },
          });

          decided.push({ item: row.item, keep });
        }
      }
    }

    const keptItems = decided.filter((d) => d.keep).map((d) => d.item);

    // Rank by query-match score first (bilingual expanded), then engagement, then beauty score.
    keptItems.sort((a, b) => {
      const aQ = Number(queryMatchByUid.get(a.uid)?.score || 0);
      const bQ = Number(queryMatchByUid.get(b.uid)?.score || 0);
      if (aQ !== bQ) return bQ - aQ;

      const aView = safeInt((a?.raw as any)?.viewCount) ?? 0;
      const bView = safeInt((b?.raw as any)?.viewCount) ?? 0;
      if (aView !== bView) return bView - aView;

      const aLike = safeInt((a?.raw as any)?.likeCount) ?? 0;
      const bLike = safeInt((b?.raw as any)?.likeCount) ?? 0;
      if (aLike !== bLike) return bLike - aLike;

      const aScore = Number((a?.raw as any)?.beautyRelevance?.beautyScore || 0);
      const bScore = Number((b?.raw as any)?.beautyRelevance?.beautyScore || 0);
      if (aScore !== bScore) return bScore - aScore;

      const aTime = Date.parse(String(a?.publishedAt || "")) || 0;
      const bTime = Date.parse(String(b?.publishedAt || "")) || 0;
      return bTime - aTime;
    });

    const limitedKeptItems = keptItems.slice(0, maxResults);

    const status: YoutubeRunStatus = {
      ok: true,
      got: limitedKeptItems.length,
      calls,
      note: `mostPopular region=${region} categories=${categoryIds.length ? categoryIds.join(",") : "(all)"} categoriesSource=${cat.note}`,
    };

    if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
    return { items: limitedKeptItems, status };
  } catch (e: any) {
    const status: YoutubeRunStatus = {
      ok: false,
      got: 0,
      calls,
      error: {
        endpoint: e?.endpoint,
        status: e?.status,
        reason: e?.reason,
        message: String(e?.message || e || "Unknown error"),
        elapsedMs: e?.elapsedMs,
        paramsSummary: {
          region,
          maxResults,
        },
        responseSnippet: e?.responseSnippet,
      },
    };

    console.error(
      `[youtube] failed endpoint=${String(status.error.endpoint || "")} status=${String(status.error.status || "")} reason=${String(
        status.error.reason || ""
      )} msg=${String(status.error.message || "")}`
    );

    if (opts.outRoot) await writeDebugFile(opts.outRoot, q, status);
    return { items: [], status };
  }
}
