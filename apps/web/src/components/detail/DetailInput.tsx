import React, { useRef } from 'react';
import { Upload, FileText, Image as ImageIcon, X, Info } from 'lucide-react';
import type { DetailAnalyzeRequest, ItemImageInput } from '../../lib/api';

type Props = {
  value: DetailAnalyzeRequest;
  onChange: (next: DetailAnalyzeRequest) => void;
  onAnalyze: () => void;
  loading: boolean;
  canAnalyze: boolean;
};

async function fileToBase64(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
  const idx = dataUrl.indexOf('base64,');
  if (idx === -1) throw new Error('base64 변환에 실패했습니다.');
  return dataUrl.slice(idx + 'base64,'.length);
}

export function DetailInput({ value, onChange, onAnalyze, loading, canAnalyze }: Props) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  const images = Array.isArray(value.images) ? value.images : [];

  const onFilesSelected = async (files: FileList | File[]) => {
    const maxImages = 4;
    const maxBytes = 3 * 1024 * 1024; // 3MB
    const remain = Math.max(0, maxImages - images.length);
    if (remain <= 0) return;

    const picked = Array.from(files).slice(0, remain);
    const added: ItemImageInput[] = [];

    for (const f of picked) {
      if (!f.type.startsWith('image/')) continue;
      if (f.size > maxBytes) continue;
      const dataBase64 = await fileToBase64(f);
      added.push({ mimeType: f.type, dataBase64, name: f.name });
    }

    onChange({ ...value, images: [...images, ...added] });
  };

  const removeImage = (idx: number) => {
    const next = images.filter((_, i) => i !== idx);
    onChange({ ...value, images: next });
  };

  return (
    <section className="bg-white p-8 rounded-[28px] border border-slate-200 shadow-sm h-full flex flex-col min-w-0">
      <h3 className="text-2xl font-bold text-[#1a1c1e] mb-2">상세페이지 진단</h3>
      <p className="text-slate-500 mb-6 text-sm">
        현재 사용 중인 상세페이지의 이미지와 문구를 입력해주세요.
        <br />
        AI가 고객의 관점에서 설득력을 분석해드립니다.
      </p>

      <div className="space-y-6 flex-1 overflow-y-auto pr-2 custom-scrollbar">
        {/* Image Upload Section */}
        <div className="space-y-2">
          <div className="flex justify-between items-center">
            <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <ImageIcon size={16} className="text-[#0056b3]" />
              상세페이지 이미지
            </label>
            <span className="text-xs text-slate-400 bg-slate-50 px-2 py-1 rounded-full">
              최대 4장 · 장당 3MB
            </span>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) onFilesSelected(e.target.files);
              e.currentTarget.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed border-slate-200 rounded-2xl p-8 flex flex-col items-center justify-center text-center hover:border-[#0056b3]/50 hover:bg-slate-50 transition-all cursor-pointer group min-h-[160px]"
          >
            <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center mb-3 group-hover:bg-[#e3f2fd] group-hover:text-[#0056b3] transition-colors text-slate-400">
              <Upload size={24} />
            </div>
            <p className="text-base text-slate-700 font-bold group-hover:text-[#0056b3] transition-colors">이미지 파일 업로드</p>
            <p className="text-sm text-slate-400 mt-1">클릭해서 선택하세요</p>
          </button>

          {/* Preview */}
          {images.length ? (
            <div className="flex gap-3 overflow-x-auto py-2 custom-scrollbar">
              {images.map((img, i) => (
                <div key={i} className="relative w-20 h-20 rounded-xl bg-slate-100 border border-slate-200 shrink-0 overflow-hidden">
                  <img
                    src={`data:${img.mimeType};base64,${img.dataBase64}`}
                    alt={img.name || `image-${i}`}
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removeImage(i)}
                    className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/90 border border-slate-200 flex items-center justify-center hover:bg-white"
                  >
                    <X size={14} className="text-slate-600" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* Text Input Section */}
        <div className="space-y-2 flex-1 flex flex-col">
          <div className="flex justify-between items-center">
            <label className="text-sm font-bold text-slate-700 flex items-center gap-2">
              <FileText size={16} className="text-[#0056b3]" />
              상세페이지 주요 텍스트
            </label>
            <div className="group relative">
              <Info size={16} className="text-slate-400 cursor-help" />
              <div className="absolute right-0 bottom-full mb-2 w-64 p-3 bg-slate-800 text-white text-xs rounded-xl opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity z-50 shadow-lg">
                이미지에 포함된 텍스트나, 상품 설명글을 복사해서 붙여넣어주세요.
              </div>
            </div>
          </div>

          <textarea
            value={value.text}
            onChange={(e) => onChange({ ...value, text: e.target.value })}
            placeholder={`(예시)\n기름지지 않고 촉촉한 크림입니다.\n저희는 타사와 달리 유분기는 없지만 건조하지 않은 크림을 만들었습니다.\n고농축 히알루론산을 통해...`}
            className="w-full flex-1 min-h-[300px] p-5 rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0056b3] focus:ring-2 focus:ring-[#0056b3]/20 transition-all outline-none text-slate-800 resize-none leading-relaxed placeholder:text-slate-400/70"
          />
        </div>
      </div>

      <div className="mt-6 pt-4 border-t border-slate-100">
        <button
          type="button"
          onClick={onAnalyze}
          disabled={!canAnalyze || loading}
          className={`w-full py-4 rounded-2xl font-bold text-lg shadow-lg transition-all active:scale-[0.98] ${
            !canAnalyze || loading
              ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
              : 'bg-[#0056b3] hover:bg-[#004494] text-white shadow-blue-200'
          }`}
        >
          {loading ? '분석 중...' : '분석 시작하기'}
        </button>
      </div>
    </section>
  );
}
