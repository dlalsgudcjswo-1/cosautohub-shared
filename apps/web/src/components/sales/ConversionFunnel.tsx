import React, { useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { ArrowDownRight, ArrowUpRight, HelpCircle } from 'lucide-react';

const funnelData = [
  { name: '방문자', value: 1250, fill: '#e0f2fe' }, // Lightest Blue
  { name: '상세조회', value: 850, fill: '#bae6fd' },
  { name: '장바구니', value: 320, fill: '#7dd3fc' },
  { name: '구매완료', value: 75, fill: '#0056b3' }, // Primary Blue
];

const conversionRates = [
  { from: '방문자', to: '상세조회', rate: 68 },
  { from: '상세조회', to: '장바구니', rate: 37 },
  { from: '장바구니', to: '구매완료', rate: 23 },
];

export function ConversionFunnel() {
  return (
    <div className="bg-white p-6 rounded-[28px] border border-slate-200 shadow-sm h-full flex flex-col">
      <div className="flex justify-between items-start mb-4 shrink-0">
        <div>
           <h3 className="text-xl font-bold text-[#1a1c1e]">구매 여정 분석 (퍼널)</h3>
           <p className="text-sm text-slate-500 mt-1">고객이 어디서 가장 많이 이탈하는지 확인하세요.</p>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex gap-6">
        {/* Chart Area */}
        <div className="h-full w-1/2 min-w-0 relative">
          <div className="absolute inset-0">
             <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={funnelData} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 0 }}>
                <XAxis type="number" hide />
                <YAxis dataKey="name" type="category" width={60} tick={{ fontSize: 12, fill: '#64748b', fontWeight: 'bold' }} axisLine={false} tickLine={false} />
                <Tooltip 
                    cursor={{ fill: 'transparent' }}
                    contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={24}>
                    {funnelData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                </Bar>
                </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Breakdown Stats */}
        <div className="space-y-3 overflow-y-auto custom-scrollbar pr-2 flex-1 py-2">
            {conversionRates.map((item, index) => (
                <div key={index} className="flex items-center justify-between bg-slate-50 p-3 rounded-xl border border-slate-100">
                    <div className="flex flex-col">
                        <span className="text-[10px] text-slate-500 font-medium mb-0.5">{item.from} <span className="text-slate-300">→</span> {item.to}</span>
                        <div className="flex items-center gap-2">
                             <span className={`text-base font-bold ${item.rate < 30 ? 'text-red-500' : 'text-slate-800'}`}>
                                {item.rate}%
                             </span>
                        </div>
                    </div>
                    
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white border border-slate-100 shadow-sm shrink-0">
                        {item.rate < 30 ? (
                            <>
                                <ArrowDownRight size={14} className="text-red-500" />
                                <span className="text-[10px] font-bold text-red-600">주의</span>
                            </>
                        ) : (
                            <>
                                <ArrowUpRight size={14} className="text-green-500" />
                                <span className="text-[10px] font-bold text-green-600">양호</span>
                            </>
                        )}
                    </div>
                </div>
            ))}
        </div>
      </div>
    </div>
  );
}
