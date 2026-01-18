import React from 'react';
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
import { AlertTriangle } from 'lucide-react';
import type { HomeOverviewResponse } from '../../lib/api';

function CardContainer({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <div className="mb-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-1">{title}</h3>
        <p className="text-sm text-gray-500">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

type SalesPoint = HomeOverviewResponse['salesSeries'][number];

type SnsPoint = HomeOverviewResponse['snsSeries'][number];

export function SalesTrendWidget({ data }: { data: SalesPoint[] }) {
  return (
    <CardContainer title="매출 추이" subtitle="지난 7일간의 플랫폼별 매출입니다.">
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke="#6b7280" />
            <YAxis tick={{ fontSize: 12 }} stroke="#6b7280" />
            <Tooltip
              contentStyle={{
                backgroundColor: 'white',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
              }}
            />
            <Legend wrapperStyle={{ fontSize: '12px' }} />
            <Line type="monotone" dataKey="smartStore" name="스마트스토어" stroke="#3b82f6" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="ownMall" name="자사몰" stroke="#1e40af" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="coupang" name="쿠팡" stroke="#93c5fd" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </CardContainer>
  );
}

export function SnsTrendWidget({ data }: { data: SnsPoint[] }) {
  return (
    <CardContainer title="SNS 반응" subtitle="인스타그램 좋아요와 댓글 변화입니다.">
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke="#6b7280" />
            <YAxis tick={{ fontSize: 12 }} stroke="#6b7280" />
            <Tooltip
              contentStyle={{
                backgroundColor: 'white',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
              }}
            />
            <Legend wrapperStyle={{ fontSize: '12px' }} />
            <Line type="monotone" dataKey="comments" name="댓글" stroke="#8b5cf6" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="likes" name="좋아요" stroke="#ec4899" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </CardContainer>
  );
}

function ScoreBar({ label, score, barColor }: { label: string; score: number; barColor: string }) {
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-medium text-gray-700">{label}</span>
        <span className="text-sm font-semibold text-gray-700">{clamped}/100</span>
      </div>
      <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden">
        <div className="h-3 rounded-full" style={{ width: `${clamped}%`, backgroundColor: barColor }} />
      </div>
    </div>
  );
}

export function MarketingDiagnosisWidget({ diagnosis }: { diagnosis: HomeOverviewResponse['diagnosis'] }) {
  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h3 className="text-lg font-semibold text-gray-900 mb-1">마케팅 진단</h3>
          <p className="text-sm text-gray-500">종합 건강 점수</p>
        </div>
        <div className="text-right">
          <div className="text-4xl font-bold text-gray-900">
            {diagnosis.total}
            <span className="text-lg font-semibold text-gray-900">점</span>
          </div>
        </div>
      </div>

      <div className="space-y-5">
        <ScoreBar label="제품 메시지" score={diagnosis.productMessage} barColor="#ffb74d" />
        <ScoreBar label="상세페이지" score={diagnosis.detailPage} barColor="#0056b3" />
        <ScoreBar label="홍보전략" score={diagnosis.promoStrategy} barColor="#ef5350" />
        <ScoreBar label="고객반응" score={diagnosis.customerReaction} barColor="#66bb6a" />
      </div>

      <div className="mt-6 border border-red-200 bg-red-50 rounded-2xl p-4 flex gap-3">
        <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
          <AlertTriangle className="w-5 h-5 text-red-600" />
        </div>
        <div>
          <p className="font-semibold text-red-600">{diagnosis.urgent.title}</p>
          <p className="text-sm text-red-700 mt-1">{diagnosis.urgent.message}</p>
        </div>
      </div>
    </div>
  );
}
