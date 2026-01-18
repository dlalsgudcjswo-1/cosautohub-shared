import React, { useMemo, useState } from 'react';
import { Check, ArrowRight, Sparkles } from 'lucide-react';
import { ActionDetail, ActionDetailModal } from './home/ActionDetailModal';

interface ActionCardProps {
  number: number;
  title: string;
  subTitle: string;
  isDone?: boolean;
  onDetailClick: () => void;
}

function ActionCard({ number, title, subTitle, isDone, onDetailClick }: ActionCardProps) {
  const [checked, setChecked] = useState(isDone || false);

  return (
    <div
      className={`relative flex flex-col p-6 rounded-[28px] transition-all duration-300 h-full group overflow-hidden ${
        checked
          ? 'bg-surface-variant/30 bg-[#eef2f6] border border-transparent'
          : 'bg-white shadow-sm border border-[#e0e3e7] hover:shadow-md hover:border-[#c4c7cc] hover:-translate-y-1'
      }`}
    >
      <div className="flex justify-between items-start mb-4">
        <div
          className={`flex items-center justify-center w-10 h-10 rounded-2xl font-bold text-lg transition-colors ${
            checked ? 'bg-[#d3e3fd] text-[#041e49]' : 'bg-[#c2e7ff] text-[#001d35]'
          }`}
        >
          {number}
        </div>

        <label className="relative flex items-center justify-center w-10 h-10 rounded-full cursor-pointer hover:bg-slate-100 transition-colors">
          <input
            type="checkbox"
            className="peer appearance-none w-full h-full absolute inset-0 cursor-pointer"
            checked={checked}
            onChange={() => setChecked(!checked)}
          />
          <div
            className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${
              checked ? 'bg-[#0056b3] border-[#0056b3]' : 'border-slate-400 peer-hover:border-[#0056b3]'
            }`}
          >
            {checked && <Check size={14} className="text-white" strokeWidth={3} />}
          </div>
        </label>
      </div>

      <div className="flex-1">
        <h3
          className={`text-lg font-bold leading-snug mb-2 whitespace-pre-line transition-colors ${
            checked ? 'text-slate-500' : 'text-[#1a1c1e]'
          }`}
        >
          {title}
        </h3>
        <p className={`text-sm leading-relaxed ${checked ? 'text-slate-400' : 'text-slate-500'}`}>{subTitle}</p>
      </div>

      <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
        <button
          onClick={onDetailClick}
          className={`flex items-center gap-2 text-sm font-bold transition-colors ${
            checked ? 'text-slate-400 cursor-not-allowed' : 'text-[#0056b3] hover:text-[#004085]'
          }`}
          disabled={checked}
        >
          진단 리포트 보기 <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function KeyActions({ actions }: { actions: ActionDetail[] }) {
  const [selectedAction, setSelectedAction] = useState<ActionDetail | null>(null);

  const top3 = useMemo(() => {
    const arr = Array.isArray(actions) ? actions.slice(0, 3) : [];
    // Fill placeholders if needed to keep layout stable
    while (arr.length < 3) {
      arr.push({
        id: 1000 + arr.length,
        title: '데이터가 준비되면\n핵심 액션이 표시됩니다',
        reason: {
          stat: '데이터 부족',
          description: '수집을 실행하거나 잠시 후 다시 시도하세요.',
        },
        impact: '—',
        guides: ['트렌드/수집 설정에서 수집을 실행하세요.'],
      });
    }
    return arr;
  }, [actions]);

  return (
    <>
      <section className="bg-[#f8f9fa] p-4 rounded-[28px]">
        <div className="flex items-center gap-3 mb-6 px-2">
          <div className="bg-[#c2e7ff] p-2 rounded-xl text-[#001d35]">
            <Sparkles size={20} fill="currentColor" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-[#1a1c1e]">이번 주 핵심 액션</h3>
            <p className="text-sm text-slate-500">현재 데이터 수집 상태 기반 추천 작업입니다.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {top3.map((a, idx) => (
            <ActionCard
              key={a.id}
              number={idx + 1}
              title={a.title}
              subTitle={a.impact}
              onDetailClick={() => setSelectedAction(a)}
            />
          ))}
        </div>
      </section>

      <ActionDetailModal isOpen={!!selectedAction} onClose={() => setSelectedAction(null)} action={selectedAction} />
    </>
  );
}
