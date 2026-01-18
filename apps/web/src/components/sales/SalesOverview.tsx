import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, TrendingUp } from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { getSalesOverview, type SalesOverviewResponse } from '../../lib/api';
import { SalesInputModal } from './SalesInputModal';

type Props = {
  token: string;
};

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function SalesOverview({ token }: Props) {
  const [period, setPeriod] = useState<'week' | 'month' | 'year'>('week');
  const [data, setData] = useState<SalesOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const days = useMemo(() => {
    if (period === 'month') return 30;
    if (period === 'year') return 365;
    return 7;
  }, [period]);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await getSalesOverview(token, { days });
      setData(res);
    } catch (err: any) {
      setError(err?.message || '매출 데이터를 불러오지 못했습니다.');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, days]);

  const todayOrders = data?.today.totalOrders ?? 0;
  const delta = data?.today.delta ?? 0;
  const todayDateKey = data?.today.dateKey ?? new Date().toISOString().slice(0, 10);
  const byChannel = data?.today.byChannel ?? { SMARTSTORE: 0, OWN_MALL: 0, COUPANG: 0 };

  return (
    <div className="space-y-6">
      {/* Today's Orders */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-500 mb-1">오늘 주문 건수</p>
            <div className="flex items-center gap-2">
              <span className="text-3xl font-bold text-gray-900">{todayOrders}</span>
              <span className="text-lg text-gray-600">건</span>
              <span
                className={`text-sm px-2 py-1 rounded-full flex items-center gap-1 ${
                  delta >= 0 ? 'bg-green-50 text-green-600' : 'bg-red-50 text-red-600'
                }`}
                title="전일 대비"
              >
                <TrendingUp className="w-3 h-3" />
                {delta >= 0 ? `+${delta}` : String(delta)}
              </span>
            </div>
          </div>
          <button
            onClick={() => setIsModalOpen(true)}
            className="px-4 py-2 bg-[#0056b3] text-white rounded-lg hover:bg-[#004494] flex items-center gap-2"
          >
            <Calendar className="w-4 h-4" />
            직접 입력
          </button>
        </div>

        {error ? (
          <div className="mt-4 text-sm text-red-600">{error}</div>
        ) : null}
      </div>

      {/* Sales Chart */}
      <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
        <div className="flex items-start justify-between mb-6">
          <div>
            <h3 className="text-lg font-semibold text-gray-900 mb-1">매출 추이</h3>
            <p className="text-gray-500 text-sm">지난 {days}일간의 플랫폼별 주문 건수입니다.</p>
          </div>

          <div className="flex gap-2 bg-gray-100 p-1 rounded-lg">
            <button
              onClick={() => setPeriod('week')}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                period === 'week' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              일주일
            </button>
            <button
              onClick={() => setPeriod('month')}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                period === 'month' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              한달
            </button>
            <button
              onClick={() => setPeriod('year')}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                period === 'year' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              일년
            </button>
          </div>
        </div>

        <div className="h-64">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#0056b3]"></div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.series || []} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#6b7280', fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: '#6b7280', fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'white',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
                  }}
                />
                <Legend />
                <Line type="monotone" dataKey="smartStore" name="스마트스토어" stroke="#2563eb" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="ownMall" name="자사몰" stroke="#111827" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="coupang" name="쿠팡" stroke="#60a5fa" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Input Modal */}
      <SalesInputModal
        token={token}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        initial={{
          dateKey: todayDateKey,
          values: {
            SMARTSTORE: clamp(byChannel.SMARTSTORE || 0, 0, 1000000),
            OWN_MALL: clamp(byChannel.OWN_MALL || 0, 0, 1000000),
            COUPANG: clamp(byChannel.COUPANG || 0, 0, 1000000),
          },
        }}
        onSaved={async () => {
          await load();
        }}
      />
    </div>
  );
}
