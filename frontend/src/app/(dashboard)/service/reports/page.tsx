'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { BarChart2, Users } from 'lucide-react';
import { StaffPerformance } from '@/components/service/StaffPerformance';
import { CustomerServiceReport } from '@/components/service/CustomerServiceReport';

// Charts load only when the Money tab is opened.
const MoneyReport = dynamic(() => import('@/components/service/MoneyReport').then((m) => m.MoneyReport), {
  ssr: false,
  loading: () => <p className="p-6 text-center text-gray-400">Loading…</p>,
});

// Service Reports: staff performance (default), customers, and money in / out.
export default function ServiceReportsPage() {
  const [view, setView] = useState<'staff' | 'customers' | 'money'>('staff');
  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="flex gap-1 border-b bg-white px-4 pt-3 sm:px-6">
        {([['staff', 'Staff performance'], ['customers', 'Customers'], ['money', 'Money in / out']] as const).map(([k, l]) => (
          <button
            key={k}
            onClick={() => setView(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${view === k ? 'border-red-700 text-red-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {view === 'money' ? (
          <MoneyReport />
        ) : view === 'customers' ? (
          <div className="h-full overflow-auto p-4 sm:p-6">
            <h1 className="mb-3 flex items-center gap-2 text-xl font-bold text-gray-900"><Users className="h-5 w-5 text-red-700" /> Customers</h1>
            <CustomerServiceReport />
          </div>
        ) : (
          <div className="h-full overflow-auto p-4 sm:p-6">
            <h1 className="mb-3 flex items-center gap-2 text-xl font-bold text-gray-900"><BarChart2 className="h-5 w-5 text-red-700" /> Staff performance</h1>
            <StaffPerformance />
          </div>
        )}
      </div>
    </div>
  );
}
