import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, ExternalLink, Download } from 'lucide-react';
import { PlatformMultiSelect } from './PlatformMultiSelect';
import { DEFAULT_TREND_PLATFORMS, PLATFORM_OPTIONS_12, platformShortLabel, toUpper } from '../lib/platforms';
import { getGlobalFeed, getPersonalFeed, getFeedItemDetail, getTrendRanking, getTrends, listCollections, runSearch, listSearchHistory, type FeedItem, type FeedItemDetail, type Trend, type TrendRankingRow, type UserCollection } from '../lib/api';

function sourceLabel(source: string) {
  if (source === 'NAVER_NEWS') return '네이버 뉴스';
  if (source === 'NAVER_BLOG') return '네이버 블로그';
  if (source === 'NAVER_SHOP') return '네이버 쇼핑';
  if (source === 'GOOGLE_CSE') return '구글 검색(CSE)';
  if (source === 'GOOGLE_KG') return '구글 지식그래프(KG)';
  if (source === 'YOUTUBE') return '유튜브';
  return source;
}

function formatDT(s?: string | null) {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return s;
  }
}

function summarizeSearchError(err: any): string {
  const raw = String(err || '').trim();
  if (!raw) return '';

  // SearchRun.error may contain JSON (warnings + per-source statuses) or a plain string.
  try {
    const j = JSON.parse(raw);
    const warnings = Array.isArray(j?.warnings) ? j.warnings : [];
    const yt = warnings.find((w: any) => String(w?.source || '').toUpperCase() === 'YOUTUBE');
    if (yt) {
      const e = yt?.error;
      const msg = typeof e === 'string' ? e : String(e?.message || e || '');
      const reason = typeof e === 'object' && e?.reason ? String(e.reason) : '';
      return `YOUTUBE: ${[reason, msg].filter(Boolean).join(' ')} `.trim();
    }
  } catch {
    // ignore
  }

  return raw.length > 160 ? raw.slice(0, 160) + '…' : raw;
}

function escapeRegExp(s: string): string {
  // Standard regexp escape
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text: string, rawTerms: string[], opts?: { maxMatches?: number; maxTerms?: number }): React.ReactNode {
  const input = String(text || '');
  if (!input) return input;

  const maxTerms = Math.max(1, Math.min(50, opts?.maxTerms ?? 20));
  const maxMatches = Math.max(1, Math.min(200, opts?.maxMatches ?? 80));

  const terms = Array.from(
    new Set(
      (rawTerms || [])
        .map((t) => String(t || '').trim())
        .filter(Boolean)
        // avoid ultra-short noise (but keep 2-char like "크림")
        .filter((t) => t.length >= 2)
    )
  )
    .sort((a, b) => b.length - a.length)
    .slice(0, maxTerms)
    .map(escapeRegExp);

  if (terms.length === 0) return input;

  const re = new RegExp(`(${terms.join('|')})`, 'gi');
  const out: React.ReactNode[] = [];

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let matchCount = 0;

  while ((match = re.exec(input)) !== null) {
    const start = match.index;
    const value = match[0];
    if (!value) break;
    const end = start + value.length;

    if (start > lastIdx) out.push(input.slice(lastIdx, start));
    out.push(<mark key={`${start}-${end}-${matchCount}`}>{input.slice(start, end)}</mark>);
    lastIdx = end;

    matchCount += 1;
    if (matchCount >= maxMatches) break;
  }

  if (lastIdx < input.length) out.push(input.slice(lastIdx));

  return <>{out}</>;
}

function itemMatchesAnyTerm(item: FeedItem, rawTerms: string[]): boolean {
  const terms = (rawTerms || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (terms.length === 0) return true;

  // Include `query` so search-run items are discoverable even when a source
  // (e.g. YouTube mostPopular) does not guarantee the query string appears in
  // title/summary/keywords.
  const hay = `${item.title || ''} ${item.summary || ''} ${item.query || ''}`.toLowerCase();
  const kws = (item.keywords || []).map((k) => String(k.keyword || '').toLowerCase());

  for (const term of terms) {
    const t = term.toLowerCase();
    if (!t) continue;
    if (hay.includes(t)) return true;
    if (kws.some((kw) => kw.includes(t))) return true;
  }

  return false;
}

function FeedCard({ item, onDetail }: { item: FeedItem; onDetail?: (id: string) => void }) {
  const isCustom = Boolean(item.collection && item.collection.name);

  return (
    <div className="bg-white border border-[#e0e3e7] rounded-2xl p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold px-2 py-1 rounded-full bg-slate-100 text-slate-700">{sourceLabel(item.source)}</span>
            {item.query && <span className="text-xs font-semibold px-2 py-1 rounded-full bg-blue-50 text-blue-700">{item.query}</span>}
            {isCustom && (
              <span className="text-xs font-semibold px-2 py-1 rounded-full bg-[#e8def8] text-[#1d1b20]">
                CUSTOM: {item.collection?.name}
              </span>
            )}
          </div>
          <div className="mt-2 text-base font-bold text-[#1a1c1e] line-clamp-2">{item.title}</div>
          {item.summary && <div className="mt-1 text-sm text-slate-600 line-clamp-3">{item.summary}</div>}
          {item.keywords && item.keywords.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {item.keywords.slice(0, 5).map((k) => (
                <span
                  key={`${item.id}-${k.keyword}`}
                  className="text-xs px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-700"
                >
                  {k.keyword}
                </span>
              ))}
            </div>
          )}

          <div className="mt-2 text-xs text-slate-400">
            수집: {formatDT(item.collectedAt)}
            {item.publishedAt ? ` · 게시: ${formatDT(item.publishedAt)}` : ''}
          </div>
        </div>

        <div className="shrink-0 flex flex-col gap-2">
          {onDetail && (
            <button
              onClick={() => onDetail(item.id)}
              className="px-3 h-9 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
            >
              상세
            </button>
          )}
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="px-3 h-9 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm flex items-center gap-2"
            >
              <ExternalLink size={16} />
              열기
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export function TrendsFeedScreen({ token, onGoToCollect }: { token: string; onGoToCollect?: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [globalItems, setGlobalItems] = useState<FeedItem[]>([]);
  const [personalItems, setPersonalItems] = useState<FeedItem[]>([]);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<FeedItemDetail | null>(null);

  const [collections, setCollections] = useState<UserCollection[]>([]);
  const [collectionFilter, setCollectionFilter] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('collectionId') || '';
    } catch {
      return '';
    }
  });

  // Trends (STEP04)
  const [trends, setTrends] = useState<Trend[]>([]);
  const [trendsError, setTrendsError] = useState<string | null>(null);
  const [activeTrendKey, setActiveTrendKey] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('trend') || '';
    } catch {
      return '';
    }
  });
  const [keywordCategoryFilter, setKeywordCategoryFilter] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('cat') || '';
    } catch {
      return '';
    }
  });

  // Trend Ranking (STEP03+) - /api/trends/ranking
  const [rankingPlatforms, setRankingPlatforms] = useState<string[]>(() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('rplatforms');
      const arr = raw
        ? raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : DEFAULT_TREND_PLATFORMS;
      return arr.map(toUpper).filter(Boolean);
    } catch {
      return DEFAULT_TREND_PLATFORMS;
    }
  });
  const [rankingBaseDays, setRankingBaseDays] = useState<number>(() => {
    try {
      const n = parseInt(new URLSearchParams(window.location.search).get('baseDays') || '7', 10);
      return Number.isFinite(n) ? Math.max(1, Math.min(30, n)) : 7;
    } catch {
      return 7;
    }
  });
  const [rankingCompareDays, setRankingCompareDays] = useState<number>(() => {
    try {
      const n = parseInt(new URLSearchParams(window.location.search).get('compareDays') || '60', 10);
      return Number.isFinite(n) ? Math.max(7, Math.min(365, n)) : 60;
    } catch {
      return 60;
    }
  });
  const [rankingQuery, setRankingQuery] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('rq') || '';
    } catch {
      return '';
    }
  });
  const [rankingLimit, setRankingLimit] = useState<number>(() => {
    try {
      const n = parseInt(new URLSearchParams(window.location.search).get('rlimit') || '100', 10);
      return Number.isFinite(n) ? Math.max(10, Math.min(200, n)) : 100;
    } catch {
      return 100;
    }
  });

  const [rankingLoading, setRankingLoading] = useState(false);
  const [rankingError, setRankingError] = useState<string | null>(null);
  const [rankingRows, setRankingRows] = useState<TrendRankingRow[]>([]);

  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });
  const [searchBusy, setSearchBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [searchHistory, setSearchHistory] = useState<any[]>([]);
  const [srcNews, setSrcNews] = useState(true);
  const [srcBlog, setSrcBlog] = useState(true);
  const [srcShop, setSrcShop] = useState(false);
  const [srcGoogle, setSrcGoogle] = useState(true);
  const [srcKg, setSrcKg] = useState(false);
  const [srcYoutube, setSrcYoutube] = useState(true);

  const selectedCollectionName = useMemo(() => {
    if (!collectionFilter) return '';
    const c = collections.find((x) => x.id === collectionFilter);
    return c?.name || '';
  }, [collectionFilter, collections]);

  const activeTrend = useMemo(() => {
    if (!activeTrendKey) return null;
    return (trends || []).find((t) => t.trendKey === activeTrendKey) || null;
  }, [activeTrendKey, trends]);

  const filterTerms = useMemo(() => {
    const terms = new Set<string>();
    const q = searchQuery.trim();
    if (q) {
      q
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .forEach((t) => terms.add(t));
    }
    if (activeTrend?.keywords && activeTrend.keywords.length > 0) {
      activeTrend.keywords.forEach((k) => terms.add(k.keyword));
    }
    return Array.from(terms).filter((t) => t.length >= 2);
  }, [searchQuery, activeTrend]);

  const filteredGlobalItems = useMemo(() => {
    if (filterTerms.length === 0) return globalItems;
    return globalItems.filter((it) => itemMatchesAnyTerm(it, filterTerms));
  }, [globalItems, filterTerms]);

  const filteredPersonalItems = useMemo(() => {
    if (filterTerms.length === 0) return personalItems;
    return personalItems.filter((it) => itemMatchesAnyTerm(it, filterTerms));
  }, [personalItems, filterTerms]);

  const loadRanking = async () => {
    setRankingLoading(true);
    setRankingError(null);
    try {
      const r = await getTrendRanking(token, {
        platforms: (rankingPlatforms || []).map(toUpper).filter(Boolean),
        baseDays: rankingBaseDays,
        compareDays: rankingCompareDays,
        q: rankingQuery.trim() || undefined,
        limit: rankingLimit,
        country: 'KR',
      });
      setRankingRows((r as any).rows || []);
    } catch (e: any) {
      setRankingError(String(e?.message || e));
      setRankingRows([]);
    } finally {
      setRankingLoading(false);
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [g, p] = await Promise.all([
        getGlobalFeed(token, 1, 50, { keywordCategory: keywordCategoryFilter || undefined }),
        getPersonalFeed(token, 1, 10, collectionFilter || undefined, { keywordCategory: keywordCategoryFilter || undefined }),
      ]);
      setGlobalItems(g.items || []);
      setPersonalItems(p.items || []);

      // Trend ranking (do not block the rest)
      try {
        await loadRanking();
      } catch {
        // loadRanking handles its own errors
      }

      // Trends (STEP04) - optional; do not block feed rendering
      try {
        const t = await getTrends(token, { days: 90, limit: 20 });
        setTrends(t.items || []);
        setTrendsError(null);
      } catch (e: any) {
        setTrendsError(String(e?.message || e));
      }

      // Collections are optional; ignore errors
      try {
        const c = await listCollections(token);
        setCollections(c.items || []);
      } catch {
        setCollections([]);
      }

      // Search history (optional)
      try {
        const h = await listSearchHistory(token);
        setSearchHistory(h.items || []);
      } catch {
        setSearchHistory([]);
      }
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  const openDetail = async (contentId: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setDetailItem(null);
    try {
      const d = await getFeedItemDetail(token, contentId);
      setDetailItem(d);
    } catch (e: any) {
      setDetailError(String(e?.message || e));
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    setDetailOpen(false);
    setDetailLoading(false);
    setDetailError(null);
    setDetailItem(null);
  };

  const selectedSearchSources = useMemo(() => {
    const out: string[] = [];
    if (srcNews) out.push('NAVER_NEWS');
    if (srcBlog) out.push('NAVER_BLOG');
    if (srcShop) out.push('NAVER_SHOP');
    if (srcGoogle) out.push('GOOGLE_CSE');
    if (srcKg) out.push('GOOGLE_KG');
    if (srcYoutube) out.push('YOUTUBE');
    return out;
  }, [srcNews, srcBlog, srcShop, srcGoogle, srcKg, srcYoutube]);

  const handleRunSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearchBusy(true);
    setError(null);
    try {
      await runSearch(token, { query: q, sources: selectedSearchSources, targetCount: 30 });
      await load();
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setSearchBusy(false);
    }
  };

  const applyTrend = (t: Trend) => {
    if (activeTrendKey === t.trendKey) {
      setActiveTrendKey('');
      return;
    }
    setActiveTrendKey(t.trendKey);
    setSearchQuery(t.trendKey);
    const primaryCat = t.keywords && t.keywords.length > 0 ? t.keywords[0].category : '';
    if (primaryCat) setKeywordCategoryFilter(primaryCat);
  };

  const resetFilters = () => {
    setActiveTrendKey('');
    setKeywordCategoryFilter('');
    setSearchQuery('');
  };

  const handleExcelDownload = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080/api';
      const qs = new URLSearchParams();
      // Mirror the list filters as closely as possible.
      qs.set('scope', 'all');
      if (keywordCategoryFilter) qs.set('keywordCategory', keywordCategoryFilter);
      if (collectionFilter) qs.set('collectionId', collectionFilter);
      if (filterTerms.length) qs.set('q', filterTerms.join(' '));
      // Reasonable default export limit (server streams in chunks).
      qs.set('limit', '5000');

      const url = `${API_BASE}/contents/export.xlsx?${qs.toString()}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(text || `Export failed (${res.status})`);
      }

      const blob = await res.blob();

      // Best-effort filename (Content-Disposition may be blocked unless exposed via CORS)
      const cd = res.headers.get('content-disposition') || '';
      const m = cd.match(/filename="?([^";]+)"?/i);
      const filename = (m && m[1] ? m[1] : 'contents.xlsx').trim();

      const a = document.createElement('a');
      const objectUrl = URL.createObjectURL(blob);
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (e: any) {
      alert(String(e?.message || e));
    } finally {
      setExportBusy(false);
    }
  };

  // Keep filter state in URL query params
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);

      const q = searchQuery.trim();
      if (q) params.set('q', q);
      else params.delete('q');

      if (activeTrendKey) params.set('trend', activeTrendKey);
      else params.delete('trend');

      if (keywordCategoryFilter) params.set('cat', keywordCategoryFilter);
      else params.delete('cat');

      if (collectionFilter) params.set('collectionId', collectionFilter);
      else params.delete('collectionId');

      // Trend ranking filters
      if (rankingPlatforms.length) params.set('rplatforms', rankingPlatforms.join(','));
      else params.delete('rplatforms');
      params.set('baseDays', String(rankingBaseDays));
      params.set('compareDays', String(rankingCompareDays));
      if (rankingQuery.trim()) params.set('rq', rankingQuery.trim());
      else params.delete('rq');
      params.set('rlimit', String(rankingLimit));

      const qs = params.toString();
      const next = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
      window.history.replaceState({}, '', next);
    } catch {
      // no-op
    }
  }, [searchQuery, activeTrendKey, keywordCategoryFilter, collectionFilter, rankingPlatforms, rankingBaseDays, rankingCompareDays, rankingQuery, rankingLimit]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, collectionFilter, keywordCategoryFilter]);

  useEffect(() => {
    // ranking is independent from feed filters
    loadRanking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, rankingPlatforms, rankingBaseDays, rankingCompareDays, rankingQuery, rankingLimit]);

  return (
    <div className="p-6 lg:p-10 w-full max-w-[1850px] mx-auto space-y-8 h-full flex flex-col overflow-y-auto custom-scrollbar">
      <header className="mb-2 shrink-0 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold text-[#1a1c1e]">트렌드</h2>
          <p className="text-[#475467] mt-2 text-lg">GLOBAL + PERSONAL/CUSTOM 수집 결과를 확인합니다.</p>
        </div>
        <div className="flex items-center gap-2">
          {onGoToCollect && (
            <button
              onClick={onGoToCollect}
              className="px-4 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm"
            >
              수집 설정
            </button>
          )}
          <button
            onClick={handleExcelDownload}
            className="px-4 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm flex items-center gap-2"
            disabled={exportBusy}
            title="현재 검색/필터 조건을 반영한 XLSX 다운로드"
          >
            <Download size={16} className={exportBusy ? 'animate-pulse' : ''} />
            {exportBusy ? '다운로드...' : '엑셀 다운로드'}
          </button>
          <button
            onClick={load}
            className="px-4 py-2 rounded-xl bg-[#0056b3] text-white text-sm font-semibold hover:bg-[#004085] flex items-center gap-2"
            disabled={loading}
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            새로고침
          </button>
        </div>
      </header>

      {error && (
        <div className="bg-white border border-red-200 text-red-700 p-4 rounded-2xl">
          <div className="font-bold mb-1">피드를 불러오지 못했습니다</div>
          <div className="text-sm">{error}</div>
        </div>
      )}


      {/* Trend Ranking (STEP03+) */}
      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">트렌드 랭킹</h3>
            <p className="text-sm text-slate-600 mt-1">
              /api/trends/ranking 기반 급상승 키워드 랭킹입니다. 기본값: baseDays=7, compareDays=60
            </p>
          </div>
          <button
            onClick={loadRanking}
            className="px-4 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm"
            disabled={rankingLoading}
          >
            {rankingLoading ? '불러오는 중...' : '랭킹 새로고침'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="lg:col-span-2">
            <div className="text-sm font-semibold text-slate-700 mb-2">플랫폼</div>
            <PlatformMultiSelect
              label="플랫폼 선택"
              options={PLATFORM_OPTIONS_12}
              selected={rankingPlatforms}
              onChange={(next) => setRankingPlatforms(next.map(toUpper).filter(Boolean))}
              totalCountOverride={12}
            />
          </div>

          <div>
            <div className="text-sm font-semibold text-slate-700 mb-2">baseDays</div>
            <input
              type="number"
              value={rankingBaseDays}
              onChange={(e) => setRankingBaseDays(Math.max(1, Math.min(30, parseInt(e.target.value || '7', 10) || 7)))}
              className="w-full h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm"
              min={1}
              max={30}
            />
          </div>

          <div>
            <div className="text-sm font-semibold text-slate-700 mb-2">compareDays</div>
            <input
              type="number"
              value={rankingCompareDays}
              onChange={(e) => setRankingCompareDays(Math.max(7, Math.min(365, parseInt(e.target.value || '60', 10) || 60)))}
              className="w-full h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm"
              min={7}
              max={365}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="lg:col-span-3">
            <div className="text-sm font-semibold text-slate-700 mb-2">키워드 검색(옵션)</div>
            <input
              value={rankingQuery}
              onChange={(e) => setRankingQuery(e.target.value)}
              className="w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
              placeholder="예: 레티놀, 선크림"
            />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-700 mb-2">limit</div>
            <input
              type="number"
              value={rankingLimit}
              onChange={(e) => setRankingLimit(Math.max(10, Math.min(200, parseInt(e.target.value || '100', 10) || 100)))}
              className="w-full h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm"
              min={10}
              max={200}
            />
          </div>
        </div>

        {rankingError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">랭킹 로딩 실패: {rankingError}</div>
        ) : null}

        {rankingLoading ? (
          <div className="space-y-2 animate-pulse">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : null}

        {!rankingLoading && rankingRows.length === 0 ? (
          <div className="rounded-xl border border-[#e0e3e7] bg-slate-50 p-4 text-sm text-slate-700">
            랭킹 데이터가 없습니다. 수집/키워드 추출이 완료된 뒤 다시 시도하세요.
          </div>
        ) : null}

        {!rankingLoading && rankingRows.length > 0 ? (
          <div className="overflow-x-auto border border-[#e0e3e7] rounded-2xl">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-3 w-[70px]">rank</th>
                  <th className="text-left font-medium px-4 py-3 w-[220px]">keyword</th>
                  <th className="text-right font-medium px-4 py-3 w-[120px]">baseCount</th>
                  <th className="text-right font-medium px-4 py-3 w-[140px]">compareCount</th>
                  <th className="text-right font-medium px-4 py-3 w-[120px]">surgeIndex</th>
                  <th className="text-left font-medium px-4 py-3 w-[240px]">sources</th>
                  <th className="text-left font-medium px-4 py-3">topContexts</th>
                </tr>
              </thead>
              <tbody>
                {rankingRows.map((r) => (
                  <tr key={`${r.rank}-${r.keyword}`} className="border-t align-top">
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{r.rank}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{r.keyword}</td>
                    <td className="px-4 py-3 text-right text-slate-700 whitespace-nowrap">{r.baseCount.toLocaleString('ko-KR')}</td>
                    <td className="px-4 py-3 text-right text-slate-700 whitespace-nowrap">{r.compareCount.toLocaleString('ko-KR')}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <span className="font-bold text-[#0056b3]">{Math.round(r.surgeIndex)}%</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {Object.entries(r.sources || {})
                          .sort((a, b) => (b[1] || 0) - (a[1] || 0))
                          .slice(0, 8)
                          .map(([k, v]) => (
                            <span
                              key={`${r.rank}-${k}`}
                              className="text-xs px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-700"
                              title={k}
                            >
                              {platformShortLabel(k)} {v}
                            </span>
                          ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="space-y-1">
                        {(r.topContexts || []).slice(0, 5).map((c, idx) => (
                          <div key={`${r.rank}-${idx}`} className="text-xs">
                            <span className="text-slate-500 mr-2">[{platformShortLabel(c.source)}]</span>
                            <a
                              href={c.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-slate-800 hover:underline"
                              title={c.title}
                            >
                              {String(c.title || c.url).slice(0, 90)}
                            </a>
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>


      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">추천 트렌드</h3>
            <p className="text-sm text-slate-600 mt-1">
              최근 90일 기준으로 트렌드를 자동 생성합니다. 트렌드 칩을 클릭하면 검색어/카테고리 필터가 자동 적용되고, 아래 리스트가 즉시 갱신됩니다.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={keywordCategoryFilter}
              onChange={(e) => setKeywordCategoryFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#e0e3e7] bg-white text-sm"
              title="카테고리 필터"
            >
              <option value="">카테고리: 전체</option>
              <option value="ISSUE">피부고민별</option>
              <option value="EFFICACY">효능별</option>
              <option value="INGREDIENT">성분별</option>
              <option value="PRODUCT_TYPE">제품유형별</option>
              <option value="AUDIENCE">대상별</option>
              <option value="BRAND">브랜드별</option>
              <option value="OTHER">기타</option>
            </select>
            <button
              onClick={resetFilters}
              disabled={!activeTrendKey && !searchQuery.trim() && !keywordCategoryFilter}
              className="px-3 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm disabled:opacity-60"
            >
              필터 초기화
            </button>
          </div>
        </div>

        {trendsError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            트렌드 로딩 실패: {trendsError}
          </div>
        )}

        {trends.length === 0 ? (
          <div className="flex items-start justify-between gap-4 flex-wrap rounded-2xl border border-[#e0e3e7] bg-slate-50 p-4">
            <div className="text-sm text-slate-700">
              트렌드가 아직 준비되지 않았습니다. 수집 데이터가 있는 상태에서 새로고침하면 자동 생성됩니다.
              <div className="text-xs text-slate-500 mt-1">개발/운영용: /api/trends 호출 시 자동 생성됩니다.</div>
            </div>
            <button onClick={load} className="px-3 py-2 rounded-xl bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm">
              트렌드 다시 불러오기
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {trends.slice(0, 15).map((t) => {
                const active = activeTrendKey === t.trendKey;
                return (
                  <button
                    key={t.trendKey}
                    onClick={() => applyTrend(t)}
                    className={[
                      'px-3 py-1.5 rounded-full border text-sm font-semibold transition-colors',
                      active ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50',
                    ].join(' ')}
                    title={`score: ${Math.round(t.score)}`}
                  >
                    {t.trendKey}
                  </button>
                );
              })}
            </div>

            {activeTrend && activeTrend.keywords && activeTrend.keywords.length > 0 && (
              <div className="flex items-center flex-wrap gap-2 text-sm text-slate-700">
                <span className="font-semibold">근거 키워드</span>
                <div className="flex flex-wrap gap-1">
                  {activeTrend.keywords.slice(0, 10).map((k) => (
                    <span key={k.keyword} className="text-xs font-semibold px-2 py-1 rounded-full bg-slate-100 text-slate-700">
                      {k.keyword}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>


      <section className="bg-white border border-[#e0e3e7] rounded-[28px] p-6 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">내 검색(즉시 수집)</h3>
            <p className="text-sm text-slate-500 mt-1">키워드를 입력하면 선택한 소스(네이버/구글/유튜브)에서 즉시 수집하고 DB에 저장합니다.</p>
          </div>
          <button
            onClick={handleRunSearch}
            className="px-4 py-2 rounded-xl bg-[#0056b3] text-white text-sm font-semibold hover:bg-[#004085]"
            disabled={searchBusy || !searchQuery.trim()}
          >
            {searchBusy ? '수집 중...' : '검색 실행'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2">
            <label className="text-sm font-semibold text-slate-700">검색어</label>
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="mt-2 w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
              placeholder="예: 크림, 선크림, 레티놀, 장벽크림"
            />
            <div className="text-xs text-slate-500 mt-2">결과는 PERSONAL 피드에 누적됩니다(SEARCH_RUN 기준으로 DB에 저장).</div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="text-sm font-semibold text-slate-700">소스</label>
              <div className="mt-2 flex flex-wrap gap-2">
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcNews} onChange={(e) => setSrcNews(e.target.checked)} />
                  NAVER_NEWS
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcBlog} onChange={(e) => setSrcBlog(e.target.checked)} />
                  NAVER_BLOG
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcShop} onChange={(e) => setSrcShop(e.target.checked)} />
                  NAVER_SHOP
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcGoogle} onChange={(e) => setSrcGoogle(e.target.checked)} />
                  GOOGLE_CSE
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcKg} onChange={(e) => setSrcKg(e.target.checked)} />
                  GOOGLE_KG
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm">
                  <input type="checkbox" checked={srcYoutube} onChange={(e) => setSrcYoutube(e.target.checked)} />
                  YOUTUBE
                </label>
              </div>
            </div>

            <div className="border border-slate-200 rounded-2xl p-3 bg-slate-50">
              <div className="text-sm font-bold text-[#1a1c1e]">최근 검색</div>
              {searchHistory.length === 0 ? (
                <div className="text-xs text-slate-500 mt-1">최근 검색 이력이 없습니다.</div>
              ) : (
                <div className="mt-2 space-y-1">
                  {searchHistory.slice(0, 5).map((h: any) => (
                    <div key={h.id} className="space-y-0.5">
                      <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
                        <span className="truncate">{h.query}</span>
                        <span className="shrink-0">{h.status} · {h.inserted ?? 0}</span>
                      </div>
                      {h.error ? (
                        <div className="text-[11px] text-rose-600 truncate" title={String(h.error)}>
                          {summarizeSearchError(h.error)}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">GLOBAL 트렌드</h3>
            <p className="text-sm text-slate-500">
              전체 사용자 공통 수집 데이터 ({filteredGlobalItems.length}
              {filteredGlobalItems.length !== globalItems.length && <> / {globalItems.length}</>}개 표시)
            </p>
          </div>
        </div>

        {globalItems.length === 0 ? (
          <div className="rounded-2xl border border-[#e0e3e7] bg-white p-6 text-sm text-slate-600">
            GLOBAL 피드가 없습니다. 먼저 수집을 실행하세요.
          </div>
        ) : filteredGlobalItems.length === 0 ? (
          <div className="rounded-2xl border border-[#e0e3e7] bg-white p-6 text-sm text-slate-600">
            현재 필터 조건에 해당하는 GLOBAL 피드가 없습니다.
            <button
              onClick={resetFilters}
              className="ml-2 px-3 py-1.5 rounded-lg bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm"
            >
              필터 초기화
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredGlobalItems.map((it) => (
              <FeedCard key={it.id} item={it} onDetail={openDetail} />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-lg font-bold text-[#1a1c1e]">내 PERSONAL/CUSTOM 트렌드</h3>
            <p className="text-sm text-slate-500">
              온보딩 기반 PERSONAL + 맞춤 수집(CUSTOM) 데이터{' '}
              {selectedCollectionName ? `(필터: ${selectedCollectionName})` : ''} ({filteredPersonalItems.length}
              {filteredPersonalItems.length !== personalItems.length && <> / {personalItems.length}</>}개 표시)
            </p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={collectionFilter}
              onChange={(e) => setCollectionFilter(e.target.value)}
              className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
            >
              <option value="">전체</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  CUSTOM: {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {personalItems.length === 0 ? (
          <div className="text-sm text-slate-500 bg-white border border-[#e0e3e7] rounded-2xl p-4">
            PERSONAL/CUSTOM 데이터가 없습니다. 수집 설정에서 개인화/맞춤 수집을 실행하세요.
          </div>
        ) : filteredPersonalItems.length === 0 ? (
          <div className="rounded-2xl border border-[#e0e3e7] bg-white p-6 text-sm text-slate-600">
            현재 필터 조건에 해당하는 PERSONAL/CUSTOM 데이터가 없습니다.
            <button
              onClick={resetFilters}
              className="ml-2 px-3 py-1.5 rounded-lg bg-white border border-[#e0e3e7] text-sm font-semibold hover:shadow-sm"
            >
              필터 초기화
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {filteredPersonalItems.map((it) => (
              <FeedCard key={it.id} item={it} onDetail={openDetail} />
            ))}
          </div>
        )}
      </section>

      {detailOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={closeDetail}
        >
          <div
            className="w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-lg max-h-[85vh] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-500">{detailItem ? sourceLabel(detailItem.source) : '상세'}</div>
                <div className="mt-1 text-lg font-bold text-[#1a1c1e]">{detailItem ? detailItem.title : '상세 보기'}</div>
                {detailItem ? (
                  <div className="mt-1 text-xs text-slate-400">
                    수집: {formatDT(detailItem.collectedAt)}
                    {detailItem.publishedAt ? ` · 게시: ${formatDT(detailItem.publishedAt)}` : ''}
                  </div>
                ) : null}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {detailItem?.url && (
                  <a
                    href={detailItem.url}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 h-9 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm flex items-center gap-2"
                  >
                    <ExternalLink size={16} />
                    열기
                  </a>
                )}
                <button
                  onClick={closeDetail}
                  className="px-3 h-9 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
                >
                  닫기
                </button>
              </div>
            </div>

            <div className="border-t border-slate-200 p-4 overflow-y-auto max-h-[75vh] custom-scrollbar space-y-4">
              {detailLoading ? (
                <div className="text-sm text-slate-500">불러오는 중...</div>
              ) : detailError ? (
                <div className="text-sm text-rose-600">{detailError}</div>
              ) : detailItem ? (
                <>
                  {detailItem.keywords && detailItem.keywords.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {detailItem.keywords.slice(0, 20).map((k) => (
                        <span
                          key={`detail-${detailItem.id}-${k.keyword}`}
                          className="text-xs px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-700"
                        >
                          {k.keyword}
                        </span>
                      ))}
                    </div>
                  )}

                  {detailItem.summary ? (
                    <div>
                      <div className="text-xs font-bold text-slate-500 mb-1">요약</div>
                      <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                        {highlightText(detailItem.summary, (detailItem.keywords || []).map((k) => k.keyword), { maxMatches: 60, maxTerms: 20 })}
                      </div>
                    </div>
                  ) : null}

                  {detailItem.contentText ? (
                    <div>
                      <div className="text-xs font-bold text-slate-500 mb-1">본문</div>
                      <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                        {highlightText(detailItem.contentText, (detailItem.keywords || []).map((k) => k.keyword), { maxMatches: 120, maxTerms: 25 })}
                      </div>
                    </div>
                  ) : null}

                  {!detailItem.summary && !detailItem.contentText ? (
                    <div className="text-sm text-slate-500">표시할 텍스트가 없습니다.</div>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
