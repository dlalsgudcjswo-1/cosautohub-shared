import React from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';

// Common Card Style for Consistency
const CardContainer = ({ title, subTitle, children }: { title: string; subTitle: string; children: React.ReactNode }) => (
  <section className="bg-white p-6 rounded-[28px] border border-[#e0e3e7] shadow-sm flex flex-col h-full hover:shadow-md transition-shadow duration-300">
    <div className="mb-6 shrink-0">
      <h3 className="text-lg font-bold text-[#1a1c1e] mb-1">{title}</h3>
      <p className="text-sm text-slate-500">{subTitle}</p>
    </div>
    <div className="flex-1 w-full min-w-0 relative min-h-[250px]">
      <div className="absolute inset-0">{children}</div>
    </div>
  </section>
);

export function SalesTrend({ data }: { data: Array<{ name: string; news: number; blog: number; shop: number }> }) {
  return (
    <CardContainer title="트렌드 수집량" subTitle="지난 7일간 GLOBAL 수집량(소스별)입니다.">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={data} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} dy={10} />
          <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} />
          <Tooltip
            contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.08)', padding: '12px' }}
            itemStyle={{ fontSize: '12px', fontWeight: 500 }}
            labelStyle={{ color: '#64748b', fontSize: '11px', marginBottom: '8px' }}
          />
          <Legend iconType="circle" wrapperStyle={{ paddingTop: '20px', fontSize: '12px' }} />
          <Line type="monotone" dataKey="news" name="뉴스" stroke="#0056b3" strokeWidth={3} dot={false} activeDot={{ r: 6, strokeWidth: 0 }} />
          <Line type="monotone" dataKey="blog" name="블로그" stroke="#3b82f6" strokeWidth={3} dot={false} activeDot={{ r: 6, strokeWidth: 0 }} />
          <Line type="monotone" dataKey="shop" name="쇼핑" stroke="#93c5fd" strokeWidth={3} dot={false} activeDot={{ r: 6, strokeWidth: 0 }} />
        </LineChart>
      </ResponsiveContainer>
    </CardContainer>
  );
}

export function SnsTrend({ data }: { data: Array<{ name: string; global: number; personal: number }> }) {
  return (
    <CardContainer title="GLOBAL vs PERSONAL" subTitle="지난 7일간 전체/개인화 수집량 비교입니다.">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={data} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} dy={10} />
          <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} />
          <Tooltip
            contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.08)', padding: '12px' }}
            itemStyle={{ fontSize: '12px', fontWeight: 500 }}
            labelStyle={{ color: '#64748b', fontSize: '11px', marginBottom: '8px' }}
          />
          <Legend iconType="circle" wrapperStyle={{ paddingTop: '20px', fontSize: '12px' }} />
          <Line type="monotone" dataKey="global" name="GLOBAL" stroke="#8b5cf6" strokeWidth={3} dot={false} activeDot={{ r: 6, strokeWidth: 0 }} />
          <Line type="monotone" dataKey="personal" name="PERSONAL" stroke="#ec4899" strokeWidth={3} dot={false} activeDot={{ r: 6, strokeWidth: 0 }} />
        </LineChart>
      </ResponsiveContainer>
    </CardContainer>
  );
}
