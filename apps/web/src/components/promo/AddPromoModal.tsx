import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { PromoAnalysisResponse, PromoPlatform, PromoPost } from '../../lib/api';
import { createPromoPost } from '../../lib/api';
import { ModalPortal } from '../common/ModalPortal';

type Props = {
  token: string;
  defaultPlatform?: PromoPlatform;
  isOpen: boolean;
  onClose: () => void;
  onCreated: (post: PromoPost, analysis?: PromoAnalysisResponse) => void;
};

function normalizePlatform(p?: PromoPlatform): PromoPlatform {
  if (!p || p === 'all') return 'instagram';
  if (p === 'twitter') return 'x';
  return p;
}

function parseHashtags(text: string): string[] {
  const raw = String(text || '')
    .split(/[,\n\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.startsWith('#') ? s.slice(1) : s))
    .filter(Boolean)
    .slice(0, 20);

  const uniq: string[] = [];
  const seen = new Set<string>();
  for (const t of raw) {
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(t.length > 40 ? t.slice(0, 40) : t);
  }
  return uniq;
}

function parseIntOrUndef(v: string): number | undefined {
  const n = parseInt(String(v || '').trim(), 10);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(0, Math.floor(n));
}

export function AddPromoModal({
  token,
  defaultPlatform,
  isOpen,
  onClose,
  onCreated,
}: Props) {
  const [platform, setPlatform] = useState<PromoPlatform>(normalizePlatform(defaultPlatform));
  const [postedAt, setPostedAt] = useState<string>('');
  const [contentText, setContentText] = useState<string>('');
  const [hashtagsText, setHashtagsText] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [views, setViews] = useState<string>('');
  const [likes, setLikes] = useState<string>('');
  const [comments, setComments] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const platformOptions = useMemo(
    () => [
      { key: 'instagram' as PromoPlatform, label: '인스타그램' },
      { key: 'x' as PromoPlatform, label: 'X' },
      { key: 'youtube' as PromoPlatform, label: '유튜브' },
      { key: 'blog' as PromoPlatform, label: '블로그' },
      { key: 'other' as PromoPlatform, label: '기타' },
    ],
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    // When opening, reflect the current filter (except ALL)
    setPlatform(normalizePlatform(defaultPlatform));
    setPostedAt('');
    setContentText('');
    setHashtagsText('');
    setImageUrl('');
    setViews('');
    setLikes('');
    setComments('');
    setError(null);
    setSubmitting(false);
  }, [isOpen, defaultPlatform]);

  if (!isOpen) return null;

  const canSubmit = contentText.trim().length > 0 && !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);

    try {
      const hashtags = parseHashtags(hashtagsText);
      const imageUrls = imageUrl.trim() ? [imageUrl.trim()] : undefined;

      const metrics = (() => {
        const v = parseIntOrUndef(views);
        const l = parseIntOrUndef(likes);
        const c = parseIntOrUndef(comments);
        const out: any = {};
        if (v !== undefined) out.views = v;
        if (l !== undefined) out.likes = l;
        if (c !== undefined) out.comments = c;
        return Object.keys(out).length ? out : undefined;
      })();

      const r = await createPromoPost(token, {
        platform,
        postedAt: postedAt ? postedAt : null,
        contentText: contentText.trim(),
        hashtags: hashtags.length ? hashtags : null,
        imageUrls: imageUrls?.length ? imageUrls : null,
        metrics: metrics || null,
        analyze: true,
      });

      onCreated(r.post, r.analysis);
      onClose();
    } catch (e: any) {
      setError(String(e?.message || '등록/분석에 실패했습니다.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalPortal>
      <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-[9999]">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
          <div className="p-6 border-b border-slate-200 flex justify-between items-center">
            <h3 className="text-xl font-bold">새 홍보 게시물 등록</h3>
            <button className="text-slate-400 hover:text-slate-600" onClick={onClose} disabled={submitting}>
              <X size={24} />
            </button>
          </div>

          <div className="p-6">
            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>
            )}

          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-700 mb-2">플랫폼</label>
            <div className="flex gap-2 flex-wrap">
              {platformOptions.map((p) => (
                <button
                  key={p.key}
                  onClick={() => setPlatform(p.key)}
                  className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                    platform === p.key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-700 mb-2">게시일 (선택)</label>
            <input
              type="date"
              value={postedAt}
              onChange={(e) => setPostedAt(e.target.value)}
              className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">조회수 (선택)</label>
              <input
                inputMode="numeric"
                value={views}
                onChange={(e) => setViews(e.target.value)}
                placeholder="예: 1200"
                className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">좋아요 (선택)</label>
              <input
                inputMode="numeric"
                value={likes}
                onChange={(e) => setLikes(e.target.value)}
                placeholder="예: 180"
                className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">댓글 (선택)</label>
              <input
                inputMode="numeric"
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                placeholder="예: 24"
                className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
              />
            </div>
          </div>

          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-700 mb-2">대표 이미지 URL (선택)</label>
            <input
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://..."
              className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
            />
            <p className="text-xs text-slate-500 mt-2">MVP에서는 파일 업로드 대신 URL 1개만 받습니다.</p>
          </div>

          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-700 mb-2">해시태그 (선택)</label>
            <input
              value={hashtagsText}
              onChange={(e) => setHashtagsText(e.target.value)}
              placeholder="#내돈내산 #추천템 또는 내돈내산,추천템"
              className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
            />
          </div>

          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-700 mb-2">본문</label>
            <textarea
              value={contentText}
              onChange={(e) => setContentText(e.target.value)}
              placeholder="게시글 내용을 입력하세요"
              className="w-full p-3 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3] h-40"
            />
          </div>

          <div className="flex justify-end gap-3">
            <button
              className="px-6 py-3 rounded-lg font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
              onClick={onClose}
              disabled={submitting}
            >
              취소
            </button>
            <button
              className={`px-6 py-3 rounded-lg font-semibold text-white transition-colors ${
                canSubmit ? 'bg-[#0056b3] hover:bg-[#004494]' : 'bg-slate-300 cursor-not-allowed'
              }`}
              onClick={handleSubmit}
              disabled={!canSubmit}
            >
              {submitting ? '분석 중...' : '등록하고 분석하기'}
            </button>
          </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
