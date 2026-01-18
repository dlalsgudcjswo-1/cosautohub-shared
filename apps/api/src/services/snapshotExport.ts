import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { once } from "events";
import { prisma } from "../prisma";

function tsDirName(d: Date): string {
  // Filesystem-safe ISO-ish timestamp
  return d.toISOString().replace(/[:.]/g, "-");
}

function csvEscape(value: any): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  if (/[\n\r",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function writeCsvStream(opts: {
  filePath: string;
  header: string[];
  writeRows: (writeLine: (line: string) => Promise<void>) => Promise<number>;
}): Promise<number> {
  const { filePath, header, writeRows } = opts;

  await fsp.mkdir(path.dirname(filePath), { recursive: true });

  const stream = fs.createWriteStream(filePath, { encoding: "utf8" });
  const writeLine = async (line: string) => {
    if (!stream.write(line)) await once(stream, "drain");
  };

  await writeLine(header.map(csvEscape).join(",") + "\n");

  let count = 0;
  try {
    count = await writeRows(writeLine);
  } finally {
    stream.end();
    await once(stream, "finish");
  }
  return count;
}

export async function exportSnapshot(): Promise<{ dir: string; counts: Record<string, number> }> {
  const now = new Date();
  // Step 6: snapshots are cumulative and live under snapshots/<timestamp> (DB is the source of truth)
  const dir = path.join(process.cwd(), "snapshots", tsDirName(now));
  await fsp.mkdir(dir, { recursive: true });

  const chunkSize = 1000;

  const contentsCount = await writeCsvStream({
    filePath: path.join(dir, "contents.csv"),
    header: [
      "id",
      "uid",
      "userId",
      "collectionId",
      "searchRunId",
      "source",
      "title",
      "summary",
      "url",
      "query",
      "occurredAt",
      "fetchedAt",
      "rawItemId",
    ],
    writeRows: async (writeLine) => {
      let count = 0;
      let lastCollectedAt: Date | null = null;
      let lastId: string | null = null;

      while (true) {
        const where: any = {};
        if (lastCollectedAt && lastId) {
          where.OR = [
            { collectedAt: { lt: lastCollectedAt } },
            { collectedAt: lastCollectedAt, id: { lt: lastId } },
          ];
        }

        const rows = await prisma.contentItem.findMany({
          where,
          orderBy: [{ collectedAt: "desc" }, { id: "desc" }],
          take: chunkSize,
          select: {
            id: true,
            uid: true,
            userId: true,
            collectionId: true,
            searchRunId: true,
            source: true,
            title: true,
            summary: true,
            url: true,
            query: true,
            publishedAt: true,
            collectedAt: true,
            rawItemId: true,
          },
        });

        if (!rows.length) break;

        const payload =
          rows
            .map((c) =>
              [
                c.id,
                c.uid,
                c.userId ?? "",
                c.collectionId ?? "",
                c.searchRunId ?? "",
                c.source,
                c.title,
                c.summary ?? "",
                c.url ?? "",
                c.query ?? "",
                c.publishedAt ? c.publishedAt.toISOString() : "",
                c.collectedAt.toISOString(),
                c.rawItemId ?? "",
              ]
                .map(csvEscape)
                .join(",")
            )
            .join("\n") + "\n";

        await writeLine(payload);
        count += rows.length;

        const last = rows[rows.length - 1];
        lastCollectedAt = last.collectedAt;
        lastId = last.id;

        if (rows.length < chunkSize) break;
      }

      return count;
    },
  });

  const contentKeywordsCount = await writeCsvStream({
    filePath: path.join(dir, "content_keywords.csv"),
    header: ["contentId", "keyword", "type", "category", "weight", "createdAt"],
    writeRows: async (writeLine) => {
      let count = 0;
      let lastCreatedAt: Date | null = null;
      let lastId: string | null = null;

      while (true) {
        const where: any = {};
        if (lastCreatedAt && lastId) {
          where.OR = [
            { createdAt: { lt: lastCreatedAt } },
            { createdAt: lastCreatedAt, id: { lt: lastId } },
          ];
        }

        const rows = await prisma.contentKeyword.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: chunkSize,
          select: {
            id: true,
            contentId: true,
            keyword: true,
            type: true,
            category: true,
            weight: true,
            createdAt: true,
          },
        });

        if (!rows.length) break;

        const payload =
          rows
            .map((r) =>
              [
                r.contentId,
                r.keyword,
                r.type,
                r.category,
                r.weight,
                r.createdAt.toISOString(),
              ]
                .map(csvEscape)
                .join(",")
            )
            .join("\n") + "\n";

        await writeLine(payload);
        count += rows.length;

        const last = rows[rows.length - 1];
        lastCreatedAt = last.createdAt;
        lastId = last.id;

        if (rows.length < chunkSize) break;
      }
      return count;
    },
  });

  const trendsCount = await writeCsvStream({
    filePath: path.join(dir, "trends.csv"),
    header: ["id", "trendKey", "name", "windowStart", "windowEnd", "score", "sourcesBreakdown", "createdAt"],
    writeRows: async (writeLine) => {
      let count = 0;
      let lastCreatedAt: Date | null = null;
      let lastId: string | null = null;

      while (true) {
        const where: any = {};
        if (lastCreatedAt && lastId) {
          where.OR = [
            { createdAt: { lt: lastCreatedAt } },
            { createdAt: lastCreatedAt, id: { lt: lastId } },
          ];
        }

        const rows = await prisma.trend.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: chunkSize,
          select: {
            id: true,
            trendKey: true,
            name: true,
            windowStart: true,
            windowEnd: true,
            score: true,
            sourcesBreakdown: true,
            createdAt: true,
          },
        });

        if (!rows.length) break;

        const payload =
          rows
            .map((t) =>
              [
                t.id,
                t.trendKey,
                t.name,
                t.windowStart ? t.windowStart.toISOString() : "",
                t.windowEnd ? t.windowEnd.toISOString() : "",
                t.score ?? "",
                t.sourcesBreakdown ? JSON.stringify(t.sourcesBreakdown) : "",
                t.createdAt.toISOString(),
              ]
                .map(csvEscape)
                .join(",")
            )
            .join("\n") + "\n";

        await writeLine(payload);
        count += rows.length;

        const last = rows[rows.length - 1];
        lastCreatedAt = last.createdAt;
        lastId = last.id;

        if (rows.length < chunkSize) break;
      }
      return count;
    },
  });

  const trendKeywordsCount = await writeCsvStream({
    filePath: path.join(dir, "trend_keywords.csv"),
    header: ["trendId", "keyword", "weight", "category", "createdAt"],
    writeRows: async (writeLine) => {
      let count = 0;
      let lastCreatedAt: Date | null = null;
      let lastId: string | null = null;

      while (true) {
        const where: any = {};
        if (lastCreatedAt && lastId) {
          where.OR = [
            { createdAt: { lt: lastCreatedAt } },
            { createdAt: lastCreatedAt, id: { lt: lastId } },
          ];
        }

        const rows = await prisma.trendKeyword.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: chunkSize,
          select: {
            id: true,
            trendId: true,
            keyword: true,
            weight: true,
            category: true,
            createdAt: true,
          },
        });

        if (!rows.length) break;

        const payload =
          rows
            .map((r) =>
              [r.trendId, r.keyword, r.weight ?? "", r.category, r.createdAt.toISOString()]
                .map(csvEscape)
                .join(",")
            )
            .join("\n") + "\n";

        await writeLine(payload);
        count += rows.length;

        const last = rows[rows.length - 1];
        lastCreatedAt = last.createdAt;
        lastId = last.id;

        if (rows.length < chunkSize) break;
      }
      return count;
    },
  });

  const influencersCount = await writeCsvStream({
    filePath: path.join(dir, "influencers.csv"),
    header: ["id", "platform", "handle", "displayName", "url", "followerCount", "avatarUrl", "createdAt"],
    writeRows: async (writeLine) => {
      let count = 0;
      let lastCreatedAt: Date | null = null;
      let lastId: string | null = null;

      while (true) {
        const where: any = {};
        if (lastCreatedAt && lastId) {
          where.OR = [
            { createdAt: { lt: lastCreatedAt } },
            { createdAt: lastCreatedAt, id: { lt: lastId } },
          ];
        }

        const rows = await prisma.influencer.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: chunkSize,
          select: {
            id: true,
            platform: true,
            handle: true,
            displayName: true,
            url: true,
            followerCount: true,
            avatarUrl: true,
            createdAt: true,
          },
        });

        if (!rows.length) break;

        const payload =
          rows
            .map((i) =>
              [
                i.id,
                i.platform,
                i.handle,
                i.displayName ?? "",
                i.url ?? "",
                i.followerCount ?? "",
                i.avatarUrl ?? "",
                i.createdAt.toISOString(),
              ]
                .map(csvEscape)
                .join(",")
            )
            .join("\n") + "\n";

        await writeLine(payload);
        count += rows.length;

        const last = rows[rows.length - 1];
        lastCreatedAt = last.createdAt;
        lastId = last.id;

        if (rows.length < chunkSize) break;
      }
      return count;
    },
  });

  return {
    dir,
    counts: {
      contents: contentsCount,
      content_keywords: contentKeywordsCount,
      trends: trendsCount,
      trend_keywords: trendKeywordsCount,
      influencers: influencersCount,
    },
  };
}
