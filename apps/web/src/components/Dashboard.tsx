import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { getHomeOverview, type HomeOverviewResponse } from '../lib/api';
import { KeyActions } from './KeyActions';
import { MarketingDiagnosisWidget, SalesTrendWidget, SnsTrendWidget } from './home/HomeWidgets';

type Props = {
  token: string;
};

export function Dashboard({ token }: Props) {
  const [overview, setOverview] = useState<HomeOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedActions, setSelectedActions] = useState<number[]>([]);

  const load = async (opts: { force?: boolean } = {}) => {
    try {
      if (opts.force) setIsRefreshing(true);
      setError(null);
      const data = await getHomeOverview(token, { force: opts.force });
      setOverview(data);
    } catch (err: any) {
      setError(err?.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleRefresh = () => {
    load({ force: true });
  };

  const handleActionToggle = (actionId: number) => {
    setSelectedActions(prev => {
      if (prev.includes(actionId)) {
        return prev.filter(id => id !== actionId);
      }
      return [...prev, actionId];
    });
  };

  if (loading) {
    return (
      <div className="p-6 bg-gray-50 min-h-screen">
        <div className="text-center py-12">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#0056b3] mx-auto"></div>
          <p className="text-gray-500 mt-4">홈 대시보드를 불러오는 중...</p>
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="p-6 bg-gray-50 min-h-screen">
        <div className="text-center py-12">
          <p className="text-red-600 mb-4">{error || '데이터를 불러오지 못했습니다.'}</p>
          <button
            onClick={() => load()}
            className="px-4 py-2 bg-[#0056b3] text-white rounded-lg hover:bg-[#004494]"
          >
            다시 시도
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 mb-2">홈</h1>
            <p className="text-gray-600">이번 주 마케팅 성과와 핵심 액션을 확인하세요.</p>
          </div>
          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="p-2 text-gray-500 hover:text-gray-700 hover:bg-white rounded-lg transition-colors disabled:opacity-50"
            title="새로고침"
          >
            <RefreshCw className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Key Actions */}
      <div className="mb-8">
        <KeyActions actions={overview.keyActions} selectedActions={selectedActions} onActionToggle={handleActionToggle} />
      </div>

      {/* Widgets */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <SalesTrendWidget data={overview.salesSeries} />
        <SnsTrendWidget data={overview.snsSeries} />
        <MarketingDiagnosisWidget diagnosis={overview.diagnosis} />
      </div>
    </div>
  );
}
