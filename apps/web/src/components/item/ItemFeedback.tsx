import React from 'react';
import { motion } from 'motion/react';
import type { ItemAnalysisResponse, ItemAnalysisResponseV2 } from '../../lib/api';

interface ProgressItemProps {
  label: string;
  percentage: number;
}

function ProgressItem({ label, percentage }: ProgressItemProps) {
  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center text-sm font-bold text-slate-700">
        <span>{label}</span>
        <span className="text-[#0056b3]">{percentage}%</span>
      </div>
      <div className="h-4 w-full bg-slate-100 rounded-full overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${percentage}%` }}
          transition={{ duration: 0.9, ease: 'easeOut' }}
          className="h-full bg-gradient-to-r from-[#0056b3] to-[#3b82f6] rounded-full relative"
        >
          {/* Striped pattern overlay */}
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'linear-gradient(45deg,rgba(255,255,255,.15) 25%,transparent 25%,transparent 50%,rgba(255,255,255,.15) 50%,rgba(255,255,255,.15) 75%,transparent 75%,transparent)',
              backgroundSize: '1rem 1rem'
            }}
          />
        </motion.div>
      </div>
    </div>
  );
}

function highlightInText(full: string, highlight: string) {
  if (!full) return null;
  const h = (highlight || '').trim();
  if (!h) return <>{full}</>;
  const idx = full.indexOf(h);
  if (idx === -1) return <>{full}</>;
  const before = full.slice(0, idx);
  const after = full.slice(idx + h.length);
  return (
    <>
      {before}
      <span className="text-[#0056b3] font-bold">{h}</span>
      {after}
    </>
  );
}

function severityDotClass(severity: 'red' | 'yellow' | 'green') {
  if (severity === 'green') return 'bg-green-500';
  if (severity === 'yellow') return 'bg-amber-400';
  return 'bg-red-500';
}

type Props = {
  analysis: ItemAnalysisResponse | null;
  loading: boolean;
  error: string | null;
};

function isV2(a: ItemAnalysisResponse | null): a is ItemAnalysisResponseV2 {
  return Boolean(a && a.version === 'item_analysis.v2');
}

export function ItemFeedback({ analysis, loading, error }: Props) {
  const scores = analysis?.scores;
  const v2 = isV2(analysis) ? analysis : null;

  return (
    <section className="bg-white p-8 rounded-[28px] border border-slate-200 shadow-sm h-full flex flex-col overflow-hidden">
      <h3 className="text-2xl font-bold text-[#1a1c1e] mb-8">피드백</h3>

      <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar">
        <div className="space-y-10">
        {error && (
          <div className="p-4 rounded-2xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium">
            {error}
          </div>
        )}

        {/* Progress Bars */}
        <div className="space-y-6">
          <ProgressItem label="USP 명확도" percentage={scores?.uspClarity ?? 0} />
          <ProgressItem label="상세페이지 흐름" percentage={scores?.detailPageFlow ?? 0} />
          <ProgressItem label="홍보 톤 일치도" percentage={scores?.promoToneMatch ?? 0} />
        </div>

        <div className="w-full h-px bg-slate-100" />

        {/* Expected USP */}
        <div className="space-y-3">
          <h4 className="text-lg font-bold text-slate-900">예상 USP</h4>
          <div className="p-4 bg-[#f0f9ff] rounded-2xl border border-[#0056b3]/20">
            <p className="text-slate-700 font-medium leading-relaxed">
              {analysis ? (
                <>
                  &quot;{highlightInText(analysis.expectedUsp.full, analysis.expectedUsp.highlight)}&quot;
                </>
              ) : (
                <span className="text-slate-400">분석 결과가 여기에 표시됩니다.</span>
              )}
            </p>
          </div>
        </div>

        {/* USP Framework (A/B/C/D) */}
        {v2 ? (
          <div className="space-y-4">
            <h4 className="text-lg font-bold text-slate-900">USP 구조</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50">
                <div className="text-xs font-bold text-slate-500">A. 타겟</div>
                <div className="text-slate-800 font-medium mt-1 leading-relaxed">{v2.uspFramework.target}</div>
              </div>
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50">
                <div className="text-xs font-bold text-slate-500">B. 문제</div>
                <div className="text-slate-800 font-medium mt-1 leading-relaxed">{v2.uspFramework.problem}</div>
              </div>
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50">
                <div className="text-xs font-bold text-slate-500">C. 해결</div>
                <div className="text-slate-800 font-medium mt-1 leading-relaxed">{v2.uspFramework.solution}</div>
              </div>
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50">
                <div className="text-xs font-bold text-slate-500">D. 근거</div>
                <div className="text-slate-800 font-medium mt-1 leading-relaxed">{v2.uspFramework.proof}</div>
              </div>
            </div>
          </div>
        ) : null}

        {/* USP Variants */}
        {v2?.uspVariants?.length ? (
          <div className="space-y-4">
            <h4 className="text-lg font-bold text-slate-900">USP 변주</h4>
            <div className="space-y-3">
              {v2.uspVariants.map((u, idx) => (
                <div key={idx} className="p-4 rounded-2xl border border-slate-200 bg-white">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-bold px-2 py-1 rounded-full bg-slate-100 text-slate-600">
                      {u.angle}
                    </span>
                    <span className="text-xs text-slate-400">옵션 {idx + 1}</span>
                  </div>
                  <div className="text-slate-700 font-medium leading-relaxed">{highlightInText(u.full, u.highlight)}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Detail Page Flow */}
        {v2?.detailPageFlow?.length ? (
          <div className="space-y-4">
            <h4 className="text-lg font-bold text-slate-900">상세페이지 흐름 추천</h4>
            <div className="space-y-2 text-slate-700">
              {v2.detailPageFlow.map((s, i) => (
                <div key={i} className="flex gap-3 items-start">
                  <div className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-xs font-bold shrink-0">
                    {i + 1}
                  </div>
                  <p className="leading-relaxed">{s}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Promo Tone Guide */}
        {v2?.promoTone ? (
          <div className="space-y-4">
            <h4 className="text-lg font-bold text-slate-900">홍보 톤 가이드</h4>

            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-500">추천 톤</span>
                <span className="text-xs font-bold px-2 py-1 rounded-full bg-[#e3f2fd] text-[#0056b3]">
                  {v2.promoTone.recommendedTone}
                </span>
              </div>
              <p className="text-slate-700 mt-2 leading-relaxed">{v2.promoTone.reason}</p>

              {v2.promoTone.keywords?.length ? (
                <div className="flex flex-wrap gap-2 mt-3">
                  {v2.promoTone.keywords.map((k, idx) => (
                    <span key={idx} className="text-xs px-2 py-1 rounded-full bg-white border border-slate-200 text-slate-600">
                      {k}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {v2.promoTone.sampleCopies?.length ? (
              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700">샘플 카피</div>
                <div className="space-y-2">
                  {v2.promoTone.sampleCopies.map((c, i) => (
                    <div key={i} className="p-3 rounded-xl border border-slate-200 bg-white text-slate-700">
                      {c}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700">Do</div>
                <div className="space-y-2 text-slate-700">
                  {v2.promoTone.do?.map((d, i) => (
                    <div key={i} className="flex gap-3 items-start">
                      <div className="w-1.5 h-1.5 rounded-full bg-green-500 mt-2 shrink-0" />
                      <p className="leading-relaxed">{d}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-700">Don't</div>
                <div className="space-y-2 text-slate-700">
                  {v2.promoTone.dont?.map((d, i) => (
                    <div key={i} className="flex gap-3 items-start">
                      <div className="w-1.5 h-1.5 rounded-full bg-red-500 mt-2 shrink-0" />
                      <p className="leading-relaxed">{d}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Image Insights */}
        {v2?.imageInsights ? (
          <div className="space-y-4">
            <h4 className="text-lg font-bold text-slate-900">이미지 인사이트</h4>
            <div className="p-4 rounded-2xl border border-slate-200 bg-white">
              <div className="text-slate-700 font-medium leading-relaxed">{v2.imageInsights.summary}</div>
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-sm font-bold text-slate-700">읽힌 텍스트</div>
                  <div className="space-y-1 text-slate-600">
                    {v2.imageInsights.detectedText?.length ? (
                      v2.imageInsights.detectedText.map((t, i) => (
                        <div key={i} className="flex gap-3 items-start">
                          <div className="w-1.5 h-1.5 rounded-full bg-slate-300 mt-2 shrink-0" />
                          <p className="leading-relaxed">{t}</p>
                        </div>
                      ))
                    ) : (
                      <div className="text-sm text-slate-400">(이미지에서 텍스트를 확실히 읽지 못했습니다)</div>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="text-sm font-bold text-slate-700">배지/표기</div>
                  <div className="flex flex-wrap gap-2">
                    {v2.imageInsights.detectedBadges?.length ? (
                      v2.imageInsights.detectedBadges.map((b, i) => (
                        <span key={i} className="text-xs px-2 py-1 rounded-full bg-slate-100 text-slate-600">
                          {b}
                        </span>
                      ))
                    ) : (
                      <span className="text-sm text-slate-400">(확실한 배지 표기가 없습니다)</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 mt-2">
                    패키지 톤: {v2.imageInsights.packagingTone} · 신뢰도: {v2.imageInsights.confidence}%
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Analysis */}
        <div className="space-y-4">
          <h4 className="text-lg font-bold text-slate-900">분석</h4>
          <div className="space-y-3 text-slate-600">
            {analysis?.analysisBullets?.length ? (
              analysis.analysisBullets.map((b, idx) => (
                <div key={idx} className="flex gap-3 items-start">
                  <div className={`w-1.5 h-1.5 rounded-full ${severityDotClass(b.severity)} mt-2 shrink-0`} />
                  <p className="leading-relaxed">{b.text}</p>
                </div>
              ))
            ) : loading ? (
              <div className="text-sm text-slate-400">분석 중...</div>
            ) : (
              <div className="text-sm text-slate-400">분석을 실행하면 포인트가 표시됩니다.</div>
            )}
          </div>
        </div>

        {/* Next Questions (optional UI - helps fill missing info) */}
        {analysis?.nextQuestions?.length ? (
          <div className="space-y-4">
            <h4 className="text-lg font-bold text-slate-900">추가 질문</h4>
            <div className="space-y-2 text-slate-600">
              {analysis.nextQuestions.map((q, i) => (
                <div key={i} className="flex gap-3 items-start">
                  <div className="w-1.5 h-1.5 rounded-full bg-slate-300 mt-2 shrink-0" />
                  <p className="leading-relaxed">{q}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        </div>
      </div>

      {/* Decorative bot element */}
      <div className="pt-8 flex items-center gap-3 opacity-50">
        <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-xs font-bold text-slate-500">
          AI
        </div>
        <span className="text-xs text-slate-400">
          {analysis?.meta?.model ? `Model: ${analysis.meta.model}` : 'Analysis generated by Beauty Next Engine'}
        </span>
      </div>
    </section>
  );
}
