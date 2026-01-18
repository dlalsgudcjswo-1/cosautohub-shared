import React, { useMemo, useState } from 'react';
import { DetailInput } from './detail/DetailInput';
import { DetailFeedback } from './detail/DetailFeedback';
import { analyzeDetailPage, type DetailAnalyzeRequest, type DetailAnalysisResponse } from '../lib/api';

export function DetailScreen({ token }: { token: string }) {
  const [form, setForm] = useState<DetailAnalyzeRequest>({
    text: '',
    imageUrls: [],
    images: [],
  });

  const [analysis, setAnalysis] = useState<DetailAnalysisResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const canAnalyze = useMemo(() => {
    return Boolean((form.text && form.text.trim().length > 0) || (form.images && form.images.length > 0));
  }, [form.text, form.images]);

  const handleAnalyze = async () => {
    if (!canAnalyze || loading) return;
    setLoading(true);
    setError(null);
    try {
      const r = await analyzeDetailPage(token, form);
      setAnalysis(r);
    } catch (e: any) {
      setError(e?.message ? String(e.message) : '분석에 실패했습니다.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 lg:p-10 w-full max-w-[1850px] mx-auto h-full flex flex-col">
      <header className="mb-6 shrink-0 flex justify-between items-end">
        <div>
           <h2 className="text-3xl font-bold text-[#1a1c1e]">상세페이지 분석</h2>
           <p className="text-slate-500 mt-2 text-lg">고객을 설득하는 상세페이지인지 점검해보세요.</p>
        </div>
      </header>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 grow h-full overflow-hidden">
        {/* Left Column: Input */}
        <div className="h-full min-h-0">
          <DetailInput value={form} onChange={setForm} onAnalyze={handleAnalyze} loading={loading} canAnalyze={canAnalyze} />
        </div>

        {/* Right Column: Feedback */}
        <div className="h-full min-h-0">
          <DetailFeedback analysis={analysis} loading={loading} error={error} />
        </div>
      </div>
    </div>
  );
}
