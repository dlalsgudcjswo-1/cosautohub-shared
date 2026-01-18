import React from 'react';
import { AlertTriangle, TrendingDown, TrendingUp } from 'lucide-react';

type Status = 'good' | 'warning' | 'bad' | 'critical';

type Dimension = {
  name: string;
  score: number;
  status: Status;
  description?: string;
};

type Urgent = {
  dimension: string;
  message: string;
};

function statusMeta(status: Status) {
  if (status === 'good') {
    return { label: '양호', icon: TrendingUp, color: 'text-blue-600', bg: 'bg-blue-50', bar: 'bg-blue-600' } as const;
  }
  if (status === 'warning') {
    return { label: '주의', icon: TrendingUp, color: 'text-amber-600', bg: 'bg-amber-50', bar: 'bg-amber-600' } as const;
  }
  if (status === 'bad') {
    return { label: '취약', icon: TrendingDown, color: 'text-orange-600', bg: 'bg-orange-50', bar: 'bg-orange-600' } as const;
  }
  return { label: '위험', icon: TrendingDown, color: 'text-red-600', bg: 'bg-red-50', bar: 'bg-red-600' } as const;
}

export function ProblemScores({
  totalScore,
  dimensions,
  urgent,
}: {
  totalScore: number;
  dimensions: Dimension[];
  urgent: Urgent;
}) {
  const safeDims = Array.isArray(dimensions) ? dimensions.slice(0, 4) : [];

  while (safeDims.length < 4) {
    safeDims.push({
      name: '—',
      score: 0,
      status: 'critical',
      description: '데이터 부족',
    });
  }

  return (
    <section className="bg-white p-6 rounded-[28px] border border-[#e0e3e7] shadow-sm flex flex-col h-full">
      <div className="flex justify-between items-start mb-6">
        <div>
          <h3 className="text-lg font-bold text-[#1a1c1e] mb-1">수집 상태 점수</h3>
          <p className="text-sm text-slate-500">최근 수집 이력/수집량 기반 상태 진단입니다.</p>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-3xl font-bold text-[#1a1c1e]">{totalScore}</div>
          <div className="text-xs text-slate-500 mt-1">총점 / 100</div>
        </div>
      </div>

      <div className="space-y-5 flex-1">
        {safeDims.map((item, idx) => {
          const meta = statusMeta(item.status);
          const Icon = meta.icon;

          return (
            <div key={`${item.name}-${idx}`} className="space-y-2">
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <div className={`flex items-center justify-center w-8 h-8 rounded-xl ${meta.bg} ${meta.color}`}>
                    <Icon size={16} />
                  </div>
                  <div>
                    <span className="text-sm font-bold text-[#1a1c1e]">{item.name}</span>
                    {item.description && <div className="text-xs text-slate-500 mt-0.5">{item.description}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold px-2 py-1 rounded-full ${meta.bg} ${meta.color}`}>{meta.label}</span>
                  <span className="text-sm font-bold text-[#1a1c1e]">{item.score}</span>
                </div>
              </div>

              <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                <div className={`${meta.bar} h-full rounded-full transition-all duration-500`} style={{ width: `${Math.max(0, Math.min(100, item.score))}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 pt-5 border-t border-slate-100">
        <div className="flex items-start gap-3 p-4 rounded-2xl bg-slate-50">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-red-100 text-red-600 shrink-0">
            <AlertTriangle size={18} />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[#1a1c1e]">우선 점검: {urgent?.dimension || '—'}</h4>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">{urgent?.message || '데이터를 수집하면 진단 메시지가 표시됩니다.'}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
