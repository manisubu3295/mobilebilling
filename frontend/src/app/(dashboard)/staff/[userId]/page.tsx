'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, IndianRupee, Plus, Settings2 } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { useAuthStore } from '@/store/auth.store';
import { PrintStatementButton, Statement, StatementView, monthName } from '@/components/staff/StatementView';
import { ExpenseModal, PayProfileModal, PaymentModal } from '@/components/staff/StaffForms';

const shiftMonth = (m: string, by: number) => { const d = new Date(`${m}-01T00:00:00`); d.setMonth(d.getMonth() + by); return localDateString(d).slice(0, 7); };

export default function StaffStatementPage() {
  return <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}><Inner /></Suspense>;
}

// One staff member's month: attendance, pay, expenses, payments, balance.
function Inner() {
  const { userId } = useParams<{ userId: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuthStore();
  const isOwner = user?.role === 'SUPER_ADMIN';
  const [month, setMonth] = useState(params.get('month') || localDateString().slice(0, 7));
  const [st, setSt] = useState<Statement | null>(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<'pay' | 'expense' | 'payment' | null>(null);

  const load = useCallback(() => {
    api.get<Statement>(`/staff/${userId}/statement`, { params: { month } })
      .then(({ data }) => { setSt(data); setError(''); })
      .catch((e) => setError(e?.response?.data?.message || 'Could not load'));
  }, [userId, month]);
  useEffect(() => { load(); }, [load]);

  const remove = async (url: string, what: string) => {
    if (!window.confirm(`Delete this ${what}?`)) return;
    await api.delete(url);
    load();
  };

  if (error) return <div className="p-6 text-sm text-red-600">{error}</div>;
  if (!st) return <div className="p-6 text-sm text-gray-400">Loading…</div>;

  return (
    <div className="h-full overflow-auto bg-gray-50">
      <div className="border-b bg-white px-4 py-4 sm:px-6">
        <button onClick={() => router.push('/staff')} className="mb-2 flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="h-4 w-4" /> Staff &amp; Pay</button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{st.staff.name}</h1>
            <p className="text-sm text-gray-500">
              {st.profile
                ? [
                    st.profile.monthlySalary && `Salary ₹${st.profile.monthlySalary.toLocaleString('en-IN')}/month`,
                    st.profile.dailyAllowance && `Allowance ₹${st.profile.dailyAllowance}/day`,
                    st.profile.hourlyRate && `₹${st.profile.hourlyRate}/hour`,
                    st.profile.perVisitRate && `₹${st.profile.perVisitRate}/service visit`,
                    st.profile.serviceBillPercent && `${st.profile.serviceBillPercent}% of service bills`,
                  ].filter(Boolean).join(' + ') || 'No pay amounts set'
                : 'Pay not set yet'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isOwner && (
              <button onClick={() => setModal('pay')} className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"><Settings2 className="h-4 w-4" /> Pay settings</button>
            )}
            <button onClick={() => setModal('expense')} className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"><Plus className="h-4 w-4" /> Expense</button>
            <button onClick={() => setModal('payment')} className="flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800"><IndianRupee className="h-4 w-4" /> Record payment</button>
            <PrintStatementButton st={st} storeName={user?.store?.name || 'Store'} />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="rounded-lg border p-2 hover:bg-gray-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-36 text-center font-semibold">{monthName(month)}</span>
          <button onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= localDateString().slice(0, 7)} aria-label="Next month" className="rounded-lg border p-2 hover:bg-gray-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        <StatementView
          st={st}
          onDeleteExpense={(id) => remove(`/staff/expenses/${id}`, 'expense')}
          onDeletePayment={(id) => remove(`/staff/payments/${id}`, 'payment')}
        />
      </div>
      {modal === 'pay' && <PayProfileModal userId={userId} name={st.staff.name} profile={st.profile} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {modal === 'expense' && <ExpenseModal url={`/staff/${userId}/expenses`} title={`Expense — ${st.staff.name}`} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {modal === 'payment' && <PaymentModal userId={userId} name={st.staff.name} suggested={st.totals.closing} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
    </div>
  );
}
