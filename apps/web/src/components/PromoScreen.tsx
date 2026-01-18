import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PromoList } from './promo/PromoList';
import { PromoAnalysis } from './promo/PromoAnalysis';
import { AddPromoModal } from './promo/AddPromoModal';
import type { PromoAnalysisResponse, PromoPlatform, PromoPost } from '../lib/api';
import { listPromoPosts } from '../lib/api';

type Props = {
  token: string;
};

export function PromoScreen({ token }: Props) {
  const [posts, setPosts] = useState<PromoPost[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<PromoPlatform>('all');
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [prefetchedById, setPrefetchedById] = useState<Record<string, PromoAnalysisResponse>>({});

  const reloadPosts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await listPromoPosts(token, { platform: platformFilter });
      setPosts(r.items || []);
    } catch (e: any) {
      setError(String(e?.message || '게시물을 불러오지 못했습니다.'));
    } finally {
      setLoading(false);
    }
  }, [token, platformFilter]);

  useEffect(() => {
    reloadPosts();
  }, [reloadPosts]);

  // Keep selection valid when posts/filter change
  useEffect(() => {
    if (selectedId === 'all') return;
    if (!posts.some((p) => p.id === selectedId)) {
      setSelectedId(posts[0]?.id || 'all');
    }
  }, [posts, selectedId]);

  const headerSubtitle = useMemo(() => {
    const label = platformFilter === 'all' ? '전체' : platformFilter.toUpperCase();
    return `SNS 게시물이 상세페이지 메시지와 일치하는지 점검하세요. (필터: ${label})`;
  }, [platformFilter]);

  return (
    <div className="p-6 lg:p-10 w-full max-w-[1850px] mx-auto h-full flex flex-col">
      <header className="mb-6 shrink-0 flex justify-between items-end">
        <div>
          <h2 className="text-3xl font-bold text-[#1a1c1e]">홍보 콘텐츠 분석</h2>
          <p className="text-slate-500 mt-2 text-lg">{headerSubtitle}</p>
          {error && <p className="text-red-600 mt-2 text-sm">{error}</p>}
        </div>
      </header>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 grow h-full overflow-hidden">
        {/* Left Column: List */}
        <div className="h-full min-h-0">
          <PromoList
            posts={posts}
            loading={loading}
            selectedId={selectedId}
            platformFilter={platformFilter}
            onPlatformFilterChange={setPlatformFilter}
            onSelect={setSelectedId}
            onAddClick={() => setIsModalOpen(true)}
            onReload={reloadPosts}
          />
        </div>

        {/* Right Column: Analysis */}
        <div className="h-full min-h-0">
          <PromoAnalysis
            token={token}
            selectedId={selectedId}
            platformFilter={platformFilter}
            prefetched={selectedId !== 'all' ? prefetchedById[selectedId] : undefined}
            onAnalysis={(postId, analysis) => {
              setPrefetchedById((prev) => ({ ...prev, [postId]: analysis }));
            }}
          />
        </div>
      </div>

      <AddPromoModal
        token={token}
        defaultPlatform={platformFilter}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onCreated={(post, analysis) => {
          setPosts((prev) => [post, ...prev]);
          setSelectedId(post.id);
          if (analysis) {
            setPrefetchedById((prev) => ({ ...prev, [post.id]: analysis }));
          }
        }}
      />
    </div>
  );
}
