'use client';

import React, { useEffect, useState } from 'react';
import { FileText, Save } from 'lucide-react';
import api from '@/lib/api';
import { BillTerms, TermsKind, clearBillTermsCache } from '@/components/billing/BillTerms';

const BOXES: { kind: TermsKind; label: string; hint: string; service?: boolean }[] = [
  { kind: 'GST_SALES', label: 'GST sales bill', hint: 'Tax invoice' },
  { kind: 'SALES', label: 'Non-GST sales bill', hint: 'Sales bill without GST' },
  { kind: 'SERVICE', label: 'Service bill', hint: 'Technician / service bills', service: true },
  { kind: 'QUOTATION', label: 'Quotation', hint: 'Printed on quotations' },
];

const FIELD: Record<TermsKind, string> = {
  GST_SALES: 'termsGstSales',
  SALES: 'termsSales',
  SERVICE: 'termsService',
  QUOTATION: 'termsQuotation',
};

// Default Terms & Conditions for each kind of bill. Each new bill starts with
// these and the person billing can change them for that one bill.
export function BillTermsSettings({ canEdit, showService }: { canEdit: boolean; showService: boolean }) {
  const [terms, setTerms] = useState<BillTerms | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api.get<BillTerms>('/settings/bill-terms')
      .then(({ data }) => setTerms(data))
      .catch(() => setTerms({ GST_SALES: '', SALES: '', SERVICE: '', QUOTATION: '' }));
  }, []);

  const save = async () => {
    if (!terms) return;
    setSaving(true);
    setMessage(null);
    try {
      await api.patch('/settings/store', Object.fromEntries(BOXES.map((b) => [FIELD[b.kind], terms[b.kind]])));
      clearBillTermsCache();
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
        <FileText className="h-5 w-5 text-red-700" />
        <h2 className="font-semibold text-gray-900">Bill Terms &amp; Conditions</h2>
      </div>
      <p className="text-sm text-gray-500">
        Printed at the bottom of each bill. One condition per line, Tamil or English. New bills start with these and can be
        changed for that one bill; bills already made keep their own terms.
      </p>
      {terms === null ? (
        <p className="text-sm text-gray-400">Loading…</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {BOXES.filter((b) => !b.service || showService).map((b) => (
            <label key={b.kind} className="block">
              <span className="block text-sm font-medium text-gray-700">{b.label}</span>
              <span className="mb-1 block text-xs text-gray-400">{b.hint}</span>
              <textarea
                rows={5}
                disabled={!canEdit}
                value={terms[b.kind]}
                onChange={(e) => setTerms({ ...terms, [b.kind]: e.target.value })}
                placeholder={'Plumbing work + plumbing material extra\nPhysical damage not claim\n1 year annual maintenance'}
                className="w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 disabled:bg-gray-50"
              />
            </label>
          ))}
        </div>
      )}
      {message && <p className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
      {canEdit && (
        <button onClick={save} disabled={saving || terms === null}
          className="flex items-center gap-2 px-4 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:opacity-50">
          <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save Terms'}
        </button>
      )}
    </div>
  );
}
