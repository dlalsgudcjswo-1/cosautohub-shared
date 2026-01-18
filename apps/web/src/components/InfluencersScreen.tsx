import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, RefreshCw, Users } from 'lucide-react';
import { PlatformMultiSelect } from './PlatformMultiSelect';
import {
  DEFAULT_INFLUENCER_PLATFORMS,
  INFLUENCER_PLATFORM_ALLOWLIST,
  PLATFORM_OPTIONS_12,
  isNews,
  platformLabel as platformLabelFromLib,
  platformShortLabel,
  toUpper,
} from '../lib/platforms';
import { getInfluencerDetail, getInfluencers, type InfluencerDetailResponse, type InfluencerRankItem } from '../lib/api';

/**
 * 정책 (중요)
 * - NEWS 소스는 인플루언서 집계/표시에서 완전 제외
 * - INSTAGRAM + YOUTUBE + BLOG(=NAVER_BLOG 포함) 통합 리스트로 표시
 * - 추후 X/THREADS 확장 가능하도록 allowlist 기반으로 제어
 */

function isAllowedInfluencerPlatform(platform: string | null | undefined): boolean {
  const p = toUpper(platform);
  if (!p) return false;
  if (isNews(p)) return false;
  return INFLUENCER_PLATFORM_ALLOWLIST.has(p) || Array.from(INFLUENCER_PLATFORM_ALLOWLIST).some((k) => p === k || p.includes(k));
}

function sourceLabel(source: string | null | undefined): string {
  return platformLabelFromLib(source);
}

function formatNumberOrDash(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  try {
    return n.toLocaleString('ko-KR');
  } catch {
    return String(n);
  }
}

function formatDateShort(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    // YYYY-MM-DD
    return d.toISOString().slice(0, 10);
  } catch {
    return iso;
  }
}

function safeNum(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

function log1p(n: number): number {
  return Math.log(1 + Math.max(0, n));
}

function minMax(values: number[]): { min: number; max: number } {
  if (values.length === 0) return { min: 0, max: 0 };
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

function normalize(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  if (max <= min) return 50;
  return ((v - min) / (max - min)) * 100;
}

type ScoredInfluencer = InfluencerRankItem & {
  influenceScore: number; // 0~100 (normalized)
  _rawScore: number;
  _recentMentions: number;
  _engagementSum: number;
};

function computeInfluenceScores(items: InfluencerRankItem[]): ScoredInfluencer[] {
  if (!items.length) return [];

  const rawScores = items.map((i) => {
    const recentMentions = safeNum((i as any).recentMentions) || safeNum(i.postsCount);
    const activityScore = log1p(recentMentions);

    const followers = safeNum(i.followerCount);
    const reachScore = log1p(followers);

    const ev = Array.isArray((i as any).evidence) ? (i as any).evidence : [];
    let viewSum = 0;
    let likeSum = 0;
    let commentSum = 0;
    for (const e of ev) {
      viewSum += safeNum(e?.viewCount);
      likeSum += safeNum(e?.likeCount);
      commentSum += safeNum(e?.commentCount);
    }
    let engagementBase = viewSum + likeSum + commentSum;
    // Fallback: reach(7d) * recentMentions (approx)
    if (!engagementBase) {
      const avg = safeNum(i.reach?.d7) || safeNum(i.reach?.d3) || safeNum(i.reach?.d1);
      if (avg > 0) engagementBase = avg * recentMentions;
    }
    const engagementScore = log1p(engagementBase);

    const kwCount = Array.isArray((i as any).topKeywords) ? (i as any).topKeywords.length : 0;
    const diversityScore = Math.max(0, Math.min(1, kwCount / 5));

    const raw = 0.35 * activityScore + 0.30 * reachScore + 0.25 * engagementScore + 0.10 * diversityScore;
    return { raw, recentMentions, engagementBase };
  });

  const mm = minMax(rawScores.map((x) => x.raw));

  return items.map((i, idx) => {
    const r = rawScores[idx];
    const score = Math.round(Math.max(0, Math.min(100, normalize(r.raw, mm.min, mm.max))));
    return {
      ...i,
      influenceScore: score,
      _rawScore: r.raw,
      _recentMentions: r.recentMentions,
      _engagementSum: r.engagementBase,
    };
  });
}

type Props = {
  token: string;
};

export function InfluencersScreen({ token }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<InfluencerRankItem[]>([]);

  // Filters
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('platforms');
      const arr = raw
        ? raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : DEFAULT_INFLUENCER_PLATFORMS;
      // NEWS는 화면/집계에서 제외
      return arr.map(toUpper).filter((p) => p && !isNews(p));
    } catch {
      return DEFAULT_INFLUENCER_PLATFORMS;
    }
  });
  const [q, setQ] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });
  const [keywordFilter, setKeywordFilter] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('kw') || '';
    } catch {
      return '';
    }
  });
  const [limit, setLimit] = useState<number>(() => {
    try {
      const n = parseInt(new URLSearchParams(window.location.search).get('limit') || '100', 10);
      return Number.isFinite(n) ? Math.max(10, Math.min(200, n)) : 100;
    } catch {
      return 100;
    }
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<InfluencerDetailResponse | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // allowlist 기반: 확장 시 allowlist만 추가하면 됨
      const effectivePlatforms = (selectedPlatforms || [])
        .map(toUpper)
        .filter((p) => p && !isNews(p))
        .filter((p) => isAllowedInfluencerPlatform(p));

      const r = await getInfluencers(token, {
        limit,
        platforms: effectivePlatforms,
        baseDays: 7,
        compareDays: 60,
      });
      setItems(r.items || []);
    } catch (e: any) {
      setError(e?.message || '인플루언서 데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [token, selectedPlatforms, limit]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const openDetail = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setDetail(null);
      setDetailLoading(true);
      setError(null);
      try {
        const r = await getInfluencerDetail(token, id, { limit: 80 });
        setDetail(r);
      } catch (e: any) {
        setError(e?.message || '인플루언서 상세를 불러오지 못했습니다.');
      } finally {
        setDetailLoading(false);
      }
    },
    [token]
  );

  // URL sync (filters)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (selectedPlatforms.length) params.set('platforms', selectedPlatforms.join(','));
      else params.delete('platforms');
      if (q.trim()) params.set('q', q.trim());
      else params.delete('q');
      if (keywordFilter.trim()) params.set('kw', keywordFilter.trim());
      else params.delete('kw');
      params.set('limit', String(limit));
      const next = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState({}, '', next);
    } catch {
      // ignore
    }
  }, [selectedPlatforms, q, keywordFilter, limit]);

  const effectivePlatforms = useMemo(() => {
    return (selectedPlatforms || [])
      .map(toUpper)
      .filter((p) => p && !isNews(p))
      .filter((p) => isAllowedInfluencerPlatform(p));
  }, [selectedPlatforms]);

  const visibleInfluencers = useMemo(() => {
    const allow = new Set(effectivePlatforms);
    return (items || [])
      .filter((i) => isAllowedInfluencerPlatform(i.platform))
      .filter((i) => (allow.size ? allow.has(toUpper(i.platform)) : true));
  }, [items, effectivePlatforms]);

  const filteredInfluencers = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const kw = keywordFilter.trim().toLowerCase();
    return visibleInfluencers.filter((i) => {
      const name = String(i.displayName || i.handle || '').toLowerCase();
      const handle = String(i.handle || '').toLowerCase();
      if (qq && !name.includes(qq) && !handle.includes(qq)) return false;
      if (kw) {
        const k = Array.isArray((i as any).topKeywords) ? (i as any).topKeywords : [];
        const hit = k.some((x: any) => String(x || '').toLowerCase().includes(kw));
        if (!hit) return false;
      }
      return true;
    });
  }, [visibleInfluencers, q, keywordFilter]);

  const scoredInfluencers = useMemo(() => {
    const scored = computeInfluenceScores(filteredInfluencers);
    // 정렬: influenceScore desc, recentMentions desc
    return scored.sort((a, b) => {
      if (b.influenceScore !== a.influenceScore) return b.influenceScore - a.influenceScore;
      return b._recentMentions - a._recentMentions;
    });
  }, [filteredInfluencers]);

  const top3 = useMemo(() => scoredInfluencers.slice(0, 3), [scoredInfluencers]);

  const visibleDetailItems = useMemo(() => {
    const arr = detail?.items || [];
    return arr.filter((c) => isAllowedInfluencerPlatform(c.source));
  }, [detail]);

  const helpLines = useMemo(
    () => [
      '최근에 자주 언급되는 정도(활동/등장 빈도)',
      '조회/좋아요/댓글 같은 반응(가능한 경우)',
      '팔로워/구독자 같은 도달(가능한 경우)',
      '중복/광고/의미없는 단어는 자동 제외',
      '뉴스는 인플루언서에서 제외, 인스타/유튜브/블로그만 집계',
    ],
    []
  );

  if (selectedId) {
    const inf = detail?.influencer;
    const stats = detail?.stats;

    return (
      <div className="h-full w-full overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b bg-white flex items-center gap-3">
          <button
            onClick={() => {
              setSelectedId(null);
              setDetail(null);
              setError(null);
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-md border hover:bg-slate-50 text-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            목록
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              {inf?.avatarUrl ? (
                <img src={inf.avatarUrl} alt="avatar" className="w-9 h-9 rounded-full object-cover border" />
              ) : (
                <div className="w-9 h-9 rounded-full bg-slate-100 border flex items-center justify-center">
                  <Users className="w-4 h-4 text-slate-500" />
                </div>
              )}
              <div className="min-w-0">
                <div className="font-semibold truncate">{inf?.displayName || inf?.handle || '인플루언서'}</div>
                <div className="text-xs text-slate-500 truncate">
                  <span className="mr-2">{platformLabelFromLib(inf?.platform)}</span>
                  <span className="mr-2">{inf?.handle}</span>
                  {inf?.url ? (
                    <a
                      href={inf.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#0056b3] hover:text-[#004085]"
                    >
                      열기 <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 bg-white border-b">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-xs text-slate-500">팔로워/구독자</div>
              <div className="text-lg font-semibold">{formatNumberOrDash(inf?.followerCount)}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-xs text-slate-500">관련 게시물 수 (표시 기준)</div>
              <div className="text-lg font-semibold">{formatNumberOrDash(visibleDetailItems.length)}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-xs text-slate-500">평균 도달 (1d/3d/7d)</div>
              <div className="text-lg font-semibold">
                {formatNumberOrDash(stats?.reach?.d1)} / {formatNumberOrDash(stats?.reach?.d3)} / {formatNumberOrDash(stats?.reach?.d7)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-xs text-slate-500">산정 기준</div>
              <div className="text-xs text-slate-600 leading-5">{methodReachKorean}</div>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="text-sm font-semibold">콘텐츠 목록</div>
            <button
              onClick={() => selectedId && openDetail(selectedId)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-md border hover:bg-slate-50 text-sm"
              disabled={detailLoading}
            >
              <RefreshCw className={`w-4 h-4 ${detailLoading ? 'animate-spin' : ''}`} />
              새로고침
            </button>
          </div>

          {error ? <div className="mb-4 text-sm text-red-600">{error}</div> : null}

          {detailLoading && !detail ? <div className="text-sm text-slate-500">불러오는 중...</div> : null}

          {!detailLoading && detail && visibleDetailItems.length === 0 ? (
            <div className="text-sm text-slate-500">표시할 콘텐츠가 없습니다.</div>
          ) : null}

          {!detailLoading && detail && visibleDetailItems.length > 0 ? (
            <div className="overflow-x-auto bg-white border rounded-lg">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="text-left font-medium px-4 py-3 w-[110px]">날짜</th>
                    <th className="text-left font-medium px-4 py-3 w-[120px]">소스</th>
                    <th className="text-left font-medium px-4 py-3">제목</th>
                    <th className="text-right font-medium px-4 py-3 w-[140px]">조회수</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleDetailItems.map((c) => (
                    <tr key={c.id} className="border-t hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{formatDateShort(c.publishedAt)}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs bg-slate-100 text-slate-700">
                          {sourceLabel(c.source)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {c.url ? (
                          <a href={c.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                            {c.title}
                          </a>
                        ) : (
                          <span className="font-medium">{c.title}</span>
                        )}
                        {c.summary ? <div className="text-xs text-slate-500 mt-1 line-clamp-2">{c.summary}</div> : null}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 whitespace-nowrap">{formatNumberOrDash(c.viewCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const baseDays = 7;
  const compareDays = 60;

  const growthSummary = (i: ScoredInfluencer) => {
    const base = safeNum((i as any).recentMentions) || safeNum(i.postsCount);
    const comp = safeNum((i as any).compareMentions);
    if (base <= 0 && comp <= 0) return '—';
    if (comp <= 0 && base > 0) return `신규/급증 (최근 ${base}건)`;

    const baseRate = base / Math.max(1, baseDays);
    const compRate = comp / Math.max(1, compareDays);
    if (compRate <= 0) return `신규/급증 (최근 ${base}건)`;
    const pct = Math.round(((baseRate - compRate) / compRate) * 100);
    if (pct > 0) return `↑ ${pct}% (최근 ${base} / 이전 ${comp})`;
    if (pct < 0) return `↓ ${Math.abs(pct)}% (최근 ${base} / 이전 ${comp})`;
    return `→ (최근 ${base} / 이전 ${comp})`;
  };

  const handleOrIdLabel = (i: InfluencerRankItem) => {
    const p = toUpper(i.platform);
    const h = String(i.handle || '').trim();
    if (!h) return '—';
    if (p === 'INSTAGRAM' && !h.startsWith('@')) return `@${h}`;
    if (p === 'YOUTUBE') return h.length > 14 ? `${h.slice(0, 6)}…${h.slice(-6)}` : h;
    return h;
  };

  const metricMissingTag = (text: string) => (
    <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] border border-slate-200 bg-slate-50 text-slate-600">
      {text}
    </span>
  );

  return (
    <div className="h-full w-full overflow-hidden flex flex-col">
      <div className="px-6 py-4 border-b bg-white flex items-center justify-between gap-4">
        <div>
          <div className="text-lg font-semibold">통합 인플루언서</div>
          <div className="text-xs text-slate-500 mt-1">
            뉴스는 제외하고 <span className="font-semibold">인스타/유튜브/블로그</span>를 하나의 랭킹으로 집계합니다.
          </div>
        </div>

        <button
          onClick={loadList}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-md border hover:bg-slate-50 text-sm"
          disabled={loading}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          새로고침
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* 도움말 */}
        <div className="bg-white border border-[#e0e3e7] rounded-2xl p-4">
          <div className="text-sm font-semibold text-slate-800 mb-2">인플루언서 점수 산정 기준</div>
          <div className="space-y-1">
            {helpLines.map((t) => (
              <div key={t} className="text-sm text-slate-600 flex gap-2">
                <span className="text-slate-400">•</span>
                <span>{t}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 필터 */}
        <div className="bg-white border border-[#e0e3e7] rounded-2xl p-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-1">
              <div className="text-sm font-semibold text-slate-700 mb-2">플랫폼</div>
              <PlatformMultiSelect
                label="플랫폼 선택"
                options={PLATFORM_OPTIONS_12}
                selected={selectedPlatforms}
                onChange={(next) => setSelectedPlatforms(next.map(toUpper).filter((p) => p && !isNews(p)))}
                hideValues={['NAVER_NEWS']}
                totalCountOverride={12}
              />
            </div>

            <div>
              <div className="text-sm font-semibold text-slate-700 mb-2">검색</div>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
                placeholder="이름/핸들 검색"
              />
            </div>

            <div>
              <div className="text-sm font-semibold text-slate-700 mb-2">키워드 필터(옵션)</div>
              <input
                value={keywordFilter}
                onChange={(e) => setKeywordFilter(e.target.value)}
                className="w-full h-11 px-4 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0056b3]/30"
                placeholder="예: 레티놀, 선크림"
              />
              <div className="mt-2 text-xs text-slate-500">상위 키워드(topKeywords)에 포함된 인플루언서만 남깁니다.</div>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-3 flex-wrap">
            <div className="text-xs text-slate-500">
              정렬: <span className="font-semibold text-slate-700">점수</span> 내림차순 → <span className="font-semibold text-slate-700">최근 언급</span> 내림차순
            </div>
            <div className="ml-auto flex items-center gap-2">
              <label className="text-xs text-slate-600">limit</label>
              <input
                type="number"
                value={limit}
                onChange={(e) => setLimit(Math.max(10, Math.min(200, parseInt(e.target.value || '100', 10) || 100)))}
                className="w-24 h-9 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                min={10}
                max={200}
              />
              <button
                onClick={loadList}
                className="px-3 h-9 rounded-xl bg-[#0056b3] text-white text-sm font-semibold hover:bg-[#004085]"
                disabled={loading}
              >
                적용
              </button>
            </div>
          </div>
        </div>

        {error ? <div className="text-sm text-red-600">{error}</div> : null}

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="bg-white border border-[#e0e3e7] rounded-2xl p-4 animate-pulse">
                <div className="h-4 w-48 bg-slate-100 rounded" />
                <div className="h-3 w-64 bg-slate-100 rounded mt-3" />
                <div className="h-3 w-80 bg-slate-100 rounded mt-2" />
              </div>
            ))}
          </div>
        ) : null}

        {!loading && scoredInfluencers.length === 0 ? (
          <div className="bg-white border border-[#e0e3e7] rounded-2xl p-6">
            <div className="text-sm text-slate-700 font-semibold">표시할 인플루언서가 없습니다.</div>
            <div className="text-sm text-slate-500 mt-2">
              수집 데이터에 유튜브/블로그/인스타(프로필 URL) 콘텐츠가 있어야 집계됩니다.
            </div>
            <button
              onClick={loadList}
              className="mt-4 px-3 h-9 rounded-xl bg-white border border-slate-200 text-sm font-semibold hover:shadow-sm"
            >
              다시 시도
            </button>
          </div>
        ) : null}

        {!loading && scoredInfluencers.length > 0 ? (
          <div className="overflow-x-auto bg-white border border-[#e0e3e7] rounded-2xl">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left font-medium px-4 py-3 w-[70px]">순위</th>
                  <th className="text-left font-medium px-4 py-3 w-[260px]">인플루언서</th>
                  <th className="text-left font-medium px-4 py-3 w-[120px]">플랫폼</th>
                  <th className="text-left font-medium px-4 py-3 w-[180px]">핸들/ID</th>
                  <th className="text-right font-medium px-4 py-3 w-[120px]">점수</th>
                  <th className="text-right font-medium px-4 py-3 w-[140px]">최근 언급</th>
                  <th className="text-left font-medium px-4 py-3 w-[220px]">성장</th>
                  <th className="text-left font-medium px-4 py-3 w-[220px]">키워드</th>
                  <th className="text-left font-medium px-4 py-3">근거 콘텐츠</th>
                </tr>
              </thead>
              <tbody>
                {scoredInfluencers.map((i, idx) => {
                  const name = i.displayName || i.handle || '—';
                  const platform = platformLabelFromLib(i.platform);
                  const handleOrId = handleOrIdLabel(i);
                  const recentMentions = safeNum((i as any).recentMentions) || safeNum(i.postsCount);
                  const topKeywords = Array.isArray((i as any).topKeywords) ? (i as any).topKeywords.slice(0, 5) : [];
                  const evidence = Array.isArray((i as any).evidence) ? (i as any).evidence.slice(0, 5) : [];
                  const missingReach = i.followerCount === null || i.followerCount === undefined;
                  const missingEngagement = !(i as any)._engagementSum;
                  return (
                    <tr
                      key={i.id}
                      className="border-t hover:bg-slate-50 cursor-pointer align-top"
                      onClick={() => openDetail(i.id)}
                    >
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{idx + 1}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {i.avatarUrl ? (
                            <img src={i.avatarUrl} alt="avatar" className="w-8 h-8 rounded-full object-cover border" />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-slate-100 border flex items-center justify-center">
                              <Users className="w-4 h-4 text-slate-500" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{name}</div>
                            <div className="text-xs text-slate-500 truncate">
                              {i.trending ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] border border-blue-200 bg-blue-50 text-blue-700 mr-2">
                                  Trending
                                </span>
                              ) : null}
                              <span className="mr-2">{handleOrId}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-1 rounded-full text-xs border border-slate-200 bg-white">
                          {platform}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        <span className="font-medium">{handleOrId}</span>
                        {missingReach ? metricMissingTag('도달 데이터 없음') : null}
                        {missingEngagement ? metricMissingTag('반응 데이터 없음') : null}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span className="font-bold text-[#0056b3]">{i.influenceScore}</span>
                        <span className="text-slate-400 ml-1">/100</span>
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700 whitespace-nowrap">{formatNumberOrDash(recentMentions)}</td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{growthSummary(i)}</td>
                      <td className="px-4 py-3">
                        {topKeywords.length ? (
                          <div className="flex flex-wrap gap-1">
                            {topKeywords.slice(0, 5).map((k: string) => (
                              <span
                                key={`${i.id}-${k}`}
                                className="text-xs px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-700"
                              >
                                {k}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {evidence.length ? (
                          <div className="space-y-1">
                            {evidence.slice(0, 5).map((e: any, eIdx: number) => (
                              <div key={`${i.id}-${eIdx}`} className="text-xs text-slate-700">
                                <span className="text-slate-500 mr-2">[{platformShortLabel(e?.source)}]</span>
                                {e?.url ? (
                                  <a
                                    href={String(e.url)}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={(ev) => ev.stopPropagation()}
                                    className="hover:underline"
                                    title={String(e.title || '')}
                                  >
                                    {String(e.title || '링크').slice(0, 80)}
                                  </a>
                                ) : (
                                  <span>{String(e.title || '—')}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}
