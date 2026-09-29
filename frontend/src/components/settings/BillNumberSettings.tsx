'use client';

import React, { useEffect, useState } from 'react';
import { Hash, Save, ShieldCheck } from 'lucide-react';
import api from '@/lib/api';

type SeqKey = 'GST_SALES' | 'SALES' | 'SERVICE' | 'CARD';
interface Sequence { key: SeqKey; fy: string; next: number }

const LABELS: Record<SeqKey, { title: string; hint: (fy: string) => string }> = {
  GST_SALES: { title: 'GST tax invoice', hint: (fy) => `Restarts every 1 April · FY ${fy}` },
  SALES:     { title: 'Sales bill (no GST)', hint: () => 'Runs continuously' },
  SERVICE:   { title: 'Service bill', hint: () => 'Runs continuously' },
  CARD:      { title: 'Customer card no (Customer ID)', hint: () => 'Next number for new customers' },
};

// "Next number" for each printed series — lets the owner carry on from the
// last number in their paper bill books instead of restarting at 001.
export function BillNumberSettings({ canEdit, showService }: { canEdit: boolean; showService: boolean }) {
  const [rows, setRows] = useState<Sequence[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.get<Sequence[]>('/settings/sequences').then(({ data }) => {
      setRows(data);
      setDraft(Object.fromEntries(data.map((r) => [r.key, String(r.next)])));
    }).catch(() => setRows([]));
  }, []);

  // Card numbers apply to every customer; the service series only with the service module.
  const visible = rows.filter((r) => showService || r.key !== 'SERVICE');
  const [assigning, setAssigning] = useState(false);

  const assignCards = async () => {
    setAssigning(true);
    setMessage(null);
    try {
      const { data } = await api.post<{ assigned: number }>('/customers/assign-card-numbers');
      setMessage({ ok: true, text: data.assigned ? `Card numbers given to ${data.assigned} customer(s)` : 'Every customer already has a card number' });
    } catch (e: any) {
      setMessage({ ok: false, text: e?.response?.data?.message || 'Could not assign card numbers' });
    } finally {
      setAssigning(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const body: Record<string, number> = {};
      for (const r of visible) {
        const n = parseInt(draft[r.key], 10);
        if (!Number.isInteger(n) || n < 1) throw new Error(`${LABELS[r.key].title}: enter a number of 1 or more`);
        if (n !== r.next) body[r.key] = n;
      }
      const { data } = await api.patch<Sequence[]>('/settings/sequences', body);
      setRows(data);
      setMessage({ ok: true, text: 'Saved' });
    } catch (e: any) {
      setMessage({ ok: false, text: e?.response?.data?.message || e.message || 'Could not save' });
    } finally {
      setSaving(false);
    }
  };

  if (visible.length === 0) return null;

  return (
    <div className="bg-white rounded-xl border p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Hash className="h-5 w-5 text-red-700" />
        <h2 className="font-semibold text-gray-900">Bill Numbers</h2>
      </div>
      <p className="text-xs text-gray-500">
        The next number each new bill will get. Set it to continue from your paper bill book.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {visible.map((r) => (
          <label key={r.key} className="block">
            <span className="block text-sm font-medium text-gray-700 mb-1">{LABELS[r.key].title}</span>
            <input
              type="number"
              min={1}
              disabled={!canEdit}
              value={draft[r.key] ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.value }))}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 disabled:bg-gray-50"
            />
            <span className="text-xs text-gray-400">{LABELS[r.key].hint(r.fy)}</span>
          </label>
        ))}
      </div>
      {message && <p className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
      <MissingNumbers series={visible.filter((r) => r.key !== 'CARD').map((r) => r.key)} />
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <button onClick={save} disabled={saving}
            className="flex items-center gap-2 px-4 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:opacity-50">
            <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save Bill Numbers'}
          </button>
          <button onClick={assignCards} disabled={assigning}
            className="px-4 py-2 border rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            title="Gives the next card number to every customer who doesn't have one (in the order they joined)">
            {assigning ? 'Assigning…' : 'Assign card numbers to customers without one'}
          </button>
        </div>
      )}
    </div>
  );
}

// Terms block printed at the bottom of the warranty card (the client's card
// has these in Tamil — working hours, free-service count, filter schedule…).
export function WarrantyCardSettings({ initial, canEdit }: { initial: string; canEdit: boolean }) {
  const [terms, setTerms] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => setTerms(initial), [initial]);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await api.patch('/settings/store', { warrantyCardTerms: terms });
      setMessage({ ok: true, text: 'Saved' });
    } catch (e: any) {
      setMessage({ ok: false, text: e?.response?.data?.message || 'Could not save' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border p-6 space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-red-700" />
        <h2 className="font-semibold text-gray-900">Warranty Card</h2>
      </div>
      <label className="block">
        <span className="block text-sm font-medium text-gray-700 mb-1">Customer terms printed on the card</span>
        <textarea
          rows={6}
          disabled={!canEdit}
          value={terms}
          onChange={(e) => setTerms(e.target.value)}
          placeholder={'வேலை நேரம் : காலை 9.00 மணி முதல் மாலை 6.00 மணி வரை மட்டுமே.\nவாரண்டி காலம் 1 வருடம்…'}
          className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 disabled:bg-gray-50"
        />
        <span className="text-xs text-gray-400">One point per line. Tamil or English.</span>
      </label>
      {message && <p className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
      {canEdit && (
        <button onClick={save} disabled={saving}
          className="flex items-center gap-2 px-4 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:opacity-50">
          <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save Terms'}
        </button>
      )}
    </div>
  );
}

interface Gaps { series: SeqKey; fy: string; first: string | null; last: string | null; missing: string[]; missingCount: number }

// Numbers never used between the first and last bill of each series — e.g.
// paper service bills a technician hasn't handed in yet.
function MissingNumbers({ series }: { series: SeqKey[] }) {
  const [gaps, setGaps] = useState<Gaps[] | null>(null);
  const [open, setOpen] = useState(false);
  const key = series.join(',');

  useEffect(() => {
    if (!open) return;
    Promise.all(key.split(',').filter(Boolean).map((s) => api.get<Gaps>('/billing/bill-numbers/gaps', { params: { series: s } }).then((r) => r.data)))
      .then(setGaps)
      .catch(() => setGaps([]));
  }, [open, key]);

  return (
    <div className="rounded-lg border">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium text-gray-700">
        Missing bill numbers
        <span className="text-xs text-gray-400">{open ? 'Hide' : 'Check'}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t px-3 py-2 text-sm">
          {gaps === null ? <p className="text-gray-400">Checking…</p> : gaps.map((g) => (
            <div key={g.series}>
              <p className="font-medium text-gray-800">
                {LABELS[g.series].title}
                {g.first && <span className="ml-1 text-xs font-normal text-gray-500">No. {g.first} – {g.last}</span>}
              </p>
              {g.missingCount === 0 ? (
                <p className="text-xs text-green-700">{g.first ? 'No gaps' : 'No bills yet'}</p>
              ) : (
                <p className="text-xs text-amber-800">
                  {g.missingCount} missing: {g.missing.join(', ')}{g.missingCount > g.missing.length ? '…' : ''}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
