import React, { useEffect } from 'react';
import { Plus } from 'lucide-react';
import type { PromoPlatform, PromoPost } from '../../lib/api';

const PLATFORM_LABEL: Record<string, string> = {
  INSTAGRAM: '인스타그램',
  X: 'X',
  YOUTUBE: '유튜브',
  BLOG: '블로그',
  OTHER: '기타',
};

function formatDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function clampInt(n: any): number {
  const v = typeof n === 'number' ? n : parseInt(String(n || '0'), 10);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.floor(v));
}

type Props = {
  posts: PromoPost[];
  loading: boolean;
  selectedId: string;
  platformFilter: PromoPlatform;
  onPlatformFilterChange: (platform: PromoPlatform) => void;
  onSelect: (id: string) => void;
  onAddClick: () => void;
  onReload?: () => void;
};

export function PromoList({
  posts,
  loading,
  selectedId,
  platformFilter,
  onPlatformFilterChange,
  onSelect,
  onAddClick,
}: Props) {
  // When filter changes, keep selection sensible.
  useEffect(() => {
    if (platformFilter === 'all') {
      onSelect('all');
      return;
    }

    // If currently selecting a post not in list, select first.
    if (selectedId !== 'all' && posts.some((p) => p.id === selectedId)) return;
    onSelect(posts[0]?.id || 'all');
  }, [platformFilter, posts, selectedId, onSelect]);

  const filterButtons: Array<{ key: PromoPlatform; label: string }> = [
    { key: 'all', label: '전체' },
    { key: 'instagram', label: '인스타그램' },
    { key: 'x', label: 'X' },
    { key: 'youtube', label: '유튜브' },
    { key: 'blog', label: '블로그' },
    { key: 'other', label: '기타' },
  ];

  const aggregateTitle =
    platformFilter === 'all'
      ? '전체 통합 분석'
      : `${filterButtons.find((b) => b.key === platformFilter)?.label || platformFilter} 통합 분석`;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm h-full flex flex-col">
      <div className="p-5 border-b border-slate-200 shrink-0">
        <div className="flex justify-between items-center gap-3">
          <h3 className="text-xl font-bold">분석할 홍보 콘텐츠</h3>
          {/* 기존 버튼이 흰 배경에서 안 보이는 이슈가 있어, 테두리 버튼으로 변경 */}
          <button
            className="flex items-center gap-2 border border-[#0056b3] text-[#0056b3] font-semibold text-sm px-4 py-2 rounded-lg"
            onClick={onAddClick}
          >
            <Plus size={16} />
            게시물 등록
          </button>
        </div>
        <div className="flex gap-2 mt-4 flex-wrap">
          {filterButtons.map((btn) => (
            <button
              key={btn.key}
              onClick={() => onPlatformFilterChange(btn.key)}
              className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                platformFilter === btn.key
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 grow overflow-y-auto">
        {/* Aggregate card */}
        <div
          className={`p-4 border-2 rounded-xl mb-4 cursor-pointer transition-all ${
            selectedId === 'all'
              ? 'border-[#0056b3] bg-[#f0f9ff]'
              : 'border-slate-200 hover:border-slate-300 bg-white'
          }`}
          onClick={() => onSelect('all')}
        >
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-bold text-lg">{aggregateTitle}</h4>
              <p className="text-sm text-slate-500 mt-1">선택된 범위의 전체 게시물을 요약합니다.</p>
            </div>
            <div className="text-sm font-semibold px-3 py-1 rounded-full bg-slate-900 text-white">ALL</div>
          </div>
        </div>

        {/* List */}
        {loading ? (
          <div className="text-slate-500 text-sm">불러오는 중...</div>
        ) : posts.length === 0 ? (
          <div className="text-slate-500 text-sm">
            <div className="font-semibold text-slate-700">등록된 게시물이 없습니다.</div>
            <div className="mt-2">아래 버튼으로 바로 등록하세요.</div>
            <button
              onClick={onAddClick}
              className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#0056b3] text-[#0056b3] font-semibold"
            >
              <Plus size={16} />
              게시물 등록
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => {
              const platformLabel = PLATFORM_LABEL[String(post.platform)] || String(post.platform);
              const when = formatDate(post.postedAt || post.createdAt);
              const views = clampInt((post.metrics as any)?.views);
              const likes = clampInt((post.metrics as any)?.likes);
              const comments = clampInt((post.metrics as any)?.comments);
              const thumbnail = Array.isArray(post.imageUrls) ? (post.imageUrls as any)[0] : null;

              return (
                <div
                  key={post.id}
                  className={`p-4 border-2 rounded-xl cursor-pointer transition-all ${
                    selectedId === post.id
                      ? 'border-[#0056b3] bg-[#f0f9ff]'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                  onClick={() => onSelect(post.id)}
                >
                  <div className="flex gap-4">
                    <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-100 flex items-center justify-center">
                      {thumbnail ? (
                        <img src={thumbnail} alt="thumbnail" className="w-full h-full object-cover" />
                      ) : (
                        <div className="text-xs text-slate-400">No Image</div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-start">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-800">{platformLabel}</span>
                            {when && <span className="text-xs text-slate-400">{when}</span>}
                          </div>
                        </div>
                      </div>

                      <p className="text-sm text-slate-600 mt-2 line-clamp-2">{post.contentText}</p>

                      <div className="flex gap-4 mt-3 text-xs text-slate-500">
                        <span>조회 {views.toLocaleString()}</span>
                        <span>좋아요 {likes.toLocaleString()}</span>
                        <span>댓글 {comments.toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
