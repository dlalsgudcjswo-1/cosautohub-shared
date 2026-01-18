import React, { useState } from 'react';
import {
  Lightbulb,
  AlertCircle,
  Copy,
  CheckCircle2,
  MessageSquareQuote,
  Image as ImageIcon,
} from 'lucide-react';
import type { DetailAnalysisResponse } from '../../lib/api';

type Props = {
  analysis: DetailAnalysisResponse | null;
  loading: boolean;
  error: string | null;
};

function sevTone(sev: 'red' | 'yellow' | 'green') {
  if (sev === 'green') {
    return {
      bg: 'bg-green-50',
      border: 'border-green-100',
      title: 'text-green-900',
      desc: 'text-green-700/80',
      iconBg: 'bg-green-600',
      iconFg: 'text-white',
      iconSoftBg: 'bg-green-100',
      iconSoftFg: 'text-green-600',
    };
  }
  if (sev === 'yellow') {
    return {
      bg: 'bg-amber-50',
      border: 'border-amber-100',
      title: 'text-amber-900',
      desc: 'text-amber-700/80',
      iconBg: 'bg-amber-500',
      iconFg: 'text-white',
      iconSoftBg: 'bg-amber-100',
      iconSoftFg: 'text-amber-600',
    };
  }
  return {
    bg: 'bg-red-50',
    border: 'border-red-100',
    title: 'text-red-900',
    desc: 'text-red-700/80',
    iconBg: 'bg-red-500',
    iconFg: 'text-white',
    iconSoftBg: 'bg-red-100',
    iconSoftFg: 'text-red-600',
  };
}

export function DetailFeedback({ analysis, loading, error }: Props) {
  const [copiedText, setCopiedText] = useState<string | null>(null);

  const copyToClipboard = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      setTimeout(() => setCopiedText(null), 1200);
    } catch {
      // ignore
    }
  };

  const copy = analysis?.copy;
  const image = analysis?.image;

  const problemSev = copy?.problem?.severity || 'red';
  const imgSev = image?.severity || 'green';
  const problemTone = sevTone(problemSev);
  const imageTone = sevTone(imgSev);

  const example = copy?.solution?.example || '';
  const alternatives = copy?.solution?.alternatives || [];

  const showEmpty = !loading && !analysis && !error;

  return (
    <section className="bg-white p-8 rounded-[28px] border border-slate-200 shadow-sm h-full flex flex-col overflow-hidden min-w-0">
      <h3 className="text-2xl font-bold text-[#1a1c1e] mb-8 flex items-center gap-2">
        AI 분석 리포트
        <span className="text-xs font-medium bg-blue-50 text-[#0056b3] px-2 py-1 rounded-lg">Beta</span>
      </h3>

      <div className="space-y-8 overflow-y-auto custom-scrollbar pr-2 pb-4">
        {error ? (
          <div className="p-4 rounded-2xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium">{error}</div>
        ) : null}

        {showEmpty ? (
          <div className="text-slate-400 text-sm">분석을 실행하면 리포트가 표시됩니다.</div>
        ) : null}

        {/* Section 1: Text Analysis */}
        <div className="space-y-4">
          <h4 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <MessageSquareQuote className="text-slate-400" size={20} />
            문구 설득력 분석
          </h4>

          {/* Problem Card */}
          <div className={`${problemTone.bg} p-6 rounded-2xl border ${problemTone.border} flex gap-4`}>
            <div className="shrink-0 mt-1">
              <div className={`w-8 h-8 rounded-full bg-white flex items-center justify-center shadow-sm ${problemTone.iconSoftFg}`}
              >
                <AlertCircle size={18} />
              </div>
            </div>
            <div>
              <h5 className={`font-bold ${problemTone.title} mb-1`}>{copy?.problem?.title || '—'}</h5>
              <p className={`${problemTone.desc} text-sm leading-relaxed`}>{copy?.problem?.description || (loading ? '분석 중...' : '')}</p>
            </div>
          </div>

          {/* Solution Card */}
          <div className="bg-blue-50 p-6 rounded-2xl border border-blue-100 relative overflow-hidden group">
            <div className="absolute top-0 right-0 p-3 opacity-10">
              <Lightbulb size={100} className="text-[#0056b3]" />
            </div>

            <div className="flex gap-4 relative z-10">
              <div className="shrink-0 mt-1">
                <div className="w-8 h-8 rounded-full bg-[#0056b3] flex items-center justify-center text-white shadow-sm shadow-blue-200">
                  <Lightbulb size={16} fill="currentColor" />
                </div>
              </div>

              <div className="flex-1">
                <h5 className="font-bold text-[#0056b3] mb-2">{copy?.solution?.title || '이렇게 바꿔보세요!'}</h5>
                <p className="text-slate-700 text-sm mb-4 leading-relaxed">{copy?.solution?.description || ''}</p>

                {/* Example */}
                <div className="bg-white rounded-xl border border-blue-100 p-4 shadow-sm flex items-center justify-between gap-4">
                  <p className="text-slate-800 font-medium leading-relaxed">{example ? `"${example}"` : loading ? '분석 중...' : '—'}</p>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(example)}
                    disabled={!example}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-500 hover:text-[#0056b3] rounded-lg text-xs font-bold transition-all border border-slate-200 hover:border-blue-200 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {copiedText === example ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                    {copiedText === example ? '복사됨' : '복사'}
                  </button>
                </div>

                {/* Alternatives (optional) */}
                {alternatives.length ? (
                  <div className="mt-3 space-y-2">
                    <div className="text-xs font-bold text-slate-600">다른 예시</div>
                    <div className="space-y-2">
                      {alternatives.map((t, i) => (
                        <div key={i} className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3">
                          <div className="text-sm text-slate-700 leading-relaxed">{`"${t}"`}</div>
                          <button
                            type="button"
                            onClick={() => copyToClipboard(t)}
                            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-500 hover:text-[#0056b3] rounded-lg text-xs font-bold transition-all border border-slate-200 hover:border-blue-200"
                          >
                            {copiedText === t ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                            {copiedText === t ? '복사됨' : '복사'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <div className="h-px bg-slate-100 w-full" />

        {/* Section 2: Image Analysis */}
        <div className="space-y-4">
          <h4 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <ImageIcon className="text-slate-400" size={20} />
            이미지 무드 진단
          </h4>

          <div className={`${imageTone.bg} p-6 rounded-2xl border ${imageTone.border} flex items-start gap-4`}>
            <div className={`w-12 h-12 rounded-full ${imageTone.iconSoftBg} flex items-center justify-center ${imageTone.iconSoftFg} shrink-0`}>
              <CheckCircle2 size={24} />
            </div>
            <div className="flex-1">
              <h5 className={`font-bold ${imageTone.title} mb-1`}>{image?.title || (loading ? '분석 중...' : '—')}</h5>
              <p className={`${imageTone.desc} text-sm leading-relaxed`}>{image?.description || ''}</p>

              {image?.moodTags?.length ? (
                <div className="flex flex-wrap gap-2 mt-3">
                  {image.moodTags.map((t, i) => (
                    <span key={i} className="text-xs px-2 py-1 rounded-full bg-white border border-slate-200 text-slate-600">
                      {t}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Next questions (optional) */}
        {analysis?.nextQuestions?.length ? (
          <div className="space-y-3">
            <div className="text-sm font-bold text-slate-800">추가로 확인하면 좋은 것</div>
            <ul className="space-y-2 list-disc pl-5 text-slate-600 text-sm">
              {analysis.nextQuestions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
