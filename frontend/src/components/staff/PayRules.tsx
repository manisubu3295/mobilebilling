'use client';

import React, { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import api from '@/lib/api';

export interface PayRules {
  absentCut: boolean;
  halfDayCut: boolean;
  halfDayAllowance: boolean;
  leavePaid: boolean;
  prorateMonth: boolean;
}

export const PAY_RULES: Array<{ key: keyof PayRules; label: string; on: string; off: string }> = [
  { key: 'absentCut', label: 'Absent day cuts salary', on: 'One day’s salary is taken off', off: 'No cut for absent days' },
  { key: 'halfDayCut', label: 'Half day cuts salary', on: 'Half a day’s salary is taken off', off: 'No cut for half days' },
  { key: 'halfDayAllowance', label: 'Half day gets half allowance', on: 'Half the daily allowance is paid', off: 'No allowance for half days' },
  { key: 'leavePaid', label: 'Leave is paid', on: 'Leave days are paid (no cut, no allowance)', off: 'Leave cuts one day’s salary, like absent' },
  { key: 'prorateMonth', label: 'Count salary up to today', on: 'This month’s salary grows day by day', off: 'Full month’s salary counted from the 1st' },
];

// Short wording of the rules in force, for statements.
export const rulesText = (r: PayRules) => [
  r.absentCut ? 'absent cuts a day' : 'no absent cut',
  r.halfDayCut ? 'half day cuts ½ day' : 'no half-day cut',
  r.halfDayAllowance ? 'half day gets ½ allowance' : 'no allowance for half day',
  r.leavePaid ? 'leave paid' : 'leave cuts a day',
  r.prorateMonth ? 'salary counted to date' : 'full month salary',
].join(' · ');

// Staff & Pay → Pay rules: switch each attendance rule on or off for the shop.
// Only the owner can change them; managers can see them.
export function PayRulesCard({ canEdit, onSaved }: { canEdit: boolean; onSaved: () => void }) {
  const [rules, setRules] = useState<PayRules | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/staff/pay-rules').then(({ data }) => setRules(data)).catch(() => setError('Could not load the pay rules')); }, []);

  const toggle = async (key: keyof PayRules) => {
    if (!rules || !canEdit) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await api.put('/staff/pay-rules', { [key]: !rules[key] });
      setRules(data);
      onSaved();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="rounded-xl border bg-white">
      <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm font-semibold text-gray-800">
        <SlidersHorizontal className="h-4 w-4 shrink-0 text-red-700" /> Pay rules
        {rules && <span className="truncate text-xs font-normal text-gray-500">{rulesText(rules)}</span>}
      </summary>
      <div className="divide-y border-t">
        {!rules ? <p className="px-4 py-3 text-sm text-gray-400">{error || 'Loading…'}</p> : PAY_RULES.map((r) => (
          <div key={r.key} className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-gray-900">{r.label}</span>
              <span className="block text-xs text-gray-500">{rules[r.key] ? r.on : r.off}</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={rules[r.key]}
              aria-label={r.label}
              disabled={!canEdit || saving}
              onClick={() => toggle(r.key)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${rules[r.key] ? 'bg-green-600' : 'bg-gray-300'}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${rules[r.key] ? 'left-[22px]' : 'left-0.5'}`} />
            </button>
          </div>
        ))}
        {rules && (
          <p className="px-4 py-2.5 text-xs text-gray-500">
            {canEdit ? 'Changes apply to every month’s figures and balances straight away.' : 'Only the owner can change these.'}
            {error && <span className="ml-2 text-red-600">{error}</span>}
          </p>
        )}
      </div>
    </details>
  );
}
