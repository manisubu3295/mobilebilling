'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, Check, ChevronLeft, ChevronRight, Users, Wallet, X } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { STATUS, money, monthName } from '@/components/staff/StatementView';
import { PayRulesCard } from '@/components/staff/PayRules';
import { useAuthStore } from '@/store/auth.store';

type Status = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'LEAVE';
interface RegisterRow { userId: string; name: string; role: string; status: Status | null; hours: number | null; hourly: boolean; confirmed: boolean | null; note: string | null; id: string | null }
interface SummaryRow {
  userId: string; name: string; role: string; pay: string | null;
  counts: { present: number; halfDay: number; absent: number; leave: number; pending: number };
  opening: number; earned: number; paid: number; closing: number;
}
type Tab = 'ATTENDANCE' | 'PAY' | 'APPROVE';

const ROLE: Record<string, string> = { STORE_MANAGER: 'Manager', BILLING_CLERK: 'Billing', INVENTORY_MANAGER: 'Inventory', SERVICE_STAFF: 'Technician' };
const shiftMonth = (m: string, by: number) => { const d = new Date(`${m}-01T00:00:00`); d.setMonth(d.getMonth() + by); return localDateString(d).slice(0, 7); };

// Staff & Pay: daily attendance register, everyone's pay and balance for a
// month, and staff requests (self-marked attendance, expense claims) to approve.
export default function StaffPage() {
  const [tab, setTab] = useState<Tab>('ATTENDANCE');
  const [pendingCount, setPendingCount] = useState(0);

  const loadPending = useCallback(() => {
    Promise.all([api.get('/staff/attendance/pending'), api.get('/staff/expenses/pending')])
      .then(([a, e]) => setPendingCount(a.data.length + e.data.length))
      .catch(() => setPendingCount(0));
  }, []);
  useEffect(() => { loadPending(); }, [loadPending]);

  return (
    <div className="h-full overflow-auto bg-gray-50">
      <div className="border-b bg-white px-4 pt-4 sm:px-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900"><Users className="h-5 w-5 text-red-700" /> Staff &amp; Pay</h1>
        <div className="mt-3 flex gap-4 overflow-x-auto">
          {([['ATTENDANCE', 'Attendance'], ['PAY', 'Pay & balance'], ['APPROVE', 'To approve']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={`shrink-0 border-b-2 py-2.5 text-sm font-medium ${tab === k ? 'border-red-700 text-red-700' : 'border-transparent text-gray-500 hover:text-gray-900'}`}>
              {l}
              {k === 'APPROVE' && pendingCount > 0 && <span className="ml-1.5 rounded-full bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-600">{pendingCount}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        {tab === 'ATTENDANCE' && <AttendanceRegister onChanged={loadPending} />}
        {tab === 'PAY' && <PaySummary />}
        {tab === 'APPROVE' && <Approvals onChanged={loadPending} />}
      </div>
    </div>
  );
}

function AttendanceRegister({ onChanged }: { onChanged: () => void }) {
  const [date, setDate] = useState(localDateString());
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [draft, setDraft] = useState<Record<string, Status | null>>({});
  const [hours, setHours] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    setRows(null);
    api.get('/staff/attendance', { params: { date } }).then(({ data }) => {
      setRows(data.staff);
      setDraft(Object.fromEntries(data.staff.map((r: RegisterRow) => [r.userId, r.status])));
      setHours(Object.fromEntries(data.staff.map((r: RegisterRow) => [r.userId, r.hours ? String(r.hours) : ''])));
    }).catch(() => setRows([]));
  }, [date]);
  useEffect(() => { load(); setMessage(null); }, [load]);

  const hoursOf = (id: string) => (hours[id]?.trim() ? parseFloat(hours[id]) : null);
  const changed = (rows ?? []).filter((r) => draft[r.userId] !== r.status || (r.status && r.confirmed === false) || (r.hourly && hoursOf(r.userId) !== r.hours));
  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      // Hours typed without a mark count as present.
      await api.put('/staff/attendance', {
        date,
        entries: changed.map((r) => ({
          userId: r.userId,
          status: draft[r.userId] ?? (r.hourly && hoursOf(r.userId) ? 'PRESENT' : null),
          ...(r.hourly ? { hours: hoursOf(r.userId) } : {}),
        })),
      });
      setMessage({ ok: true, text: 'Saved' });
      load();
      onChanged();
    } catch (e: any) {
      setMessage({ ok: false, text: e?.response?.data?.message || 'Could not save' });
    } finally {
      setSaving(false);
    }
  };
  const shiftDay = (by: number) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() + by); setDate(localDateString(d)); };
  const allPresent = () => setDraft((d) => Object.fromEntries(Object.keys(d).map((k) => [k, d[k] ?? 'PRESENT'])));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => shiftDay(-1)} aria-label="Previous day" className="rounded-lg border bg-white p-2 hover:bg-gray-50"><ChevronLeft className="h-4 w-4" /></button>
        <input type="date" value={date} max={localDateString()} onChange={(e) => e.target.value && setDate(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5 text-sm" aria-label="Date" />
        <button onClick={() => shiftDay(1)} disabled={date >= localDateString()} aria-label="Next day" className="rounded-lg border bg-white p-2 hover:bg-gray-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
        <button onClick={allPresent} className="ml-auto rounded-lg border bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">Mark rest present</button>
      </div>
      {rows === null ? <p className="text-sm text-gray-400">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-white py-8 text-center text-sm text-gray-400">No staff users yet — add them from Users.</p>
      ) : (
        <div className="divide-y rounded-xl border bg-white">
          {rows.map((r) => (
            <div key={r.userId} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link href={`/staff/${r.userId}`} className="font-medium text-gray-900 hover:underline">{r.name}</Link>
                <p className="text-xs text-gray-500">
                  {ROLE[r.role] ?? r.role}
                  {r.status && r.confirmed === false && <span className="ml-1 text-amber-700">· marked self as {STATUS[r.status].label.toLowerCase()} — save to confirm</span>}
                </p>
              </div>
              {r.hourly && (
                <label className="flex items-center gap-1 text-xs text-gray-500">
                  <input
                    type="number" min={0} max={24} step="0.5" inputMode="decimal"
                    value={hours[r.userId] ?? ''}
                    onChange={(e) => setHours((h) => ({ ...h, [r.userId]: e.target.value }))}
                    aria-label={`Hours of ${r.name}`}
                    placeholder="0"
                    className="h-9 w-16 rounded-lg border px-2 text-sm text-gray-900"
                  />
                  hrs
                </label>
              )}
              <div className="flex gap-1" role="radiogroup" aria-label={`Attendance of ${r.name}`}>
                {(Object.keys(STATUS) as Status[]).map((s) => (
                  <button
                    key={s}
                    role="radio"
                    aria-checked={draft[r.userId] === s}
                    title={STATUS[s].label}
                    onClick={() => setDraft((d) => ({ ...d, [r.userId]: d[r.userId] === s ? null : s }))}
                    className={`h-9 w-9 rounded-lg border text-sm font-bold ${draft[r.userId] === s ? STATUS[s].tone : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                  >
                    {STATUS[s].short}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving || changed.length === 0} className="flex items-center gap-1.5 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-40">
          <CalendarCheck className="h-4 w-4" /> {saving ? 'Saving…' : `Save attendance${changed.length ? ` (${changed.length})` : ''}`}
        </button>
        {message && <span className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</span>}
        <span className="text-xs text-gray-500">P present · ½ half day · A absent · L leave</span>
      </div>
    </div>
  );
}

function PaySummary() {
  const [month, setMonth] = useState(localDateString().slice(0, 7));
  const [data, setData] = useState<{ staff: SummaryRow[]; totals: { earned: number; paid: number; closing: number } } | null>(null);
  const [reload, setReload] = useState(0);
  const isOwner = useAuthStore((s) => s.user?.role === 'SUPER_ADMIN');
  useEffect(() => {
    setData(null);
    api.get('/staff/summary', { params: { month } }).then(({ data }) => setData(data)).catch(() => setData({ staff: [], totals: { earned: 0, paid: 0, closing: 0 } }));
  }, [month, reload]);
  return (
    <div className="space-y-3">
      <PayRulesCard canEdit={isOwner} onSaved={() => setReload((n) => n + 1)} />
      <div className="flex items-center gap-2">
        <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="rounded-lg border bg-white p-2 hover:bg-gray-50"><ChevronLeft className="h-4 w-4" /></button>
        <span className="min-w-36 text-center font-semibold">{monthName(month)}</span>
        <button onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= localDateString().slice(0, 7)} aria-label="Next month" className="rounded-lg border bg-white p-2 hover:bg-gray-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
      </div>
      {!data ? <p className="text-sm text-gray-400">Loading…</p> : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border bg-white p-3"><p className="text-xs text-gray-500">Earned</p><p className="text-lg font-bold">{money(data.totals.earned)}</p></div>
            <div className="rounded-xl border bg-white p-3"><p className="text-xs text-gray-500">Paid</p><p className="text-lg font-bold">{money(data.totals.paid)}</p></div>
            <div className="rounded-xl border bg-white p-3"><p className="text-xs text-gray-500">Balance to pay</p><p className="text-lg font-bold text-red-700">{money(data.totals.closing)}</p></div>
          </div>
          <div className="divide-y rounded-xl border bg-white">
            {data.staff.map((r) => (
              <Link key={r.userId} href={`/staff/${r.userId}?month=${month}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-gray-900">{r.name} <span className="text-xs font-normal text-gray-500">{ROLE[r.role] ?? r.role}</span></p>
                  <p className="text-xs text-gray-500">
                    {r.pay ?? <span className="text-amber-700">Pay not set</span>} · {r.counts.present}P {r.counts.halfDay}½ {r.counts.absent}A {r.counts.leave}L
                    {r.counts.pending > 0 && <span className="text-amber-700"> · {r.counts.pending} to confirm</span>}
                  </p>
                </div>
                <div className="text-right text-sm">
                  <p>Earned {money(r.earned)} · Paid {money(r.paid)}</p>
                  <p className={`font-bold ${r.closing >= 0 ? 'text-red-700' : 'text-green-700'}`}>{r.closing >= 0 ? 'To pay' : 'Advance'} {money(Math.abs(r.closing))}</p>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Approvals({ onChanged }: { onChanged: () => void }) {
  const [att, setAtt] = useState<any[] | null>(null);
  const [exp, setExp] = useState<any[] | null>(null);
  const load = useCallback(() => {
    api.get('/staff/attendance/pending').then(({ data }) => setAtt(data)).catch(() => setAtt([]));
    api.get('/staff/expenses/pending').then(({ data }) => setExp(data)).catch(() => setExp([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { await fn(); load(); onChanged(); };
  const d = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  return (
    <div className="space-y-4">
      <section>
        <h2 className="mb-2 text-sm font-semibold text-gray-800">Attendance marked by staff</h2>
        {att === null ? <p className="text-sm text-gray-400">Loading…</p> : att.length === 0 ? <p className="text-sm text-gray-400">Nothing waiting</p> : (
          <div className="divide-y rounded-xl border bg-white">
            {att.map((a) => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1"><b>{a.user.name}</b> · {d(a.date)} · {STATUS[a.status].label}{a.note && <span className="text-gray-500"> · {a.note}</span>}</span>
                <button onClick={() => act(() => api.patch(`/staff/attendance/${a.id}/confirm`))} className="flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white"><Check className="h-3.5 w-3.5" /> Confirm</button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold text-gray-800">Expense claims</h2>
        {exp === null ? <p className="text-sm text-gray-400">Loading…</p> : exp.length === 0 ? <p className="text-sm text-gray-400">Nothing waiting</p> : (
          <div className="divide-y rounded-xl border bg-white">
            {exp.map((e) => (
              <div key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1"><b>{e.user.name}</b> · {d(e.date)} · {e.category.toLowerCase()}{e.note && <span className="text-gray-500"> · {e.note}</span>}</span>
                <span className="font-semibold">{money(Number(e.amount))}</span>
                <button onClick={() => act(() => api.patch(`/staff/expenses/${e.id}`, { status: 'APPROVED' }))} className="flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white"><Wallet className="h-3.5 w-3.5" /> Approve</button>
                <button onClick={() => act(() => api.patch(`/staff/expenses/${e.id}`, { status: 'REJECTED' }))} className="flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600"><X className="h-3.5 w-3.5" /> Reject</button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
