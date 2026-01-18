import { prisma } from "../prisma";
import { canonicalizeUrl } from "../utils/url";
import { sha1 } from "../utils/sha1";
import type { NormalizedItem } from "./collectors/parsers";
import { extractKeywordsForContent } from "./keywords";

type OccurredAtNormalization = {
  occurredAt: Date;
  fetchedAt: Date;
  usedFallback: boolean;
  original?: string;
  parseNotes?: string;
};

function isValidDate(d: any): d is Date {
  return d instanceof Date && Number.isFinite(d.getTime());
}

function safeString(v: any): string {
  return v === null || v === undefined ? "" : String(v);
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function normalizeTitleForHash(title: string): string {
  const s = safeString(title).trim().toLowerCase();
  if (!s) return "";
  // Titles/snippets from some search APIs contain simple HTML tags.
  const noTags = s.replace(/<[^>]*>/g, " ");
  return normalizeWhitespace(noTags)
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

function isShallowOrGateUrl(url: string): boolean {
  const s = safeString(url).trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const p = (u.pathname || "/").toLowerCase();

    // login / redirect / auth
    if (/(^|\/)(login|signin|sign-in|signup|sign-up|register|join|auth|oauth)(\/|$)/.test(p)) return true;

    const hasRedirectParam = [
      "redirect",
      "redirect_uri",
      "next",
      "return_url",
      "returnto",
      "continue",
    ].some((k) => u.searchParams.has(k));

    if (
      hasRedirectParam &&
      (p.includes("login") || p.includes("auth") || p.includes("oauth") || p.includes("redirect"))
    ) {
      return true;
    }

    if (/(^|\/)(redirect|out|link)(\/|$)/.test(p) && (u.searchParams.has("url") || u.searchParams.has("u") || u.searchParams.has("to"))) {
      return true;
    }

    // tag/search/index pages
    if (/(^|\/)(search)(\/|$)/.test(p)) return true;
    if (/(^|\/)(tag|tags|hashtag)(\/|$)/.test(p)) return true;

    // platform-specific shallow patterns
    if (host.endsWith("instagram.com") && (p.startsWith("/explore") || p.startsWith("/accounts"))) return true;
    if (host.endsWith("tiktok.com") && p.startsWith("/tag")) return true;
    if (host.endsWith("reddit.com") && p.startsWith("/search")) return true;

    return false;
  } catch {
    // If not parseable, don't drop here.
    return false;
  }
}

function isTooShallowTitleSnippet(title: string, snippet: string): boolean {
  const t = normalizeWhitespace(safeString(title)).replace(/\s+/g, "");
  const s = normalizeWhitespace(safeString(snippet)).replace(/\s+/g, "");
  if (t.length < 4) return true;
  if (s && s.length < 6) return true;
  if (!s && t.length < 8) return true;
  return false;
}


function safeInt(v: any): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  const s = safeString(v).trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function extractHostname(url: string): string {
  const s = safeString(url).trim();
  if (!s) return "";
  try {
    return new URL(s).hostname || "";
  } catch {
    return "";
  }
}

function extractNaverBlogId(bloggerLink: string): string {
  const s = safeString(bloggerLink).trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    const q = u.searchParams.get("blogId") || u.searchParams.get("blogid") || "";
    if (q) return q;

    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split("/").map((p) => p.trim()).filter(Boolean);
    if (host.includes("blog.naver.com")) {
      // Common cases:
      // - https://blog.naver.com/{blogId}
      // - https://blog.naver.com/PostView.nhn?blogId={blogId}&logNo=...
      if (parts.length >= 1 && parts[0].toLowerCase() !== "postview.nhn") return parts[0];
    }
  } catch {
    // ignore
  }
  return "";
}

type InfluencerCandidate = {
  platform: string;
  handle: string;
  displayName?: string | null;
  url?: string | null;
  followerCount?: number | null;
  avatarUrl?: string | null;
  // Optional enrichment fields (primarily used for YouTube)
  customUrl?: string | null;
  viewCount?: number | null;
  videoCount?: number | null;
  lastSeenAt?: Date | null;
  role?: string | null;
};

function extractInfluencerCandidate(it: NormalizedItem): InfluencerCandidate | null {
  const source = String(it.source || "").toUpperCase();
  const raw: any = it.raw || {};

  // YouTube: channelId-based influencer identity (channelId is the primary key)
  if (source === "YOUTUBE") {
    const ch: any = raw.channel || {};
    const channelId = safeString(ch.channelId || raw.channelId || raw?.video?.snippet?.channelId).trim();
    if (!channelId) return null;

    const title = safeString(ch.title || ch?.snippet?.title || raw?.video?.snippet?.channelTitle).trim();
    const customUrl = safeString(ch.customUrl || ch?.snippet?.customUrl).trim();

    const subCount = safeInt(ch.subscriberCount || ch?.statistics?.subscriberCount);
    const viewCount = safeInt(ch.viewCount || ch?.statistics?.viewCount);
    const videoCount = safeInt(ch.videoCount || ch?.statistics?.videoCount);

    const thumb = safeString(
      ch.thumbnailUrl ||
        ch?.snippet?.thumbnails?.high?.url ||
        ch?.snippet?.thumbnails?.default?.url ||
        raw?.video?.snippet?.thumbnails?.high?.url ||
        raw?.video?.snippet?.thumbnails?.default?.url
    ).trim();

    const url = `https://www.youtube.com/channel/${channelId}`;

    const lastSeenAt = it.collectedAt instanceof Date ? it.collectedAt : new Date();

    return {
      platform: "YOUTUBE",
      handle: channelId,
      displayName: title || null,
      url,
      followerCount: subCount,
      avatarUrl: thumb || null,
      customUrl: customUrl || null,
      viewCount,
      videoCount,
      lastSeenAt,
      role: "CHANNEL",
    };
  }


  // Naver Blog: blogger link/id as influencer candidate
  if (source === "NAVER_BLOG") {
    const bloggerName = safeString(raw.bloggername || raw.bloggerName).trim();
    const bloggerLink = safeString(raw.bloggerlink || raw.bloggerLink).trim();
    const url = safeString(it.url || raw.link || raw.url).trim();
    const blogId = extractNaverBlogId(bloggerLink) || extractNaverBlogId(url);

    const handle = blogId || bloggerName || bloggerLink;
    if (!handle) return null;

    return {
      platform: "NAVER_BLOG",
      handle,
      displayName: bloggerName || blogId || null,
      url: bloggerLink || url || null,
      followerCount: null,
      avatarUrl: null,
      role: "AUTHOR",
    };
  }

  // Instagram (best-effort): only map profile URLs (/@handle/) to avoid mistakenly mapping post URLs (/p/...)
  if (source === "INSTAGRAM") {
    const url = safeString(it.url || raw.link || raw.url).trim();
    if (!url) return null;
    try {
      const u = new URL(url);
      const seg = u.pathname.split("/").filter(Boolean);
      if (!seg.length) return null;
      const h = seg[0].trim();
      const reserved = new Set([
        "p",
        "reel",
        "tv",
        "stories",
        "explore",
        "accounts",
        "about",
        "developer",
        "direct",
      ]);
      if (!h || reserved.has(h.toLowerCase())) return null;
      // Only accept when URL looks like a profile (single segment)
      if (seg.length !== 1) return null;

      return {
        platform: "INSTAGRAM",
        handle: h,
        displayName: h,
        url: `https://www.instagram.com/${h}/`,
        followerCount: null,
        avatarUrl: null,
        role: "ACCOUNT",
      };
    } catch {
      return null;
    }
  }

  // X (Twitter): parse handle from URL path (no external calls)
  if (source === "X" || source === "TWITTER") {
    const url = safeString(it.url || raw.link || raw.url).trim();
    if (!url) return null;
    try {
      const u = new URL(url);
      const seg = u.pathname.split("/").filter(Boolean);
      if (!seg.length) return null;

      const h = seg[0].trim().replace(/^@/, "");
      const reserved = new Set([
        "i",
        "home",
        "explore",
        "search",
        "notifications",
        "messages",
        "settings",
        "intent",
        "share",
        "compose",
        "login",
        "logout",
        "signup",
        "tos",
        "privacy",
        "account",
      ]);
      if (!h || reserved.has(h.toLowerCase())) return null;

      return {
        platform: "X",
        handle: h,
        displayName: h,
        url: `https://x.com/${h}`,
        followerCount: null,
        avatarUrl: null,
        role: "ACCOUNT",
      };
    } catch {
      return null;
    }
  }

  // Naver News: no author in search API; fall back to publisher domain (best-effort)
  if (source === "NAVER_NEWS") {
    const origin = safeString(raw.originallink || raw.originalLink || raw.link || it.url).trim();
    const host = extractHostname(origin);
    if (!host) return null;
    return {
      platform: "NAVER_NEWS",
      handle: host,
      displayName: host,
      url: host ? `https://${host}` : null,
      followerCount: null,
      avatarUrl: null,
      role: "PUBLISHER",
    };
  }

  return null;
}

async function upsertInfluencerAndMap(contentId: string, it: NormalizedItem): Promise<void> {
  const candidate = extractInfluencerCandidate(it);
  if (!candidate) return;

  const platform = candidate.platform;
  const handle = safeString(candidate.handle).trim();
  if (!platform || !handle) return;

  const update: any = {};
  if (candidate.displayName) update.displayName = candidate.displayName;
  if (candidate.url) update.url = candidate.url;
  if (typeof candidate.followerCount === "number") update.followerCount = candidate.followerCount;
  if (candidate.avatarUrl) update.avatarUrl = candidate.avatarUrl;

  if (candidate.customUrl) update.customUrl = candidate.customUrl;
  // Prisma BigInt fields require bigint input (not number). We only store non-negative counts.
  if (typeof candidate.viewCount === "number") update.viewCount = BigInt(Math.max(0, candidate.viewCount));
  if (typeof candidate.videoCount === "number") update.videoCount = candidate.videoCount;
  if (platform === "YOUTUBE") update.lastSeenAt = candidate.lastSeenAt ?? new Date();

  const influencer = await prisma.influencer.upsert({
    where: { platform_handle: { platform, handle } } as any,
    create: {
      platform,
      handle,
      displayName: candidate.displayName ?? null,
      url: candidate.url ?? null,
      followerCount: candidate.followerCount ?? null,
      avatarUrl: candidate.avatarUrl ?? null,
      customUrl: candidate.customUrl ?? null,
      viewCount: typeof candidate.viewCount === "number" ? BigInt(Math.max(0, candidate.viewCount)) : null,
      videoCount: candidate.videoCount ?? null,
      lastSeenAt: platform === "YOUTUBE" ? (candidate.lastSeenAt ?? new Date()) : null,

    },
    update,
    select: { id: true },
  });

  await prisma.influencerContentMap.upsert({
    where: { influencerId_contentId: { influencerId: influencer.id, contentId } } as any,
    create: {
      influencerId: influencer.id,
      contentId,
      role: candidate.role ?? null,
    },
    update: {
      role: candidate.role ?? undefined,
    },
  });
}

function parseYyyymmdd(s: string): Date | null {
  const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
  const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00+09:00`;
  const dt = new Date(iso);
  return isValidDate(dt) ? dt : null;
}

function parseYyyymmddHhmmss(s: string): Date | null {
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [_, y, mo, d, hh, mm, ss] = m;
  const iso = `${y}-${mo}-${d}T${hh}:${mm}:${ss}+09:00`;
  const dt = new Date(iso);
  return isValidDate(dt) ? dt : null;
}

function parseAnyDate(value: any): { date: Date | null; original?: string; note?: string } {
  if (isValidDate(value)) return { date: value, original: value.toISOString() };
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value);
    return isValidDate(d) ? { date: d, original: String(value) } : { date: null, original: String(value) };
  }

  const s = safeString(value).trim();
  if (!s) return { date: null };

  if (/^\d{8}$/.test(s)) {
    return { date: parseYyyymmdd(s), original: s, note: "yyyymmdd(+09:00)" };
  }
  if (/^\d{14}$/.test(s)) {
    return { date: parseYyyymmddHhmmss(s), original: s, note: "yyyymmddhhmmss(+09:00)" };
  }

  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return { date: d, original: s };
  return { date: null, original: s };
}

function normalizeOccurredAt(it: NormalizedItem, fetchedAt: Date): OccurredAtNormalization {
  if (isValidDate(it.publishedAt)) {
    return { occurredAt: it.publishedAt, fetchedAt, usedFallback: false, original: it.publishedAt.toISOString() };
  }

  const raw = it.raw || {};
  const candidates = [
    raw.published_at_utc,
    raw.published_at,
    raw.pubDate_raw,
    raw.postdate,
    raw.postdate_raw,
    raw.publishedAt,
    raw.ts_utc,
    raw.collected_at_utc,
    raw.collected_at,
  ];

  for (const c of candidates) {
    const r = parseAnyDate(c);
    if (r.date) {
      return { occurredAt: r.date, fetchedAt, usedFallback: false, original: r.original, parseNotes: r.note };
    }
  }

  return {
    occurredAt: fetchedAt,
    fetchedAt,
    usedFallback: true,
    original: undefined,
    parseNotes: "fallback_to_fetchedAt",
  };
}

function compactText(parts: Array<string | null | undefined>, maxChars: number): string {
  const joined = normalizeWhitespace(parts.filter(Boolean).join("\n"));
  if (!joined) return "";
  return joined.length > maxChars ? joined.slice(0, maxChars) : joined;
}

function extractContentText(it: NormalizedItem): string {
  const raw = it.raw || {};
  const ytDesc = safeString(
    raw.description ||
      raw.videoDescription ||
      raw.snippet?.description ||
      raw.video?.snippet?.description
  );

  const commentTexts: string[] = Array.isArray(raw.commentTexts)
    ? raw.commentTexts.map((x: any) => String(x ?? "").trim()).filter(Boolean)
    : [];
  const commentsJoined = commentTexts.length ? `댓글: ${commentTexts.slice(0, 30).join(" ")}` : "";

  return compactText([it.summary, ytDesc, commentsJoined], 8000);
}

// --------------------------------------------------------------------------------------
// Beauty Gate (0-cost): determine whether a content item is likely about cosmetics/beauty.
//
// Goal (V1): prevent non-beauty content from being mapped to influencers
// (e.g., coffee cream / printer toner content).
// - No external API
// - Uses already-extracted keywords + simple negative-term heuristics
// --------------------------------------------------------------------------------------

function containsAny(haystack: string, needles: string[]): boolean {
  if (!haystack) return false;
  for (const n of needles) {
    if (!n) continue;
    if (haystack.includes(n)) return true;
  }
  return false;
}

function computeBeautyScoreFromExtracted(extracted: Array<{ category: string; weight: number }>): number {
  // Mirror scoreBeautyRelevanceLexicon() normalization so thresholds are stable.
  const allowed = new Set(["INGREDIENT", "PRODUCT_TYPE", "ISSUE", "EFFICACY", "BRAND"]);
  const mult: Record<string, number> = {
    INGREDIENT: 1.25,
    PRODUCT_TYPE: 1.15,
    ISSUE: 1.0,
    EFFICACY: 0.9,
    BRAND: 0.8,
  };

  let score = 0;
  for (const k of extracted || []) {
    const cat = String((k as any).category || "").trim().toUpperCase();
    if (!allowed.has(cat)) continue;
    const w = typeof (k as any).weight === "number" && Number.isFinite((k as any).weight) ? (k as any).weight : 0;
    const base = Math.min(2.0, Math.max(0.1, w / 10));
    score += base * (mult[cat] || 1.0);
  }

  // 2 decimals for stability
  return Math.round(score * 100) / 100;
}

function passesBeautyGate(input: {
  title: string;
  summary?: string | null | undefined;
  contentText?: string | null | undefined;
  query?: string | null | undefined;
  extracted: Array<{ keyword: string; category: string; weight: number }>;
}): boolean {
  const title = String(input.title || "");
  const summary = String(input.summary || "");
  const contentText = String(input.contentText || "");
  const query = String(input.query || "");

  const gateText = `${title}
${summary}
${query}
${contentText}`.toLowerCase();

  // If the query/text contains ambiguous terms, apply stronger negative filters.
  const ambiguousTriggers = ["크림", "cream", "토너", "toner"];
  const triggered = containsAny(gateText, ambiguousTriggers);

  // Fast negative terms to kill common non-beauty noise.
  // Apply only when triggered to avoid over-blocking valid beauty posts.
  if (triggered) {
    const negativeTerms = [
      // coffee / food
      "커피",
      "라떼",
      "크리머",
      "프림",
      "디저트",
      "레시피",
      "베이킹",
      // printer
      "프린터",
      "카트리지",
      "복합기",
    ];
    if (containsAny(gateText, negativeTerms)) return false;
  }

  const extracted = Array.isArray(input.extracted) ? input.extracted : [];
  const hasBrand = extracted.some((k) => String(k.category || "").toUpperCase() === "BRAND");
  const productTypes = extracted
    .filter((k) => String(k.category || "").toUpperCase() === "PRODUCT_TYPE")
    .map((k) => String(k.keyword || "").trim())
    .filter(Boolean);
  const hasProductType = productTypes.length > 0;
  const hasIngredient = extracted.some((k) => String(k.category || "").toUpperCase() === "INGREDIENT");
  const hasIssueOrEfficacy = extracted.some((k) => {
    const c = String(k.category || "").toUpperCase();
    return c === "ISSUE" || c === "EFFICACY";
  });

  const coreHit = hasBrand || hasProductType || hasIngredient;
  if (!coreHit) return false;

  // Product types that are known to be ambiguous outside cosmetics.
  const ambiguousProductTypes = new Set(["크림", "오일", "에센스", "cream", "oil", "essence"]);
  const hasNonAmbiguousProductType = productTypes.some((t) => !ambiguousProductTypes.has(t.toLowerCase()));

  const beautyScore = computeBeautyScoreFromExtracted(extracted);

  // Decision rules (tuned for precision-first V1):
  // - Brand mention is a strong beauty signal.
  // - Otherwise, require either a non-ambiguous product type or additional beauty context.
  if (hasBrand) return true;
  if (hasNonAmbiguousProductType) return beautyScore >= 0.6;
  if (hasProductType && hasIssueOrEfficacy) return beautyScore >= 1.0;

  // Fallback: require a higher score.
  return beautyScore >= 1.2;
}

// STEP03: keyword extraction moved to services/keywords.ts (dictionary + optional stat fallback)

export async function ingestItems(opts: {
  items: NormalizedItem[];
  userId: string | null;
  collectionId?: string | null;
  searchRunId?: string | null;
}): Promise<{ total: number; inserted: number; updated: number; keywordsInserted: number }> {
  const inputItems = opts.items || [];
  const seenUrlHash = new Set<string>();
  const seenTitleHash = new Set<string>();

  // Content gate (0-cost): URL canonicalize + shallow page cut + in-run de-dupe.
  // - canonical_url_hash: sha1(canonical_url)
  // - normalized_title_hash: sha1(normalized_title)
  const items: NormalizedItem[] = [];
  for (const it of inputItems) {
    const normUrl = it.url ? canonicalizeUrl(it.url) : "";
    if (normUrl) (it as any).url = normUrl;

    if (isTooShallowTitleSnippet(it.title, it.summary || "")) continue;
    if (normUrl && isShallowOrGateUrl(normUrl)) continue;

    const urlKey = normUrl || `uid:${it.uid}`;
    const urlHash = sha1(urlKey);
    if (seenUrlHash.has(urlHash)) continue;
    seenUrlHash.add(urlHash);

    const titleKey = normalizeTitleForHash(it.title);
    if (titleKey) {
      const titleHash = sha1(titleKey);
      if (seenTitleHash.has(titleHash)) continue;
      seenTitleHash.add(titleHash);
    }

    items.push(it);
  }
  const userId = opts.userId ?? null;
  const collectionId = opts.collectionId ?? null;
  const searchRunId = opts.searchRunId ?? null;

  let inserted = 0;
  let updated = 0;
  let keywordsInserted = 0;

  for (const it of items) {
    const fetchedAt = it.collectedAt ?? new Date();
    const normUrl = it.url ? canonicalizeUrl(it.url) : "";

    // RawItem identity: URL when possible, else a stable pseudo-URL.
    const rawUrlKey = normUrl || `uid:${it.uid}`;
    const occ = normalizeOccurredAt(it, fetchedAt);
    const contentText = extractContentText(it);

    const existingRaw = await prisma.rawItem.findUnique({ where: { url: rawUrlKey }, select: { id: true, sources: true } });
    const prevSources = Array.isArray(existingRaw?.sources) ? existingRaw!.sources.map((x: any) => String(x)) : [];
    const nextSources = Array.from(new Set([...prevSources, it.source])).slice(-20);

    const rawItem = await prisma.rawItem.upsert({
      where: { url: rawUrlKey },
      create: {
        url: rawUrlKey,
        primarySource: it.source,
        sources: nextSources,
        title: it.title || null,
        snippet: it.summary || null,
        contentText: contentText || null,
        occurredAt: occ.occurredAt,
        fetchedAt: occ.fetchedAt,
        meta: {
          occurredAtOriginal: occ.original,
          occurredAtParseNotes: occ.parseNotes,
          occurredAtFallbackUsed: occ.usedFallback,
        },
        raw: it.raw,
      },
      update: {
        primarySource: it.source,
        sources: nextSources,
        title: it.title || null,
        snippet: it.summary || null,
        contentText: contentText || null,
        occurredAt: occ.occurredAt,
        fetchedAt: occ.fetchedAt,
        meta: {
          occurredAtOriginal: occ.original,
          occurredAtParseNotes: occ.parseNotes,
          occurredAtFallbackUsed: occ.usedFallback,
        },
        raw: it.raw,
      },
      select: { id: true },
    });

    // ContentItem identity: prefer URL when present (unique), else fallback to uid.
    const contentWhere = normUrl ? ({ url: normUrl } as const) : ({ uid: it.uid } as const);
    const existingContent = await prisma.contentItem.findUnique({ where: contentWhere as any, select: { id: true } });

    const content = await prisma.contentItem.upsert({
      where: contentWhere as any,
      create: {
        uid: it.uid,
        userId,
        collectionId,
        searchRunId,
        source: it.source,
        title: it.title,
        summary: it.summary ?? null,
        url: normUrl || null,
        query: it.query ?? null,
        publishedAt: occ.occurredAt,
        collectedAt: fetchedAt,
        contentText: contentText || null,
        raw: it.raw,
        rawItemId: rawItem.id,
      },
      update: {
        // Do not mutate ownership fields (userId/collectionId/searchRunId) to avoid changing feed semantics.
        source: it.source,
        title: it.title,
        summary: it.summary ?? null,
        query: it.query ?? undefined,
        publishedAt: occ.occurredAt,
        collectedAt: fetchedAt,
        contentText: contentText || null,
        raw: it.raw,
        rawItemId: rawItem.id,
      },
      select: { id: true },
    });

    if (existingContent) updated += 1;
    else inserted += 1;

    const extracted = extractKeywordsForContent({
      title: it.title,
      summary: it.summary,
      contentText,
      maxKeywords: 30,
    });

    if (extracted.length) {
      await prisma.$transaction([
        prisma.contentKeyword.deleteMany({ where: { contentId: content.id } }),
        prisma.contentKeyword.createMany({
          data: extracted.map((k) => ({
            contentId: content.id,
            keyword: k.keyword,
            type: k.type,
            category: k.category,
            weight: k.weight,
          })),
        }),
      ]);
      keywordsInserted += extracted.length;
    } else {
      // Keep re-run idempotency: remove stale rows for this content.
      await prisma.contentKeyword.deleteMany({ where: { contentId: content.id } });
    }

    // STEP05: Influencer upsert + content mapping (best-effort per source)
    // V1 policy: map influencers ONLY when the content passes the Beauty Gate.
    // This prevents mismatched influencer recommendations (e.g., coffee-cream content).
    const beautyOk = passesBeautyGate({
      title: it.title,
      summary: it.summary,
      contentText,
      query: it.query,
      extracted,
    });

    if (beautyOk) {
      // IMPORTANT: Never fail the entire ingest just because influencer enrichment failed.
      try {
        await upsertInfluencerAndMap(content.id, it);
      } catch (e: any) {
        // Keep logs short but actionable.
        const src = String(it.source || "");
        const u = String(it.url || "");
        console.warn(`[ingest] influencer upsert skipped (source=${src})`, u ? `url=${u}` : "", e?.message || e);
      }
    } else {
      // Ensure non-beauty content does not appear in influencer pages (InfluencerContentMap-based).
      await prisma.influencerContentMap.deleteMany({ where: { contentId: content.id } });
    }
  }

  return { total: items.length, inserted, updated, keywordsInserted };
}
