import React, { useEffect, useMemo, useState } from 'react';
import { ItemForm } from './item/ItemForm';
import { ItemFeedback } from './item/ItemFeedback';
import {
  analyzeItem,
  getItemAnalysisById,
  getLatestItemAnalysis,
  listItemAnalysisHistory,
  type ItemAnalyzeRequest,
  type ItemAnalysisResponse,
  type ItemAnalysisHistoryPreview,
} from '../lib/api';

function formatKoreanDateTime(iso: string) {
  try {
    const d = new Date(iso);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}.${dd} ${hh}:${mi}`;
  } catch {
    return iso;
  }
}

export function ItemScreen({ token }: { token: string }) {
  const [form, setForm] = useState<ItemAnalyzeRequest>({
    productName: '히알루론산 장벽크림',
    category: '스킨케어',
    ingredientsOrFeaturesText: '',
    targetCustomer: '',
    imageUrls: [],
    images: [],
  });

  const [analysis, setAnalysis] = useState<ItemAnalysisResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<ItemAnalysisHistoryPreview[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);

  const canAnalyze = useMemo(() => {
    return Boolean(form.productName && form.productName.trim().length > 0);
  }, [form.productName]);

  const handleAnalyze = async () => {
    if (!canAnalyze || loading) return;
    setLoading(true);
    setError(null);
    try {
      const r = await analyzeItem(token, form);
      setAnalysis(r);
      // Refresh history so the latest analysis is available without a page refresh.
      try {
        const h = await listItemAnalysisHistory(token, 20);
        setHistory(h.items || []);
        const latest = await getLatestItemAnalysis(token);
        if (latest.item?.id) setSelectedHistoryId(latest.item.id);
      } catch {
        // ignore
      }
    } catch (e: any) {
      setError(e?.message ? String(e.message) : '분석에 실패했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // Load saved analyses (account-level persistence)
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setHistoryLoading(true);
      try {
        const h = await listItemAnalysisHistory(token, 20);
        if (cancelled) return;
        setHistory(h.items || []);

        const latest = await getLatestItemAnalysis(token);
        if (cancelled) return;
        if (latest.item?.result) {
          setAnalysis(latest.item.result);
          if (latest.item.input) {
            // Merge with defaults to keep optional fields stable
            const input = latest.item.input;
            setForm((prev) => ({
              ...prev,
              productName: typeof input.productName === 'string' ? input.productName : prev.productName,
              category:
                typeof input.category === 'string' && input.category.trim().length
                  ? input.category
                  : prev.category,
              ingredientsOrFeaturesText:
                typeof input.ingredientsOrFeaturesText === 'string' ? input.ingredientsOrFeaturesText : prev.ingredientsOrFeaturesText,
              targetCustomer: typeof input.targetCustomer === 'string' ? input.targetCustomer : prev.targetCustomer,
              imageUrls: Array.isArray(input.imageUrls) ? input.imageUrls : prev.imageUrls,
              // Saved history intentionally does not include base64 blobs.
              images: Array.isArray(input.images)
                ? (input.images as any[]).filter((x) => x && typeof x.dataBase64 === 'string' && x.dataBase64.length > 20)
                : [],
            }));
          }
          setSelectedHistoryId(latest.item.id);
        }
      } catch {
        // non-fatal; keep UI usable
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleSelectHistory = async (id: string) => {
    if (!id || id === selectedHistoryId) return;
    setSelectedHistoryId(id);
    setError(null);
    try {
      const r = await getItemAnalysisById(token, id);
      if (r.item?.result) setAnalysis(r.item.result);
      if (r.item?.input) {
        const input = r.item.input;
        setForm((prev) => ({
          ...prev,
          productName: typeof input.productName === 'string' ? input.productName : prev.productName,
          category:
            typeof input.category === 'string' && input.category.trim().length
              ? input.category
              : prev.category,
          ingredientsOrFeaturesText:
            typeof input.ingredientsOrFeaturesText === 'string' ? input.ingredientsOrFeaturesText : prev.ingredientsOrFeaturesText,
          targetCustomer: typeof input.targetCustomer === 'string' ? input.targetCustomer : prev.targetCustomer,
          imageUrls: Array.isArray(input.imageUrls) ? input.imageUrls : prev.imageUrls,
          // Saved history intentionally does not include base64 blobs.
          images: Array.isArray(input.images)
            ? (input.images as any[]).filter((x) => x && typeof x.dataBase64 === 'string' && x.dataBase64.length > 20)
            : [],
        }));
      }
    } catch (e: any) {
      setError(e?.message ? String(e.message) : '이전 분석을 불러오지 못했습니다.');
    }
  };

  const handleNewItem = () => {
    setSelectedHistoryId(null);
    setAnalysis(null);
    setError(null);
    setForm({
      productName: '',
      category: '스킨케어',
      ingredientsOrFeaturesText: '',
      targetCustomer: '',
      imageUrls: [],
      images: [],
    });
  };

  return (
    <div className="p-6 lg:p-10 w-full max-w-[1850px] mx-auto h-full flex flex-col">
      <header className="mb-6 shrink-0 flex justify-between items-end">
        <div>
           <h2 className="text-3xl font-bold text-[#1a1c1e]">아이템 분석</h2>
           <p className="text-slate-500 mt-2 text-lg">등록된 아이템의 마케팅 적합도를 분석합니다.</p>
        </div>
      </header>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 grow h-full overflow-hidden">
        {/* Left Column: Form */}
        <div className="h-full min-h-0 flex flex-col gap-4">
          {/* History / one-click reuse */}
          <section className="bg-white p-6 rounded-[28px] border border-slate-200 shadow-sm shrink-0">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-800">최근 분석</div>
                <div className="text-xs text-slate-400 mt-1">원클릭으로 불러오고, 조금만 수정해서 다시 분석하세요.</div>
              </div>
              <button
                onClick={handleNewItem}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50"
              >
                새 아이템
              </button>
            </div>

            {historyLoading ? (
              <div className="text-sm text-slate-400 mt-4">불러오는 중...</div>
            ) : history.length ? (
              <div className="mt-4 flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
                {history.map((h) => {
                  const active = h.id === selectedHistoryId;
                  return (
                    <button
                      key={h.id}
                      onClick={() => handleSelectHistory(h.id)}
                      className={`shrink-0 text-left px-4 py-3 rounded-2xl border transition-all min-w-[220px] ${
                        active
                          ? 'border-[#0056b3] bg-[#e3f2fd]'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-sm font-bold text-slate-900 truncate">{h.productName}</div>
                      <div className="text-xs text-slate-500 mt-1 flex items-center gap-2">
                        <span>{h.category || '—'}</span>
                        <span className="text-slate-300">•</span>
                        <span>{formatKoreanDateTime(h.createdAt)}</span>
                        {h.hasImages ? (
                          <>
                            <span className="text-slate-300">•</span>
                            <span>이미지 {h.imagesCount}</span>
                          </>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-sm text-slate-400 mt-4">아직 저장된 분석이 없습니다. 한번 분석해보세요.</div>
            )}
          </section>

          <div className="flex-1 min-h-0">
            <ItemForm value={form} onChange={setForm} onAnalyze={handleAnalyze} loading={loading} canAnalyze={canAnalyze} />
          </div>
        </div>

        {/* Right Column: Feedback */}
        <div className="h-full min-h-0">
          <ItemFeedback analysis={analysis} loading={loading} error={error} />
        </div>
      </div>
    </div>
  );
}
