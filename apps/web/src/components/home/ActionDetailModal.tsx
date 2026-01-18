import React from 'react';
import { X, TrendingUp, Lightbulb, CheckCircle2, ArrowRight } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ModalPortal } from '../common/ModalPortal';

export interface ActionDetail {
  id: number;
  title: string;
  reason: {
    stat: string;
    description: string;
  };
  impact: string;
  guides: string[];
}

interface ActionDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  action: ActionDetail | null;
}

export function ActionDetailModal({ isOpen, onClose, action }: ActionDetailModalProps) {
  if (!isOpen || !action) return null;

  return (
    <ModalPortal>
      <AnimatePresence>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6">
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
        />
        
        <motion.div 
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Header */}
          <div className="bg-[#0056b3] p-8 text-white relative overflow-hidden shrink-0">
            <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/4 blur-3xl" />
            
            <div className="relative z-10">
              <div className="flex justify-between items-start mb-4">
                <span className="bg-white/20 text-white text-xs font-bold px-3 py-1 rounded-full backdrop-blur-md border border-white/10">
                  Action #{action.id} Analysis
                </span>
                <button 
                  onClick={onClose}
                  className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors"
                >
                  <X size={20} />
                </button>
              </div>
              
              <h2 className="text-2xl sm:text-3xl font-bold leading-snug whitespace-pre-line">
                {action.title}
              </h2>
            </div>
          </div>

          {/* Body */}
          <div className="p-8 overflow-y-auto custom-scrollbar space-y-8">
            
            {/* 1. Diagnosis (Reason) */}
            <section>
              <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900 mb-4">
                <Lightbulb className="text-amber-500" size={24} />
                왜 이 액션이 필요한가요?
              </h3>
              <div className="bg-slate-50 border border-slate-100 rounded-2xl p-5">
                <div className="flex items-start gap-4">
                  <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-100 shrink-0">
                    <span className="text-2xl font-bold text-red-500 block text-center leading-none mb-1">!</span>
                  </div>
                  <div>
                    <div className="text-red-500 font-bold text-sm mb-1">Data Insight</div>
                    <p className="text-slate-700 font-medium text-lg mb-2">
                        "{action.reason.stat}"
                    </p>
                    <p className="text-slate-500 text-sm leading-relaxed">
                      {action.reason.description}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Impact */}
            <section>
              <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900 mb-4">
                <TrendingUp className="text-[#0056b3]" size={24} />
                기대 효과
              </h3>
              <div className="bg-[#f0f9ff] border border-blue-100 rounded-2xl p-5 flex items-center gap-4">
                <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center shadow-sm text-[#0056b3] shrink-0">
                  <TrendingUp size={24} />
                </div>
                <div>
                   <p className="text-[#0056b3] font-bold text-lg">
                     {action.impact}
                   </p>
                   <p className="text-blue-600/70 text-sm">
                     이 액션을 완료했을 때 예상되는 수치 변화입니다.
                   </p>
                </div>
              </div>
            </section>

            {/* 3. Action Guide */}
            <section>
              <h3 className="flex items-center gap-2 text-lg font-bold text-slate-900 mb-4">
                <CheckCircle2 className="text-green-600" size={24} />
                실행 가이드
              </h3>
              <ul className="space-y-3">
                {action.guides.map((guide, idx) => (
                  <li key={idx} className="flex items-start gap-3 p-4 border border-slate-100 rounded-xl hover:border-slate-300 transition-colors">
                    <span className="flex items-center justify-center w-6 h-6 rounded-full bg-slate-100 text-slate-600 text-xs font-bold shrink-0 mt-0.5">
                      {idx + 1}
                    </span>
                    <span className="text-slate-700 font-medium">
                      {guide}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {/* Footer */}
          <div className="p-6 border-t border-slate-100 bg-slate-50 shrink-0 flex justify-end">
            <button 
              onClick={onClose}
              className="px-6 py-3 bg-[#0056b3] text-white rounded-xl font-bold hover:bg-blue-700 transition-colors flex items-center gap-2 shadow-lg shadow-blue-200"
            >
              확인했습니다 <ArrowRight size={18} />
            </button>
          </div>
        </motion.div>
      </div>
      </AnimatePresence>
    </ModalPortal>
  );
}
