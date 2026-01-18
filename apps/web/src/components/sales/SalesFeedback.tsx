import React, { useMemo, useState } from 'react';
import { BarChart3, Lightbulb, Copy, Check } from 'lucide-react';
import type { SalesDesignPlanResponse } from '../../lib/api';

type Props = {
  plan: SalesDesignPlanResponse | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
};

export function SalesFeedback({ plan, loading, error, onRetry }: Props) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const suggestions = useMemo(() => {
    if (!plan?.plan?.length) return [];
    return plan.plan.slice(0, 2);
  }, [plan]);

  const doCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <div className="flex items-center gap-2 mb-6">
        <BarChart3 className="w-5 h-5 text-[#0056b3]" />
        <h3 className="text-lg font-semibold text-gray-900">AI 진단 피드백</h3>
      </div>

      {loading ? (
        <div className="text-center py-8">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#0056b3] mx-auto"></div>
          <p className="text-gray-500 mt-3">피드백을 준비하는 중...</p>
        </div>
      ) : error ? (
        <div className="text-center py-8">
          <p className="text-red-600 mb-4">{error}</p>
          {onRetry && (
            <button
              onClick={onRetry}
              className="px-4 py-2 bg-[#0056b3] text-white rounded-lg hover:bg-[#004494]"
            >
              다시 시도
            </button>
          )}
        </div>
      ) : !plan ? (
        <div className="text-center py-8">
          <p className="text-gray-500">아직 피드백을 만들 데이터가 없습니다. 아이템/상세페이지/홍보 분석을 먼저 실행해보세요.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Diagnosis */}
          <div className="bg-amber-50 border border-amber-100 rounded-xl p-5">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 bg-amber-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <BarChart3 className="w-4 h-4 text-amber-600" />
              </div>
              <div>
                <h4 className="font-semibold text-gray-900 mb-2">지금은 “퍼널 숫자”보다 “수정 포인트”가 중요해요</h4>
                <p className="text-sm text-gray-700 mb-4">
                  외부 채널은 방문→장바구니→구매 같은 단계별 추적이 어렵습니다. 대신, 현재 저장된 분석 결과를
                  기반으로 전환에 직접 영향을 주는 페이지/섹션/키워드를 먼저 고치는 방식이 가장 빠릅니다.
                </p>

                {suggestions.length ? (
                  <div className="space-y-3">
                    {suggestions.map((s, idx) => (
                      <div key={`${s.page}-${idx}`} className="text-sm text-gray-700">
                        <span className="font-semibold text-gray-900">{idx + 1}. {s.page} · {s.section}</span>
                        <div className="text-xs text-gray-600 mt-1">{s.why}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-gray-600">추천 설계 항목이 비어 있습니다.</p>
                )}
              </div>
            </div>
          </div>

          {/* Solution */}
          <div className="bg-blue-50 border border-blue-100 rounded-xl p-5">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <Lightbulb className="w-4 h-4 text-blue-600" />
              </div>
              <div className="flex-1">
                <h4 className="font-semibold text-gray-900 mb-2">해결 대안</h4>
                <p className="text-sm text-gray-700 mb-4">
                  아래 카피를 상세페이지 상단(첫 화면) 또는 광고/인스타 첫 2줄에 바로 붙여넣어 테스트해보세요.
                </p>

                <div className="space-y-3">
                  <div className="bg-white rounded-xl border border-blue-100 p-4">
                    <p className="text-xs text-gray-500 mb-2">추천 카피 (우선 적용)</p>
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium text-gray-900">{plan.recommendedCopy.top}</p>
                      <button
                        onClick={() => doCopy('top', plan.recommendedCopy.top)}
                        className="flex items-center gap-1 text-sm text-[#0056b3] hover:text-[#004494]"
                      >
                        {copiedKey === 'top' ? (
                          <>
                            <Check className="w-4 h-4" /> 복사됨
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" /> 복사
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="bg-white rounded-xl border border-blue-100 p-4">
                    <p className="text-xs text-gray-500 mb-2">대안 카피</p>
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium text-gray-900">{plan.recommendedCopy.alt}</p>
                      <button
                        onClick={() => doCopy('alt', plan.recommendedCopy.alt)}
                        className="flex items-center gap-1 text-sm text-[#0056b3] hover:text-[#004494]"
                      >
                        {copiedKey === 'alt' ? (
                          <>
                            <Check className="w-4 h-4" /> 복사됨
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" /> 복사
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
