import React, { useMemo, useRef, useState } from 'react';
import { Upload, X, Image as ImageIcon, ChevronDown, Check } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { ItemAnalyzeRequest, ItemImageInput } from '../../lib/api';

type Props = {
  value: ItemAnalyzeRequest;
  onChange: (next: ItemAnalyzeRequest) => void;
  onAnalyze: () => void;
  loading: boolean;
  canAnalyze: boolean;
};

export function ItemForm({ value, onChange, onAnalyze, loading, canAnalyze }: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const MAX_IMAGES = 6;
  const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3MB
  const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

  const categories = ['스킨케어', '선케어', '색조', '약국템'];
  const selectedCategory = value.category || '스킨케어';

  const disabledReason = useMemo(() => {
    if (loading) return '분석 중...';
    if (!canAnalyze) return '제품명을 입력하세요';
    return null;
  }, [canAnalyze, loading]);

  const images: ItemImageInput[] = Array.isArray(value.images) ? value.images : [];

  async function fileToImageInput(file: File): Promise<ItemImageInput> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'));
      reader.readAsDataURL(file);
    });
    const m = dataUrl.match(/^data:(.+?);base64,(.*)$/);
    if (!m) throw new Error('지원하지 않는 이미지 형식입니다.');
    const mimeType = m[1];
    const dataBase64 = m[2];
    return { mimeType, dataBase64, name: file.name };
  }

  async function handleAddFiles(list: FileList | File[]) {
    setUploadError(null);
    const files = Array.from(list || []);
    if (!files.length) return;

    const remaining = Math.max(0, MAX_IMAGES - images.length);
    if (remaining <= 0) {
      setUploadError(`이미지는 최대 ${MAX_IMAGES}장까지 업로드할 수 있습니다.`);
      return;
    }

    const selected = files.slice(0, remaining);
    const next: ItemImageInput[] = [];

    for (const f of selected) {
      if (!ALLOWED_MIME.has(f.type)) {
        setUploadError('JPG/PNG/WEBP 이미지만 업로드할 수 있습니다.');
        continue;
      }
      if (f.size > MAX_IMAGE_BYTES) {
        setUploadError(`이미지 1장은 최대 3MB까지 업로드할 수 있습니다. (${f.name})`);
        continue;
      }
      try {
        next.push(await fileToImageInput(f));
      } catch (e: any) {
        setUploadError(e?.message ? String(e.message) : '이미지 업로드에 실패했습니다.');
      }
    }

    if (next.length) {
      onChange({ ...value, images: [...images, ...next] });
    }
  }

  function handleRemoveImage(idx: number) {
    const next = images.filter((_, i) => i !== idx);
    onChange({ ...value, images: next });
  }

  function openFilePicker() {
    fileInputRef.current?.click();
  }

  return (
    <section className="bg-white p-8 rounded-[28px] border border-slate-200 shadow-sm h-full flex flex-col">
      <h3 className="text-2xl font-bold text-[#1a1c1e] mb-6">아이템 등록</h3>

      <div className="space-y-6 flex-1 overflow-y-auto pr-2 custom-scrollbar">
        {/* Product Name */}
        <div className="space-y-2">
          <label className="text-sm font-bold text-slate-700">제품명</label>
          <input
            type="text"
            value={value.productName || ''}
            onChange={(e) => onChange({ ...value, productName: e.target.value })}
            className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 transition-all outline-none text-slate-800"
          />
        </div>

        {/* Category (Material Design 3 Style Dropdown) */}
        <div className="space-y-2 relative z-50">
          <label className="text-sm font-bold text-slate-700">카테고리</label>
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className={`w-full px-4 py-3 rounded-xl border bg-slate-50 flex items-center justify-between transition-all outline-none text-left ${
                isDropdownOpen
                  ? 'border-[#0056b3] ring-2 ring-[#0056b3]/20 bg-white text-slate-900'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="text-base">{selectedCategory}</span>
              <ChevronDown
                size={20}
                className={`text-slate-500 transition-transform duration-200 ${isDropdownOpen ? 'rotate-180' : ''}`}
              />
            </button>

            <AnimatePresence>
              {isDropdownOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.1 }}
                  className="absolute top-full left-0 right-0 mt-2 bg-white rounded-xl shadow-lg border border-slate-100 overflow-hidden py-2 z-50"
                >
                  {categories.map((cat) => (
                    <button
                      type="button"
                      key={cat}
                      onClick={() => {
                        onChange({ ...value, category: cat });
                        setIsDropdownOpen(false);
                      }}
                      className="w-full px-4 py-3 text-left hover:bg-[#f0f9ff] hover:text-[#0056b3] transition-colors flex items-center justify-between group"
                    >
                      <span
                        className={`text-base ${selectedCategory === cat ? 'font-bold text-[#0056b3]' : 'text-slate-700'}`}
                      >
                        {cat}
                      </span>
                      {selectedCategory === cat && <Check size={18} className="text-[#0056b3]" />}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Image Upload (placeholder UI) */}
        <div className="space-y-2">
          <label className="text-sm font-bold text-slate-700">상품 이미지</label>
          <div
            className="border-2 border-dashed border-slate-200 rounded-2xl p-6 flex flex-col items-center justify-center text-center hover:border-[#0056b3]/50 hover:bg-slate-50 transition-all cursor-pointer group"
            onClick={openFilePicker}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleAddFiles(e.dataTransfer.files);
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') openFilePicker();
            }}
          >
            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-3 group-hover:bg-[#e3f2fd] group-hover:text-[#0056b3] transition-colors text-slate-400">
              <Upload size={20} />
            </div>
            <p className="text-sm text-slate-600 font-medium group-hover:text-[#0056b3]">여기에 드래그 앤 드롭 하거나 클릭해서 업로드</p>
            <p className="text-xs text-slate-400 mt-1">JPG/PNG/WEBP · 최대 {MAX_IMAGES}장 · 1장당 3MB</p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = e.target.files;
              if (files?.length) {
                void handleAddFiles(files);
              }
              // reset so re-uploading the same file triggers change
              e.currentTarget.value = '';
            }}
          />

          {uploadError ? <div className="text-xs text-red-600 mt-2">{uploadError}</div> : null}

          <div className="flex gap-3 mt-4 overflow-x-auto pb-2">
            {images.length ? (
              images.map((img, idx) => {
                const src = `data:${img.mimeType};base64,${img.dataBase64}`;
                return (
                  <div
                    key={`${img.name || 'img'}-${idx}`}
                    className="w-20 h-20 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0 relative group"
                  >
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    <img src={src} alt={img.name || `uploaded-${idx}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleRemoveImage(idx);
                      }}
                      className="absolute top-1 right-1 w-5 h-5 bg-white rounded-full shadow-sm flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      aria-label="remove image"
                    >
                      <X size={12} className="text-slate-500" />
                    </button>
                  </div>
                );
              })
            ) : (
              <div className="w-20 h-20 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                <ImageIcon size={24} className="text-slate-300" />
              </div>
            )}
          </div>
        </div>

        {/* Ingredients / Features */}
        <div className="space-y-2">
          <label className="text-sm font-bold text-slate-700">주요성분, 특징</label>
          <textarea
            value={value.ingredientsOrFeaturesText || ''}
            onChange={(e) => onChange({ ...value, ingredientsOrFeaturesText: e.target.value })}
            placeholder="(텍스트) 정제수, 글리세린, 부틸렌글라이콜, 1,2-헥산다이올, 소듐하이드로네이트..."
            className="w-full h-32 px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 transition-all outline-none text-slate-800 resize-none leading-relaxed placeholder:text-slate-400"
          />
        </div>

        {/* Target Customer */}
        <div className="space-y-2">
          <label className="text-sm font-bold text-slate-700">타겟고객</label>
          <input
            type="text"
            value={value.targetCustomer || ''}
            onChange={(e) => onChange({ ...value, targetCustomer: e.target.value })}
            placeholder="예: 2030 건성 피부 여성"
            className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 transition-all outline-none text-slate-800 placeholder:text-slate-400"
          />
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-slate-100">
        <button
          onClick={onAnalyze}
          disabled={Boolean(disabledReason)}
          className="w-full py-4 bg-[#0056b3] hover:bg-[#004494] text-white rounded-2xl font-bold text-lg shadow-lg shadow-blue-200 transition-all active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {loading ? '분석 중...' : '분석 실행'}
        </button>
        {disabledReason && !loading && (
          <div className="text-xs text-slate-400 mt-2">{disabledReason}</div>
        )}
      </div>
    </section>
  );
}
