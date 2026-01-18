import React from 'react';
import type { SalesDesignPlanResponse } from '../../lib/api';

type Props = {
  plan: SalesDesignPlanResponse['plan'];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
};

export function SalesDesignPlan({ plan, loading, error, onRetry }: Props) {
  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <div className="mb-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">매출 설계 (전환 개선 설계)</h3>
        <p className="text-gray-500">
          저장된 분석 결과를 바탕으로 바로 적용 가능한 전환 개선안을 정리합니다.
        </p>
      </div>

      {loading ? (
        <div className="text-center py-8">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#0056b3] mx-auto"></div>
          <p className="text-gray-500 mt-3">설계안을 생성하는 중...</p>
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
      ) : plan.length === 0 ? (
        <div className="text-center py-8">
          <p className="text-gray-500">아직 설계할 데이터가 부족합니다. 아이템/상세페이지/홍보 분석을 먼저 실행해보세요.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {plan.map((p, idx) => (
            <div key={`${p.page}-${p.section}-${idx}`} className="p-4 rounded-xl border border-gray-100 bg-gray-50">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-gray-900">{p.page}</div>
                <div className="text-xs text-gray-500">{p.section}</div>
              </div>

              {p.keywords?.length ? (
                <div className="flex flex-wrap gap-2 mt-3">
                  {p.keywords.map(k => (
                    <span key={k} className="px-2 py-1 bg-white border border-gray-200 rounded-full text-xs text-gray-700">
                      {k}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="mt-3 p-3 bg-white rounded-lg border border-gray-100 text-sm text-gray-900">{p.copy}</div>
              <p className="text-xs text-gray-500 mt-2">{p.why}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
