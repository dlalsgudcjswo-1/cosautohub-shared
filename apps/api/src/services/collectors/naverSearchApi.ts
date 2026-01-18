import { sha1 } from "../../utils/sha1";
import { canonicalizeUrl } from "../../utils/url";
import { buildCollectorEnv } from "./collectorEnv";
import type { NormalizedItem } from "./parsers";

export type NaverSearchEndpoint = "cafearticle" | "kin" | "webkr";

function safeString(v: any): string {
  return v === null || v === undefined ? "" : String(v);
}

function stripHtml(input: string): string {
  const s = safeString(input);
  if (!s) return "";
  const noTags = s.replace(/<[^>]*>/g, " ");
  return noTags
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function endpointToSource(endpoint: NaverSearchEndpoint): string {
  if (endpoint === "cafearticle") return "NAVER_CAFE";
  if (endpoint === "kin") return "NAVER_KIN";
  return "NAVER_WEBKR";
}

function pickNaverCreds(): { clientId: string; clientSecret: string } {
  const env = buildCollectorEnv();
  const clientId = safeString(env.NAVER_SEARCH_CLIENT_ID || env.NAVER_CLIENT_ID).trim();
  const clientSecret = safeString(env.NAVER_SEARCH_CLIENT_SECRET || env.NAVER_CLIENT_SECRET).trim();
  if (!clientId || !clientSecret) {
    throw new Error("NAVER_SEARCH_CLIENT_ID/SECRET is not set");
  }
  return { clientId, clientSecret };
}

export async function runNaverSearchApi(args: {
  endpoint: NaverSearchEndpoint;
  query: string;
  start?: number;
  maxPages?: number;
  display?: number;
  sort?: "sim" | "date";
  timeoutMs?: number;
}): Promise<NormalizedItem[]> {
  const endpoint = args.endpoint;
  const q = safeString(args.query).trim();
  if (!q) return [];

  const start0 = clampInt(args.start ?? 1, 1, 1000);
  const maxPages = clampInt(args.maxPages ?? 1, 1, 10);
  const display = clampInt(args.display ?? 50, 1, 100);
  const sort = (args.sort || "date").trim() === "sim" ? "sim" : "date";

  const { clientId, clientSecret } = pickNaverCreds();
  const source = endpointToSource(endpoint);

  const out: NormalizedItem[] = [];
  const now = new Date();
  const collectedAt = now;

  for (let page = 0; page < maxPages; page += 1) {
    const start = start0 + page * display;
    if (start > 1000) break;

    const url = new URL(`https://openapi.naver.com/v1/search/${endpoint}.json`);
    url.searchParams.set("query", q);
    url.searchParams.set("display", String(display));
    url.searchParams.set("start", String(start));
    url.searchParams.set("sort", sort);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), args.timeoutMs ?? 10_000);

    try {
      const res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          "X-Naver-Client-Id": clientId,
          "X-Naver-Client-Secret": clientSecret,
        },
        signal: controller.signal,
      });

      const data: any = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = safeString(data?.errorMessage || data?.message || "").trim();
        throw new Error(msg || `Naver Search HTTP ${res.status}`);
      }

      const items: any[] = Array.isArray(data?.items) ? data.items : [];
      for (const it of items) {
        const linkRaw = safeString(it?.originallink || it?.link).trim();
        const link = linkRaw ? canonicalizeUrl(linkRaw) : "";
        const titleRaw = safeString(it?.title).trim();
        const descRaw = safeString(it?.description).trim();

        const titleClean = stripHtml(titleRaw);
        const descClean = stripHtml(descRaw);

        const raw = {
          ...it,
          query: q,
          collected_at_utc: collectedAt.toISOString(),
          title_raw: titleRaw,
          title_clean: titleClean,
          description_raw: descRaw,
          description_clean: descClean,
        };

        const uid = sha1(`naver_${endpoint}|${link || JSON.stringify(it)}`);

        out.push({
          uid,
          source,
          title: titleClean || titleRaw,
          summary: descClean || undefined,
          url: link || (linkRaw || undefined),
          query: q,
          publishedAt: null,
          collectedAt,
          raw,
        });
      }

      // If we received fewer than display items, this source is likely exhausted.
      if (items.length < display) break;
    } finally {
      clearTimeout(timeout);
    }
  }

  return out.filter((x) => x.title);
}
