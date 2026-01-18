import { sha1 } from "../../utils/sha1";

export type NormalizedItem = {
  uid: string;
  source: string;
  title: string;
  summary?: string;
  url?: string;
  query?: string;
  publishedAt?: Date | null;
  collectedAt?: Date | null;
  raw: any;
};

function safeDate(value: any): Date | null {
  const s = (value === null || value === undefined) ? "" : String(value).trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function parseNaverNewsRows(rows: any[]): NormalizedItem[] {
  return rows.map((r) => {
    const url = String(r.originallink || r.link || "").trim();
    const uid = String(r.uid || "").trim() || sha1(`naver_news|${url || JSON.stringify(r)}`);
    return {
      uid,
      source: "NAVER_NEWS",
      title: String(r.title_clean || r.title_raw || r.title || "").trim(),
      summary: String(r.description_clean || r.description_raw || r.description || "").trim() || undefined,
      url: url || undefined,
      query: String(r.query || "").trim() || undefined,
      publishedAt: safeDate(r.published_at_utc || r.published_at || r.pubDate_raw),
      collectedAt: safeDate(r.collected_at_utc),
      raw: r,
    };
  }).filter((x) => x.title);
}

export function parseNaverBlogRows(rows: any[]): NormalizedItem[] {
  return rows.map((r) => {
    const url = String(r.link || "").trim();
    const uid = String(r.uid || "").trim() || sha1(`naver_blog|${url || JSON.stringify(r)}`);
    return {
      uid,
      source: "NAVER_BLOG",
      title: String(r.title_clean || r.title_raw || r.title || "").trim(),
      summary: String(r.description_clean || r.description_raw || r.description || "").trim() || undefined,
      url: url || undefined,
      query: String(r.query || "").trim() || undefined,
      publishedAt: safeDate(r.postdate || r.postdate_raw),
      collectedAt: safeDate(r.collected_at_utc),
      raw: r,
    };
  }).filter((x) => x.title);
}

export function parseNaverShopRows(rows: any[]): NormalizedItem[] {
  return rows.map((r) => {
    const url = String(r.link || "").trim();
    const productId = String(r.productId || "").trim();
    const uid = sha1(`naver_shop|${productId || url || JSON.stringify(r)}`);
    return {
      uid,
      source: "NAVER_SHOP",
      title: String(r.title || "").trim(),
      summary: [r.brand, r.mallName, r.lprice ? `최저가 ${r.lprice}` : null].filter(Boolean).join(" · ") || undefined,
      url: url || undefined,
      query: String(r.query || "").trim() || undefined,
      publishedAt: safeDate(r.collected_at),
      collectedAt: safeDate(r.collected_at),
      raw: r,
    };
  }).filter((x) => x.title);
}




function inferGoogleCseSource(url: string): string {
  const s = String(url || "").trim();
  if (!s) return "GOOGLE_CSE";
  try {
    const host = new URL(s).hostname.toLowerCase();
    const h = host.startsWith("www.") ? host.slice(4) : host;
    const ends = (d: string) => h === d || h.endsWith(`.${d}`);

    if (ends("reddit.com")) return "REDDIT";
    if (ends("x.com") || ends("twitter.com")) return "X";
    if (ends("instagram.com")) return "INSTAGRAM";
    if (ends("threads.net")) return "THREADS";
    if (ends("tiktok.com")) return "TIKTOK";

    if (ends("dcinside.com")) return "DCINSIDE";
    if (ends("theqoo.net")) return "THEQOO";
    if (ends("ppomppu.co.kr")) return "PPOMPPU";

    return "GOOGLE_CSE";
  } catch {
    return "GOOGLE_CSE";
  }
}

export function parseGoogleCseRows(rows: any[]): NormalizedItem[] {
  return rows
    .map((r) => {
      const url = String(r.canonical_link || r.link || "").trim();
      const q = String(r.q || r.query || "").trim();
      const title = String(r.title || "").trim();
      const uid = sha1(`google_cse|${url || JSON.stringify(r)}`);
      return {
        uid,
        source: inferGoogleCseSource(url),
        title,
        summary: String(r.snippet || "").trim() || undefined,
        url: url || undefined,
        query: q || undefined,
        publishedAt: null,
        collectedAt: safeDate(r.ts_utc),
        raw: r,
      };
    })
    .filter((x) => x.title);
}

export function parseGoogleKgRows(rows: any[]): NormalizedItem[] {
  return rows
    .map((r) => {
      const url = String(r.url || "").trim();
      const name = String(r.name || r.surface_form || "").trim();
      const desc = String(r.description || "").trim();
      const uid = sha1(`google_kg|${String(r.id || "")}|${name || url || JSON.stringify(r)}`);
      return {
        uid,
        source: "GOOGLE_KG",
        title: name,
        summary: desc || undefined,
        url: url || undefined,
        query: String(r.surface_form || "").trim() || undefined,
        publishedAt: null,
        collectedAt: safeDate(r.ts_utc),
        raw: r,
      };
    })
    .filter((x) => x.title);
}

export function parseYoutubeCommentRows(rows: any[], query?: string): NormalizedItem[] {
  return rows
    .map((r) => {
      const videoId = String(r.videoId || "").trim();
      const threadId = String(r.commentThreadId || "").trim();
      const url = videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : "";
      const title = String(r.videoTitle || "").trim() || (videoId ? `YouTube 댓글 (${videoId})` : "YouTube 댓글");
      const text = String(r.text || r.reason_clause || "").trim();
      const uid = sha1(`youtube_comment|${videoId}|${threadId}|${text.slice(0, 80)}`);
      return {
        uid,
        source: "YOUTUBE",
        title,
        summary: text || undefined,
        url: url || undefined,
        query: query || String(r.searchTerms_used || "").trim() || undefined,
        publishedAt: safeDate(r.publishedAt),
        collectedAt: safeDate(r.collected_at_utc),
        raw: r,
      };
    })
    .filter((x) => x.title);
}



function safeInt(v: any): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(String(v));
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

// STEP10 (YouTube): MostPopular video row parser
// Required fields:
// - videoId/title/tags/channelId/publishedAt/viewCount/likeCount/commentCount
export function parseYoutubeVideoRows(
  rows: any[],
  args?: {
    query?: string;
    collectedAt?: Date;
    channelById?: Record<string, any>;
    categoryTitleById?: Record<string, string>;
  }
): NormalizedItem[] {
  const query = String(args?.query || "").trim() || undefined;
  const collectedAt = args?.collectedAt ?? new Date();
  const channelById = args?.channelById || {};
  const categoryTitleById = args?.categoryTitleById || {};

  return (rows || [])
    .map((r) => {
      const videoId = String(r?.id || "").trim();
      const sn = r?.snippet || {};
      const st = r?.statistics || {};

      const title = String(sn?.title || "").trim();
      const description = String(sn?.description || "").trim();
      const shortDesc = description ? description.slice(0, 280) : "";
      const channelId = String(sn?.channelId || "").trim();
      const channelTitle = String(sn?.channelTitle || "").trim();
      const tagsRaw = Array.isArray(sn?.tags) ? sn.tags : [];
      const tags = tagsRaw.map((t: any) => String(t || "").trim()).filter(Boolean);

      const categoryId = String(sn?.categoryId || "").trim();
      const categoryTitle = categoryTitleById[categoryId] ? String(categoryTitleById[categoryId]) : "";

      const viewCount = safeInt(st?.viewCount);
      const likeCount = safeInt(st?.likeCount);
      const commentCount = safeInt(st?.commentCount);

      const url = videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : "";
      const uid = sha1(`youtube_video|${videoId || url || JSON.stringify(r)}`);

      const channel = channelId && channelById[channelId] ? channelById[channelId] : undefined;

      return {
        uid,
        source: "YOUTUBE",
        title: title || (videoId ? `YouTube 영상 (${videoId})` : "YouTube 영상"),
        summary: shortDesc || undefined,
        url: url || undefined,
        query,
        publishedAt: safeDate(sn?.publishedAt),
        collectedAt,
        raw: {
          kind: "youtube_most_popular",
          videoId,
          channelId,
          channelTitle,
          tags,
          publishedAt: sn?.publishedAt,
          viewCount,
          likeCount,
          commentCount,
          categoryId,
          categoryTitle,
          video: {
            id: videoId,
            snippet: sn,
            statistics: st,
          },
          channel,
        },
      };
    })
    .filter((x) => x.title);
}
export function dedupeByUid(items: NormalizedItem[]): NormalizedItem[] {
  const seen = new Set<string>();
  const out: NormalizedItem[] = [];
  for (const it of items) {
    if (!it.uid) continue;
    if (seen.has(it.uid)) continue;
    seen.add(it.uid);
    out.push(it);
  }
  return out;
}
