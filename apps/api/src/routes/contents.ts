import { Router } from "express";
import ExcelJS from "exceljs";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";

const router = Router();

function clampInt(value: any, def: number, min: number, max: number): number {
  const n = parseInt(String(value ?? def), 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function parseKeywordCategoryParam(
  value: any
):
  | "INGREDIENT"
  | "EFFICACY"
  | "ISSUE"
  | "PRODUCT_TYPE"
  | "AUDIENCE"
  | "BRAND"
  | "OTHER"
  | null {
  const v = String(value ?? "")
    .trim()
    .toUpperCase();
  if (!v) return null;
  const allowed = new Set([
    "INGREDIENT",
    "EFFICACY",
    "ISSUE",
    "PRODUCT_TYPE",
    "AUDIENCE",
    "BRAND",
    "OTHER",
  ]);
  return allowed.has(v) ? (v as any) : null;
}

type ExportScope = "global" | "personal" | "all";

function parseScope(value: any): ExportScope {
  const v = String(value ?? "")
    .trim()
    .toLowerCase();
  if (v === "global" || v === "personal" || v === "all") return v;
  return "all";
}

function isValidDate(d: any): d is Date {
  return d instanceof Date && Number.isFinite(d.getTime());
}

function safeString(v: any): string {
  return v === null || v === undefined ? "" : String(v);
}

function safeInt(v: any): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  const s = safeString(v).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function parseTerms(q: string, maxTerms = 20): string[] {
  const raw = safeString(q).trim();
  if (!raw) return [];
  const parts = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    if (p.length < 2) continue;
    const k = p.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
    if (out.length >= maxTerms) break;
  }
  return out;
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

function extractImageUrl(source: string, raw: any): string {
  const s = String(source || "").toUpperCase();
  if (!raw) return "";

  if (s === "YOUTUBE") {
    const thumbs = raw?.video?.snippet?.thumbnails;
    return (
      safeString(thumbs?.high?.url) ||
      safeString(thumbs?.medium?.url) ||
      safeString(thumbs?.default?.url) ||
      safeString(raw?.channel?.thumbnailUrl) ||
      safeString(raw?.channel?.snippet?.thumbnails?.high?.url) ||
      safeString(raw?.channel?.snippet?.thumbnails?.default?.url) ||
      ""
    ).trim();
  }

  // best-effort for other sources
  return (
    safeString(raw?.imageUrl) ||
    safeString(raw?.image_url) ||
    safeString(raw?.thumbnailUrl) ||
    safeString(raw?.thumbnail_url) ||
    safeString(raw?.thumbnail) ||
    safeString(raw?.image) ||
    ""
  ).trim();
}

function extractMetrics(raw: any): { views: number | null; likes: number | null; comments: number | null } {
  if (!raw) return { views: null, likes: null, comments: null };
  const views =
    safeInt(raw?.video?.statistics?.viewCount) ??
    safeInt(raw?.statistics?.viewCount) ??
    safeInt(raw?.viewCount) ??
    safeInt(raw?.view_count) ??
    null;
  const likes =
    safeInt(raw?.video?.statistics?.likeCount) ??
    safeInt(raw?.statistics?.likeCount) ??
    safeInt(raw?.likeCount) ??
    safeInt(raw?.like_count) ??
    null;
  const comments =
    safeInt(raw?.video?.statistics?.commentCount) ??
    safeInt(raw?.statistics?.commentCount) ??
    safeInt(raw?.commentCount) ??
    safeInt(raw?.comment_count) ??
    null;
  return { views, likes, comments };
}

function metricsToString(m: { views: number | null; likes: number | null; comments: number | null }): string {
  const any = m.views !== null || m.likes !== null || m.comments !== null;
  if (!any) return "";
  const v = m.views !== null ? String(m.views) : "";
  const l = m.likes !== null ? String(m.likes) : "";
  const c = m.comments !== null ? String(m.comments) : "";
  return `views=${v} likes=${l} comments=${c}`.trim();
}

function extractAuthorOrInfluencer(source: string, raw: any, influencerMaps: any[] | undefined): string {
  const map0 = influencerMaps && influencerMaps.length ? influencerMaps[0] : null;
  const inf = map0?.influencer;
  if (inf) {
    const label = safeString(inf.displayName || inf.handle).trim();
    if (label) return label;
  }

  const s = String(source || "").toUpperCase();
  if (s === "YOUTUBE") {
    return (
      safeString(raw?.channel?.title) ||
      safeString(raw?.video?.snippet?.channelTitle) ||
      safeString(raw?.channel?.snippet?.title) ||
      ""
    ).trim();
  }
  if (s === "NAVER_BLOG") {
    return (safeString(raw?.bloggername) || safeString(raw?.bloggerName) || "").trim();
  }
  if (s === "NAVER_NEWS") {
    const host = extractHostname(safeString(raw?.originallink || raw?.originalLink || raw?.link || ""));
    return host.trim();
  }
  return "";
}

function formatOccurredAt(publishedAt: Date | null, collectedAt: Date): string {
  const d = isValidDate(publishedAt) ? publishedAt! : collectedAt;
  return d.toISOString();
}

function makeFilename(): string {
  const d = new Date();
  // yyyymmdd_hhmmss (UTC)
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = d.getUTCFullYear();
  const mo = pad(d.getUTCMonth() + 1);
  const da = pad(d.getUTCDate());
  const hh = pad(d.getUTCHours());
  const mm = pad(d.getUTCMinutes());
  const ss = pad(d.getUTCSeconds());
  return `contents_${y}${mo}${da}_${hh}${mm}${ss}.xlsx`;
}

router.get("/export.xlsx", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;

  const scope = parseScope(req.query.scope);
  const limit = clampInt((req.query.limit as any) ?? 5000, 5000, 1, 50000);
  const chunkSize = clampInt((req.query.chunk as any) ?? 500, 500, 50, 2000);

  const keywordCategory = parseKeywordCategoryParam(req.query.keywordCategory);
  const collectionId = req.query.collectionId ? String(req.query.collectionId) : "";

  const q = String(req.query.q ?? "").trim();
  const terms = parseTerms(q, 20);

  const sources = String(req.query.sources ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const scopeWhere: any =
    scope === "global"
      ? { userId: null }
      : scope === "personal"
        ? { userId: user.id, ...(collectionId ? { collectionId } : {}) }
        : {
            OR: [
              { userId: null },
              { userId: user.id, ...(collectionId ? { collectionId } : {}) },
            ],
          };

  const and: any[] = [scopeWhere];
  if (keywordCategory) {
    and.push({ keywords: { some: { category: keywordCategory } } });
  }
  if (sources.length) {
    and.push({ source: { in: sources } });
  }
  if (terms.length) {
    const ors: any[] = [];
    for (const t of terms) {
      ors.push({ title: { contains: t, mode: "insensitive" } });
      ors.push({ summary: { contains: t, mode: "insensitive" } });
      ors.push({ keywords: { some: { keyword: { contains: t, mode: "insensitive" } } } });
    }
    and.push({ OR: ors });
  }

  const where = and.length === 1 ? and[0] : { AND: and };

  // Headers must be set before writing any bytes.
  const filename = makeFilename();
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res });
  const sheet = workbook.addWorksheet("contents");

  // Column widths (best-effort)
  const widths = [
    22, // occurredAt
    14, // source
    60, // title
    50, // url
    28, // author/influencer
    50, // keywords
    28, // metrics
    50, // imageUrl
  ];
  for (let i = 0; i < widths.length; i += 1) {
    sheet.getColumn(i + 1).width = widths[i];
  }

  // Header row (explicit)
  sheet
    .addRow([
      "occurredAt",
      "source",
      "title",
      "url",
      "author/influencer",
      "keywords",
      "metrics(views/likes/comments)",
      "imageUrl",
    ])
    .commit();

  let exported = 0;
  let lastCollectedAt: Date | null = null;
  let lastId: string | null = null;

  try {
    while (exported < limit) {
      const take = Math.min(chunkSize, limit - exported);

      const pageWhere: any = where;
      const pageAnd: any[] = Array.isArray((where as any)?.AND) ? [...((where as any).AND as any[])] : [where];

      if (lastCollectedAt && lastId) {
        pageAnd.push({
          OR: [
            { collectedAt: { lt: lastCollectedAt } },
            { collectedAt: lastCollectedAt, id: { lt: lastId } },
          ],
        });
      }

      const effectiveWhere = pageAnd.length === 1 ? pageAnd[0] : { AND: pageAnd };

      const rows = await prisma.contentItem.findMany({
        where: effectiveWhere,
        orderBy: [{ collectedAt: "desc" }, { id: "desc" }],
        take,
        select: {
          id: true,
          source: true,
          title: true,
          url: true,
          publishedAt: true,
          collectedAt: true,
          raw: true,
          keywords: {
            take: 30,
            orderBy: { weight: "desc" },
            select: { keyword: true },
          },
          influencerMaps: {
            take: 1,
            orderBy: { createdAt: "desc" },
            select: {
              role: true,
              influencer: { select: { platform: true, handle: true, displayName: true } },
            },
          },
        },
      });

      if (!rows.length) break;

      for (const r of rows) {
        const keywords = (r.keywords || [])
          .map((k) => String(k.keyword || "").trim())
          .filter(Boolean);
        const keywordCsv = Array.from(new Set(keywords)).join(",");

        const author = extractAuthorOrInfluencer(r.source, r.raw, r.influencerMaps as any);
        const metrics = metricsToString(extractMetrics(r.raw));
        const imageUrl = extractImageUrl(r.source, r.raw);
        const occurredAt = formatOccurredAt(r.publishedAt ?? null, r.collectedAt);

        sheet
          .addRow([
            occurredAt,
            r.source,
            r.title,
            r.url ?? "",
            author,
            keywordCsv,
            metrics,
            imageUrl,
          ])
          .commit();

        exported += 1;
      }

      const last = rows[rows.length - 1];
      lastCollectedAt = last.collectedAt;
      lastId = last.id;

      if (rows.length < take) break;
    }

    await sheet.commit();
    await workbook.commit();
  } catch (e) {
    // If streaming already started, we can't send JSON. Best-effort: close.
    try {
      await workbook.commit();
    } catch {
      // ignore
    }
    try {
      res.end();
    } catch {
      // ignore
    }
  }
});

export default router;
