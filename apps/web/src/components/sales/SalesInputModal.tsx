import React, { useEffect, useMemo, useState } from 'react';
import { X, Save } from 'lucide-react';
import { upsertSalesDaily } from '../../lib/api';
import { ModalPortal } from '../common/ModalPortal';

type Props = {
  token: string;
  isOpen: boolean;
  onClose: () => void;
  initial?: {
    dateKey: string;
    values: {
      SMARTSTORE: number;
      OWN_MALL: number;
      COUPANG: number;
    };
  };
  onSaved?: () => void | Promise<void>;
};

function toInt(v: string) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function todayDateKeyLocal() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function SalesInputModal({ token, isOpen, onClose, initial, onSaved }: Props) {
  const fallbackDateKey = useMemo(() => todayDateKeyLocal(), []);

  const [dateKey, setDateKey] = useState(initial?.dateKey || fallbackDateKey);
  const [smartStore, setSmartStore] = useState(String(initial?.values.SMARTSTORE ?? 0));
  const [ownMall, setOwnMall] = useState(String(initial?.values.OWN_MALL ?? 0));
  const [coupang, setCoupang] = useState(String(initial?.values.COUPANG ?? 0));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDateKey(initial?.dateKey || fallbackDateKey);
    setSmartStore(String(initial?.values.SMARTSTORE ?? 0));
    setOwnMall(String(initial?.values.OWN_MALL ?? 0));
    setCoupang(String(initial?.values.COUPANG ?? 0));
    setError(null);
    setSaving(false);
  }, [isOpen, initial, fallbackDateKey]);

  if (!isOpen) return null;

  const handleSave = async () => {
    try {
      setSaving(true);
      setError(null);

      await upsertSalesDaily(token, {
        dateKey,
        values: {
          SMARTSTORE: toInt(smartStore),
          OWN_MALL: toInt(ownMall),
          COUPANG: toInt(coupang),
        },
      });

      onClose();
      await onSaved?.();
    } catch (err: any) {
      setError(err?.message || '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-black bg-opacity-30" onClick={onClose} />

        <div
          className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-bold text-gray-900">주문 건수 직접 입력</h2>
            <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg">
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">기준일</label>
              <input
                type="date"
                value={dateKey}
                onChange={e => setDateKey(e.target.value)}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
              />
            </div>

            <div className="grid grid-cols-1 gap-3">
              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <span className="text-sm font-medium text-gray-700">스마트스토어</span>
                <input
                  type="number"
                  value={smartStore}
                  onChange={e => setSmartStore(e.target.value)}
                  className="w-24 px-2 py-1 border border-gray-200 rounded text-right focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
                  min={0}
                />
              </div>

              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <span className="text-sm font-medium text-gray-700">자사몰</span>
                <input
                  type="number"
                  value={ownMall}
                  onChange={e => setOwnMall(e.target.value)}
                  className="w-24 px-2 py-1 border border-gray-200 rounded text-right focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
                  min={0}
                />
              </div>

              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <span className="text-sm font-medium text-gray-700">쿠팡</span>
                <input
                  type="number"
                  value={coupang}
                  onChange={e => setCoupang(e.target.value)}
                  className="w-24 px-2 py-1 border border-gray-200 rounded text-right focus:outline-none focus:ring-2 focus:ring-[#0056b3]"
                  min={0}
                />
              </div>
            </div>

            {error ? <div className="text-sm text-red-600">{error}</div> : null}
          </div>

          <div className="flex gap-3 mt-6">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-200 text-gray-700 rounded-lg hover:bg-gray-50"
              disabled={saving}
            >
              취소
            </button>
            <button
              onClick={handleSave}
              className="flex-1 px-4 py-2 bg-[#0056b3] text-white rounded-lg hover:bg-[#004494] flex items-center justify-center gap-2 disabled:opacity-60"
              disabled={saving}
            >
              <Save className="w-4 h-4" />
              {saving ? '저장중...' : '저장'}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
