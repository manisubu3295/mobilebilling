'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';

export const EXPENSE_CATEGORIES: Array<[string, string]> = [['PETROL', 'Petrol'], ['TRAVEL', 'Travel'], ['FOOD', 'Food'], ['SPARES', 'Spares'], ['OTHER', 'Other']];

function Shell({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b p-5">
          <h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">{children}</div>
        <div className="flex shrink-0 gap-3 border-t p-5">{footer}</div>
      </div>
    </div>
  );
}

const inputCls = 'w-full rounded-lg border px-3 py-2 text-sm';
const Label = ({ text, children }: { text: string; children: React.ReactNode }) => (
  <label className="block"><span className="mb-1 block text-xs font-medium text-gray-600">{text}</span>{children}</label>
);
const errMsg = (e: any, f: string) => { const m = e?.response?.data?.message; return (Array.isArray(m) ? m.join(', ') : m) || f; };

// Expense for a staff member (admin: approved at once) or a claim (staff: waits for approval).
export function ExpenseModal({ url, title, onClose, onSaved }: { url: string; title: string; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(localDateString());
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('PETROL');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!(parseFloat(amount) >= 1)) { setError('Enter the amount.'); return; }
    setSaving(true); setError('');
    try { await api.post(url, { date, amount: parseFloat(amount), category, note: note.trim() || undefined }); onSaved(); }
    catch (e) { setError(errMsg(e, 'Could not save')); setSaving(false); }
  };
  return (
    <Shell title={title} onClose={onClose} footer={<>
      <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
      <button onClick={save} disabled={saving} className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
    </>}>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <Label text="Date"><input type="date" value={date} max={localDateString()} onChange={(e) => setDate(e.target.value)} className={inputCls} /></Label>
        <Label text="Amount ₹"><input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} autoFocus /></Label>
      </div>
      <Label text="For">
        <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls + ' bg-white'}>
          {EXPENSE_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </Label>
      <Label text="Note"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Kumbakonam → Swamimalai" className={inputCls} /></Label>
    </Shell>
  );
}

// Money given to a staff member.
export function PaymentModal({ userId, name, suggested, onClose, onSaved }: { userId: string; name: string; suggested: number; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(localDateString());
  const [amount, setAmount] = useState(suggested > 0 ? String(Math.round(suggested)) : '');
  const [kind, setKind] = useState('SALARY');
  const [mode, setMode] = useState('CASH');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!(parseFloat(amount) >= 1)) { setError('Enter the amount.'); return; }
    setSaving(true); setError('');
    try { await api.post(`/staff/${userId}/payments`, { date, amount: parseFloat(amount), kind, mode, note: note.trim() || undefined }); onSaved(); }
    catch (e) { setError(errMsg(e, 'Could not save')); setSaving(false); }
  };
  return (
    <Shell title={`Pay ${name}`} onClose={onClose} footer={<>
      <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
      <button onClick={save} disabled={saving} className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save payment'}</button>
    </>}>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <Label text="Date"><input type="date" value={date} max={localDateString()} onChange={(e) => setDate(e.target.value)} className={inputCls} /></Label>
        <Label text="Amount ₹"><input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} /></Label>
        <Label text="Type">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={inputCls + ' bg-white'}>
            <option value="SALARY">Salary</option><option value="ADVANCE">Advance</option><option value="SETTLEMENT">Settlement</option><option value="OTHER">Other</option>
          </select>
        </Label>
        <Label text="Paid by">
          <select value={mode} onChange={(e) => setMode(e.target.value)} className={inputCls + ' bg-white'}>
            <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option>
          </select>
        </Label>
      </div>
      <Label text="Note"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} /></Label>
      {suggested > 0 && <p className="text-xs text-gray-500">Balance to pay is ₹{suggested.toLocaleString('en-IN')} — filled in above; change it for a part payment or advance.</p>}
    </Shell>
  );
}

// How one staff member is paid — any mix of monthly salary, daily allowance,
// hourly rate, fixed ₹ per service visit and % of their service bills.
export function PayProfileModal({ userId, name, profile, onClose, onSaved }: {
  userId: string; name: string;
  profile: {
    monthlySalary: number | null; dailyAllowance: number | null; hourlyRate?: number | null;
    perVisitRate?: number | null; serviceBillPercent?: number | null; workingDays: number; startDate: string;
  } | null;
  onClose: () => void; onSaved: () => void;
}) {
  const [salary, setSalary] = useState(profile?.monthlySalary ? String(profile.monthlySalary) : '');
  const [allowance, setAllowance] = useState(profile?.dailyAllowance ? String(profile.dailyAllowance) : '');
  const [hourly, setHourly] = useState(profile?.hourlyRate ? String(profile.hourlyRate) : '');
  const [perVisit, setPerVisit] = useState(profile?.perVisitRate ? String(profile.perVisitRate) : '');
  const [percent, setPercent] = useState(profile?.serviceBillPercent ? String(profile.serviceBillPercent) : '');
  const [workingDays, setWorkingDays] = useState(String(profile?.workingDays ?? 26));
  const [startDate, setStartDate] = useState(profile?.startDate ?? `${localDateString().slice(0, 7)}-01`);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true); setError('');
    try {
      await api.put(`/staff/${userId}/pay`, {
        monthlySalary: salary.trim() ? parseFloat(salary) : null,
        dailyAllowance: allowance.trim() ? parseFloat(allowance) : null,
        hourlyRate: hourly.trim() ? parseFloat(hourly) : null,
        perVisitRate: perVisit.trim() ? parseFloat(perVisit) : null,
        serviceBillPercent: percent.trim() ? parseFloat(percent) : null,
        workingDays: Math.min(31, Math.max(1, parseInt(workingDays, 10) || 26)),
        startDate,
      });
      onSaved();
    } catch (e) { setError(errMsg(e, 'Could not save')); setSaving(false); }
  };
  return (
    <Shell title={`Pay for ${name}`} onClose={onClose} footer={<>
      <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
      <button onClick={save} disabled={saving} className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
    </>}>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      <p className="text-xs text-gray-500">Fill any that apply — they add up. How absent days, half days and leave change pay is set under Pay rules (Pay &amp; balance tab).</p>
      <div className="grid grid-cols-2 gap-3">
        <Label text="Monthly salary ₹"><input type="number" min={0} value={salary} onChange={(e) => setSalary(e.target.value)} className={inputCls} placeholder="—" /></Label>
        <Label text="Daily allowance ₹"><input type="number" min={0} value={allowance} onChange={(e) => setAllowance(e.target.value)} className={inputCls} placeholder="—" /></Label>
        <Label text="Per hour ₹"><input type="number" min={0} value={hourly} onChange={(e) => setHourly(e.target.value)} className={inputCls} placeholder="—" aria-label="Per hour" /></Label>
        <Label text="Per service visit ₹"><input type="number" min={0} value={perVisit} onChange={(e) => setPerVisit(e.target.value)} className={inputCls} placeholder="—" aria-label="Per service visit" /></Label>
        <Label text="% of their service bills"><input type="number" min={0} max={100} step="0.5" value={percent} onChange={(e) => setPercent(e.target.value)} className={inputCls} placeholder="—" aria-label="Percent of service bills" /></Label>
        <Label text="Working days a month"><input type="number" min={1} max={31} value={workingDays} onChange={(e) => setWorkingDays(e.target.value)} className={inputCls} /></Label>
        <Label text="Pay from"><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} /></Label>
      </div>
    </Shell>
  );
}
