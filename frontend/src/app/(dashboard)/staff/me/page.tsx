'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { STATUS, Statement, StatementView, monthName } from '@/components/staff/StatementView';
import { ExpenseModal } from '@/components/staff/StaffForms';

const shiftMonth = (m: string, by: number) => { const d = new Date(`${m}-01T00:00:00`); d.setMonth(d.getMonth() + by); return localDateString(d).slice(0, 7); };

// A staff member's own page: mark today, claim an expense, see their pay.
export default function MyPayPage() {
  const [month, setMonth] = useState(localDateString().slice(0, 7));
  const [st, setSt] = useState<Statement | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    api.get<Statement>('/staff/me/statement', { params: { month } }).then(({ data }) => setSt(data)).catch(() => setSt(null));
  }, [month]);
  useEffect(() => { load(); }, [load]);

  const today = localDateString();
  const todayMark = st?.attendance.find((a) => a.date === today);
  const mark = async (status: 'PRESENT' | 'HALF_DAY') => {
    setMessage(null);
    try {
      await api.post('/staff/me/attendance', { status });
      setMessage({ ok: true, text: `Marked ${STATUS[status].label.toLowerCase()} — the office will confirm it.` });
      load();
    } catch (e: any) {
      setMessage({ ok: false, text: e?.response?.data?.message || 'Could not mark attendance' });
    }
  };
  const withdraw = async (id: string) => {
    if (!window.confirm('Withdraw this claim?')) return;
    try { await api.delete(`/staff/me/expenses/${id}`); load(); }
    catch (e: any) { setMessage({ ok: false, text: e?.response?.data?.message || 'Only a claim still waiting can be withdrawn' }); }
  };

  return (
    <div className="h-full overflow-auto bg-gray-50">
      <div className="border-b bg-white px-4 py-4 sm:px-6">
        <h1 className="text-xl font-bold text-gray-900">My Attendance &amp; Pay</h1>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {todayMark?.confirmed ? (
            <span className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">Today: {STATUS[todayMark.status].label} (confirmed)</span>
          ) : (
            <>
              <button onClick={() => mark('PRESENT')} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${todayMark?.status === 'PRESENT' ? 'bg-green-600 text-white' : 'border border-green-600 text-green-700 hover:bg-green-50'}`}>
                <CalendarCheck className="h-4 w-4" /> Present today
              </button>
              <button onClick={() => mark('HALF_DAY')} className={`rounded-lg px-3 py-2 text-sm font-semibold ${todayMark?.status === 'HALF_DAY' ? 'bg-amber-500 text-white' : 'border border-amber-500 text-amber-700 hover:bg-amber-50'}`}>
                Half day today
              </button>
              {todayMark && <span className="text-xs text-gray-500">waiting for the office to confirm</span>}
            </>
          )}
          <button onClick={() => setClaiming(true)} className="ml-auto flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"><Plus className="h-4 w-4" /> Claim expense</button>
        </div>
        {message && <p className={`mt-2 text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
        <div className="mt-3 flex items-center gap-2">
          <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="rounded-lg border p-2 hover:bg-gray-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-36 text-center font-semibold">{monthName(month)}</span>
          <button onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= today.slice(0, 7)} aria-label="Next month" className="rounded-lg border p-2 hover:bg-gray-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        {st ? <StatementView st={st} onDeleteExpense={withdraw} /> : <p className="text-sm text-gray-400">Loading…</p>}
      </div>
      {claiming && <ExpenseModal url="/staff/me/expenses" title="Claim an expense" onClose={() => setClaiming(false)} onSaved={() => { setClaiming(false); setMessage({ ok: true, text: 'Claim sent — the office will approve it.' }); load(); }} />}
    </div>
  );
}
