'use client';

import React from 'react';
import { Printer, Trash2 } from 'lucide-react';
import { openPrintPreview } from '@/store/print.store';
import { PayRules, rulesText } from './PayRules';

export interface Statement {
  staff: { id: string; name: string; role: string; phone: string | null };
  profile: {
    monthlySalary: number | null; dailyAllowance: number | null; hourlyRate?: number | null;
    perVisitRate?: number | null; serviceBillPercent?: number | null; workingDays: number; startDate: string;
  } | null;
  month: string;
  rules?: PayRules;
  attendance: Array<{ id: string; date: string; status: 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'LEAVE'; hours?: number | null; confirmed: boolean; note: string | null }>;
  counts: { present: number; halfDay: number; absent: number; leave: number; pending: number; unmarked: number };
  salary: { monthly: number; perDay: number; eligibleDays: number; base: number; deduction: number; earned: number };
  allowance: { rate: number; days: number; earned: number };
  hourly?: { rate: number; hours: number; earned: number };
  perVisit?: { rate: number; visits: number; earned: number };
  billShare?: { percent: number; bills: number; billsTotal: number; earned: number };
  expenses: Array<{ id: string; source: 'CLAIM' | 'VISIT'; date: string; amount: number; category: string; note: string | null; status: 'PENDING' | 'APPROVED' | 'REJECTED' }>;
  payments: Array<{ id: string; date: string; amount: number; kind: string; mode: string | null; note: string | null }>;
  totals: { opening: number; salary: number; allowance: number; expenses: number; earned: number; paid: number; closing: number };
}

export const STATUS: Record<string, { short: string; label: string; tone: string }> = {
  PRESENT: { short: 'P', label: 'Present', tone: 'bg-green-600 text-white' },
  HALF_DAY: { short: '½', label: 'Half day', tone: 'bg-amber-500 text-white' },
  ABSENT: { short: 'A', label: 'Absent', tone: 'bg-red-600 text-white' },
  LEAVE: { short: 'L', label: 'Leave', tone: 'bg-blue-600 text-white' },
};
const CATEGORY: Record<string, string> = { PETROL: 'Petrol', TRAVEL: 'Travel', FOOD: 'Food', SPARES: 'Spares', OTHER: 'Other', VISIT: 'Service visit' };
const KIND: Record<string, string> = { ADVANCE: 'Advance', SALARY: 'Salary', SETTLEMENT: 'Settlement', OTHER: 'Other' };

export const money = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dshort = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
export const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

// Month calendar of attendance marks.
function Calendar({ st }: { st: Statement }) {
  const first = new Date(`${st.month}-01T00:00:00`);
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first
  const byDate = new Map(st.attendance.map((a) => [a.date, a]));
  const cells: Array<number | null> = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  return (
    <div className="grid grid-cols-7 gap-1 text-center text-xs">
      {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <div key={d} className="font-medium text-gray-400">{d}</div>)}
      {cells.map((n, i) => {
        if (!n) return <div key={i} />;
        const date = `${st.month}-${String(n).padStart(2, '0')}`;
        const a = byDate.get(date);
        const s = a && STATUS[a.status];
        return (
          <div
            key={i}
            title={a ? `${s!.label}${a.confirmed ? '' : ' (waiting for confirmation)'}${a.note ? ` — ${a.note}` : ''}` : 'Not marked'}
            className={`flex h-9 flex-col items-center justify-center rounded ${s ? s.tone : 'bg-gray-100 text-gray-400'} ${a && !a.confirmed ? 'opacity-50 ring-2 ring-dashed ring-gray-400' : ''}`}
          >
            <span className="leading-none">{n}</span>
            {s && <span className="text-[10px] font-bold leading-none">{s.short}</span>}
          </div>
        );
      })}
    </div>
  );
}

// A staff member's month: attendance, pay worked out, expenses, payments and
// the balance carried forward.
export function StatementView({ st, onDeleteExpense, onDeletePayment }: {
  st: Statement;
  onDeleteExpense?: (id: string) => void;
  onDeletePayment?: (id: string) => void;
}) {
  const t = st.totals;
  const owed = t.closing >= 0;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Brought forward" value={money(t.opening)} />
        <Tile label={`Earned in ${monthName(st.month).split(' ')[0]}`} value={money(t.earned)} sub="salary + allowance + expenses" />
        <Tile label="Paid" value={money(t.paid)} />
        <Tile label={owed ? 'Balance to pay' : 'Paid in advance'} value={money(Math.abs(t.closing))} tone={owed ? 'text-red-700' : 'text-green-700'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold text-gray-800">Attendance</h3>
          <Calendar st={st} />
          <p className="mt-2 text-xs text-gray-600">
            {st.counts.present} present · {st.counts.halfDay} half day · {st.counts.absent} absent · {st.counts.leave} leave
            {st.counts.pending > 0 && <span className="text-amber-700"> · {st.counts.pending} waiting for confirmation</span>}
          </p>
        </section>
        <section className="rounded-xl border bg-white p-4 text-sm">
          <h3 className="mb-2 font-semibold text-gray-800">Pay worked out</h3>
          {!st.profile ? (
            <p className="text-gray-500">No salary or allowance set for this staff member.</p>
          ) : (
            <div className="space-y-1.5">
              {st.salary.monthly > 0 && (
                <>
                  <Row label={`Salary ${money(st.salary.monthly)}/month · ${st.salary.eligibleDays} day(s) counted`} value={money(st.salary.base)} />
                  {st.salary.deduction > 0 && <Row label={`Attendance cut (${money(st.salary.perDay)} a day)`} value={'− ' + money(st.salary.deduction)} />}
                </>
              )}
              {st.allowance.rate > 0 && <Row label={`Daily allowance ${money(st.allowance.rate)} × ${st.allowance.days} day(s)`} value={money(st.allowance.earned)} />}
              {!!st.hourly?.rate && <Row label={`Hourly ${money(st.hourly.rate)} × ${st.hourly.hours} hour(s)`} value={money(st.hourly.earned)} />}
              {!!st.perVisit?.rate && <Row label={`Service visits ${money(st.perVisit.rate)} × ${st.perVisit.visits}`} value={money(st.perVisit.earned)} />}
              {!!st.billShare?.percent && <Row label={`${st.billShare.percent}% of ${st.billShare.bills} service bill(s) (${money(st.billShare.billsTotal)})`} value={money(st.billShare.earned)} />}
              <Row label="Expenses" value={money(t.expenses)} />
              <div className="flex justify-between border-t pt-1.5 font-semibold"><span>Earned this month</span><span>{money(t.earned)}</span></div>
              <Row label="Paid this month" value={'− ' + money(t.paid)} />
              <Row label="Brought forward" value={money(t.opening)} />
              <div className={`flex justify-between border-t pt-1.5 text-base font-bold ${owed ? 'text-red-700' : 'text-green-700'}`}>
                <span>{owed ? 'Balance to pay' : 'Paid in advance'}</span><span>{money(Math.abs(t.closing))}</span>
              </div>
              {st.rules && <p className="pt-1 text-xs text-gray-500">Pay rules: {rulesText(st.rules)}</p>}
            </div>
          )}
        </section>
      </div>

      <section className="rounded-xl border bg-white p-4">
        <h3 className="mb-2 text-sm font-semibold text-gray-800">Expenses ({st.expenses.length})</h3>
        {st.expenses.length === 0 ? <p className="text-sm text-gray-400">None this month</p> : (
          <ul className="divide-y text-sm">
            {st.expenses.map((e) => (
              <li key={`${e.source}-${e.id}`} className="flex items-center gap-2 py-1.5">
                <span className="w-16 shrink-0 text-xs text-gray-500">{dshort(e.date)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {CATEGORY[e.category] ?? e.category}{e.note && <span className="text-gray-500"> · {e.note}</span>}
                  {e.status !== 'APPROVED' && <span className={`ml-1 rounded-full px-1.5 py-0.5 text-xs ${e.status === 'PENDING' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700 line-through'}`}>{e.status === 'PENDING' ? 'waiting' : 'rejected'}</span>}
                </span>
                <span className={`shrink-0 font-medium ${e.status === 'APPROVED' ? '' : 'text-gray-400'}`}>{money(e.amount)}</span>
                {onDeleteExpense && e.source === 'CLAIM' && (
                  <button onClick={() => onDeleteExpense(e.id)} aria-label="Delete expense" className="text-gray-300 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border bg-white p-4">
        <h3 className="mb-2 text-sm font-semibold text-gray-800">Payments given ({st.payments.length})</h3>
        {st.payments.length === 0 ? <p className="text-sm text-gray-400">None this month</p> : (
          <ul className="divide-y text-sm">
            {st.payments.map((p) => (
              <li key={p.id} className="flex items-center gap-2 py-1.5">
                <span className="w-16 shrink-0 text-xs text-gray-500">{dshort(p.date)}</span>
                <span className="min-w-0 flex-1 truncate">{KIND[p.kind] ?? p.kind}{p.mode && ` · ${p.mode.replace('_', ' ').toLowerCase()}`}{p.note && <span className="text-gray-500"> · {p.note}</span>}</span>
                <span className="shrink-0 font-medium">{money(p.amount)}</span>
                {onDeletePayment && (
                  <button onClick={() => onDeletePayment(p.id)} aria-label="Delete payment" className="text-gray-300 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-white p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-lg font-bold ${tone ?? 'text-gray-900'}`}>{value}</p>
      {sub && <p className="text-[11px] text-gray-400">{sub}</p>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3 text-gray-700"><span>{label}</span><span className="shrink-0">{value}</span></div>;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Printable A4 statement for the month (to hand over / sign on payment).
export function printStatement(st: Statement, storeName: string) {
  const t = st.totals;
  const rows = (list: Array<[string, string, string]>) => list.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td class="n">${esc(c)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Staff statement</title><style>
    body{font-family:Arial,sans-serif;font-size:11pt;color:#111;padding:12mm}@page{size:A4;margin:12mm}@media print{body{padding:0}}
    h1{font-size:16pt;margin:0}h2{font-size:11pt;margin:14px 0 4px;color:#b91c1c;text-transform:uppercase;letter-spacing:.5px}
    table{width:100%;border-collapse:collapse}td,th{padding:4px 6px;border-bottom:1px solid #e5e7eb;text-align:left;font-size:10pt}.n{text-align:right;white-space:nowrap}
    .tot td{font-weight:bold;border-top:2px solid #111}.sign{display:flex;justify-content:space-between;margin-top:22mm}.sign div{width:40%;border-top:1px solid #999;text-align:center;padding-top:4px;font-size:9pt}
  </style></head><body>
    <h1>${esc(storeName)}</h1>
    <p>Staff statement — <b>${esc(st.staff.name)}</b> · ${esc(monthName(st.month))}</p>
    <p>Attendance: ${st.counts.present} present, ${st.counts.halfDay} half day, ${st.counts.absent} absent, ${st.counts.leave} leave</p>
    ${st.rules ? `<p style="font-size:9pt;color:#555">Pay rules: ${esc(rulesText(st.rules))}</p>` : ''}
    <h2>Earned</h2><table>${rows([
      ...(st.salary.monthly ? [['Salary', `${money(st.salary.monthly)}/month, ${st.salary.eligibleDays} day(s)`, money(st.salary.base)] as [string, string, string]] : []),
      ...(st.salary.deduction ? [['Attendance cut', `${money(st.salary.perDay)} a day`, '− ' + money(st.salary.deduction)] as [string, string, string]] : []),
      ...(st.allowance.rate ? [['Daily allowance', `${money(st.allowance.rate)} × ${st.allowance.days}`, money(st.allowance.earned)] as [string, string, string]] : []),
      ...(st.hourly?.rate ? [['Hourly', `${money(st.hourly.rate)} × ${st.hourly.hours} h`, money(st.hourly.earned)] as [string, string, string]] : []),
      ...(st.perVisit?.rate ? [['Service visits', `${money(st.perVisit.rate)} × ${st.perVisit.visits}`, money(st.perVisit.earned)] as [string, string, string]] : []),
      ...(st.billShare?.percent ? [['Service bills', `${st.billShare.percent}% of ${money(st.billShare.billsTotal)}`, money(st.billShare.earned)] as [string, string, string]] : []),
      ...st.expenses.filter((e) => e.status === 'APPROVED').map((e) => [`Expense · ${dshort(e.date)}`, `${CATEGORY[e.category] ?? e.category}${e.note ? ' · ' + e.note : ''}`, money(e.amount)] as [string, string, string]),
    ])}<tr class="tot"><td colspan="2">Earned this month</td><td class="n">${money(t.earned)}</td></tr></table>
    <h2>Paid</h2><table>${rows(st.payments.map((p) => [dshort(p.date), `${KIND[p.kind] ?? p.kind}${p.note ? ' · ' + p.note : ''}`, money(p.amount)] as [string, string, string]))}
    <tr class="tot"><td colspan="2">Paid this month</td><td class="n">${money(t.paid)}</td></tr></table>
    <h2>Balance</h2><table>${rows([['Brought forward', '', money(t.opening)], ['Earned', '', money(t.earned)], ['Paid', '', '− ' + money(t.paid)]])}
    <tr class="tot"><td colspan="2">${t.closing >= 0 ? 'Balance to pay' : 'Paid in advance'}</td><td class="n">${money(Math.abs(t.closing))}</td></tr></table>
    <div class="sign"><div>Staff signature</div><div>For ${esc(storeName)}</div></div>
  </body></html>`;
  openPrintPreview(html, `Statement ${st.staff.name} ${st.month}`);
}

export function PrintStatementButton({ st, storeName }: { st: Statement; storeName: string }) {
  return (
    <button onClick={() => printStatement(st, storeName)} className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
      <Printer className="h-4 w-4" /> Print statement
    </button>
  );
}
