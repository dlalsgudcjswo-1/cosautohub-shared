import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, RefreshCw, XCircle } from 'lucide-react';
import type { PromoAnalysisResponse, PromoPlatform } from '../../lib/api';
import { analyzePromoPostById, getLatestPromoPostAnalysisById, getPromoAggregateAnalysis } from '../../lib/api';

type Props = {
  token: string;
  selectedId: string; // promoPostId or 'all'
  platformFilter: PromoPlatform;
  prefetched?: PromoAnalysisResponse;
  onAnalysis?: (postId: string, analysis: PromoAnalysisResponse) => void;
};

function splitParagraphs(text: string): string[] {
  return String(text || '')
    .split(/\n\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function severityStyle(sev: PromoAnalysisResponse['consistency']['severity']) {
  if (sev === 'green') {
    return {
      icon: CheckCircle2,
      border: 'border-green-200',
      bg: 'bg-green-50',
      title: '일관성 좋음',
      accent: 'text-green-700',
    };
  }
  if (sev === 'red') {
    return {
      icon: XCircle,
      border: 'border-red-200',
      bg: 'bg-red-50',
      title: '일관성 낮음',
      accent: 'text-red-700',
    };
  }
  return {
    icon: AlertTriangle,
    border: 'border-orange-200',
    bg: 'bg-orange-50',
    title: '일관성 주의',
    accent: 'text-orange-700',
  };
}

export function PromoAnalysis({ token, selectedId, platformFilter, prefetched, onAnalysis }: Props) {
  const [analysis, setAnalysis] = useState<PromoAnalysisResponse | null>(prefetched ?? null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // When switching selectedId, clear stale analysis unless a prefetched analysis is provided.
  useEffect(() => {
    if (prefetched) {
      setAnalysis(prefetched);
      return;
    }
    setAnalysis(null);
  }, [selectedId, prefetched]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      if (selectedId === 'all') {
        const r = await getPromoAggregateAnalysis(token, { platform: platformFilter });
        setAnalysis(r);
        return;
      }

      const latest = await getLatestPromoPostAnalysisById(token, selectedId);
      setAnalysis(latest.analysis || null);
    } catch (e: any) {
      setError(String(e?.message || '분석 결과를 불러오지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  }, [token, selectedId, platformFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const runAnalyze = useCallback(async () => {
    if (selectedId === 'all') return;
    setLoading(true);
    setError(null);
    try {
      const r = await analyzePromoPostById(token, selectedId);
      setAnalysis(r);
      onAnalysis?.(selectedId, r);
    } catch (e: any) {
      setError(String(e?.message || '분석에 실패했습니다.'));
    } finally {
      setLoading(false);
    }
  }, [token, selectedId, onAnalysis]);

  const title = useMemo(() => (selectedId === 'all' ? '통합 분석 리포트' : '개별 콘텐츠 분석 리포트'), [selectedId]);

  const subtitle = useMemo(() => {
    if (selectedId === 'all') {
      const label = platformFilter === 'all' ? '전체' : platformFilter.toUpperCase();
      return `범위: ${label} (추가 LLM 호출 없이 집계)`;
    }
    return '선택한 게시물 1개 기준 분석 결과입니다.';
  }, [selectedId, platformFilter]);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      alert('복사되었습니다.');
    } catch {
      alert('복사에 실패했습니다. 브라우저 권한을 확인하세요.');
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm h-full flex flex-col">
      <div className="p-6 border-b border-slate-200 shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-2xl font-bold">{title}</h3>
            <p className="text-slate-500 mt-2">{subtitle}</p>
            {error && <p className="text-red-600 mt-3 text-sm">{error}</p>}
          </div>

          {selectedId !== 'all' && (
            <button
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              onClick={runAnalyze}
              disabled={loading}
              title="같은 입력이면 캐시로 즉시 반환됩니다"
            >
              <RefreshCw size={16} />
              {loading ? '분석 중...' : analysis ? '재분석' : '분석 실행'}
            </button>
          )}
        </div>
      </div>

      <div className="p-6 space-y-6 overflow-y-auto grow">
        {loading && !analysis ? <div className="text-slate-500 text-sm">불러오는 중...</div> : null}

        {!loading && !analysis ? (
          <div className="p-6 border border-slate-200 rounded-xl bg-slate-50">
            <div className="font-semibold text-slate-800">분석 결과가 없습니다.</div>
            <div className="text-slate-600 text-sm mt-2">
              {selectedId === 'all'
                ? '등록된 게시물이 없거나, 아직 분석된 게시물이 없습니다.'
                : '우측 상단 “분석 실행”을 눌러 분석을 생성하세요.'}
            </div>
          </div>
        ) : null}

        {analysis ? (
          <>
            {/* 1) Emphasis */}
            <section className="space-y-3">
              <h4 className="text-lg font-bold">이 게시물이 강조하고 있는 것</h4>
              <div className="flex flex-wrap gap-2">
                {(analysis.emphasisTags || []).map((tag, index) => (
                  <span
                    key={`${tag}-${index}`}
                    className={`px-3 py-1 rounded-full text-sm font-semibold ${
                      index === 0 ? 'bg-[#0056b3] text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tag}
                  </span>
                ))}
              </div>
              {analysis.consistency?.snsCore ? (
                <p className="text-slate-600">
                  현재 홍보 콘텐츠의 핵심 포인트는 <span className="font-semibold">‘{analysis.consistency.snsCore}’</span> 입니다.
                </p>
              ) : (
                <p className="text-slate-600">핵심 포인트를 추출하지 못했습니다.</p>
              )}
            </section>

            {/* 2) Consistency */}
            <section className="space-y-3">
              <h4 className="text-lg font-bold">메시지 일관성 점검</h4>
              {(() => {
                const style = severityStyle(analysis.consistency.severity);
                const Icon = style.icon;
                return (
                  <div className={`p-4 border rounded-xl ${style.border} ${style.bg}`}>
                    <div className="flex items-start gap-3">
                      <Icon size={20} className={style.accent} />
                      <div className="flex-1">
                        <div className="font-bold text-slate-900">{style.title}</div>
                        <div className="text-sm text-slate-700 mt-2">
                          <span className="font-semibold">상세페이지 핵심:</span> {analysis.consistency.detailCore}
                          <span className="mx-2">|</span>
                          <span className="font-semibold">SNS 핵심:</span> {analysis.consistency.snsCore}
                        </div>
                        <div className="mt-3 space-y-2">
                          {splitParagraphs(analysis.consistency.description).map((p, idx) => (
                            <p key={idx} className="text-sm text-slate-700 leading-relaxed">
                              {p}
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </section>

            {/* 3) Recommend copy */}
            <section className="space-y-3">
              <h4 className="text-lg font-bold">추천 문구 (연결성 강화)</h4>

              <div className="p-4 border border-slate-200 rounded-xl bg-slate-50">
                <p className="text-sm font-semibold text-slate-800">한 줄 가이드</p>
                <p className="text-slate-700 mt-2">{analysis.recommend.guide}</p>
              </div>

              <div className="p-4 border border-slate-200 rounded-xl">
                <div className="flex justify-between items-start">
                  <p className="text-sm font-semibold text-slate-800">복사 문구</p>
                  <button
                    onClick={() => handleCopy(analysis.recommend.copy)}
                    className="flex items-center gap-1 text-sm font-semibold text-[#0056b3] hover:text-[#004085]"
                  >
                    <Copy size={16} />
                    복사
                  </button>
                </div>
                <p className="text-slate-700 mt-3 whitespace-pre-line">{analysis.recommend.copy}</p>

                {analysis.recommend.alternatives?.length ? (
                  <div className="mt-4 pt-4 border-t border-slate-200">
                    <p className="text-sm font-semibold text-slate-800">대안 문구</p>
                    <div className="mt-2 space-y-2">
                      {analysis.recommend.alternatives.map((a, idx) => (
                        <div key={idx} className="flex items-start justify-between gap-3">
                          <p className="text-slate-700 flex-1">{a}</p>
                          <button
                            onClick={() => handleCopy(a)}
                            className="flex items-center gap-1 text-xs font-semibold text-[#0056b3] hover:text-[#004085]"
                          >
                            <Copy size={14} />
                            복사
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Debug meta (small) */}
              <div className="text-xs text-slate-400">
                {analysis.meta?.inputHash} · {analysis.meta?.model} · {analysis.meta?.promptVersion}
                {analysis.scope === 'ALL' && analysis.meta?.postCount !== undefined ? (
                  <> · posts {analysis.meta.postCount} / analyzed {analysis.meta.analyzedCount}</>
                ) : null}
              </div>
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}
