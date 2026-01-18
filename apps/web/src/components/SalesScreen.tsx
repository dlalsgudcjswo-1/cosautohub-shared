import React, { useEffect, useState } from 'react';
import { getSalesDesignPlan, type SalesDesignPlanResponse } from '../lib/api';
import { SalesOverview } from './sales/SalesOverview';
import { SalesDesignPlan } from './sales/SalesDesignPlan';
import { SalesFeedback } from './sales/SalesFeedback';

type Props = {
  token: string;
};

export function SalesScreen({ token }: Props) {
  const [designPlan, setDesignPlan] = useState<SalesDesignPlanResponse | null>(null);
  const [planLoading, setPlanLoading] = useState(true);
  const [planError, setPlanError] = useState<string | null>(null);

  const loadDesignPlan = async () => {
    try {
      setPlanLoading(true);
      setPlanError(null);
      const data = await getSalesDesignPlan(token);
      setDesignPlan(data);
    } catch (err: any) {
      setPlanError(err?.message || 'Failed to load design plan');
      setDesignPlan(null);
    } finally {
      setPlanLoading(false);
    }
  };

  useEffect(() => {
    loadDesignPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-2">매출 / 전환 분석</h1>
        <p className="text-gray-600">우리 가게의 매출 흐름과 전환 개선 액션을 파악하세요.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <SalesOverview token={token} />

        <div className="space-y-6">
          <SalesDesignPlan plan={designPlan?.plan || []} loading={planLoading} error={planError} onRetry={loadDesignPlan} />
          <SalesFeedback plan={designPlan} loading={planLoading} error={planError} onRetry={loadDesignPlan} />
        </div>
      </div>
    </div>
  );
}
