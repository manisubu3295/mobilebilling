'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import api from '@/lib/api';
import { CustomerSearch } from '@/components/billing/CustomerSearch';
import { TechChoice, TechnicianPicker } from '@/components/service/TechnicianPicker';
import { useServiceTypes } from '@/lib/service-types';

export interface EditableInvoice {
  id: string;
  billType?: 'SALES' | 'SERVICE';
  customerId?: string | null;
  customer?: { id?: string; name: string } | null;
  notes?: string | null;
  terms?: string | null;
  technicianId?: string | null;
  technician?: { id?: string; name: string } | null;
  technicianName?: string | null;
  serviceCategory?: string | null;
  tdsRaw?: string | null;
  tdsTreated?: string | null;
}

// Admin correction of a saved bill: who it is for, notes, terms, and the
// service details. Items / amounts change through return, cancel or delete.
export function EditInvoiceModal({ invoice, onClose, onSaved }: { invoice: EditableInvoice; onClose: () => void; onSaved: (updated: any) => void }) {
  const isService = invoice.billType === 'SERVICE';
  const [customerId, setCustomerId] = useState<string | null>(invoice.customerId ?? invoice.customer?.id ?? null);
  const [notes, setNotes] = useState(invoice.notes ?? '');
  const [terms, setTerms] = useState(invoice.terms ?? '');
  const [tech, setTech] = useState<TechChoice>({ id: invoice.technicianId ?? invoice.technician?.id ?? '', name: invoice.technicianId ? '' : invoice.technicianName ?? '' });
  const [category, setCategory] = useState(invoice.serviceCategory ?? '');
  const [tdsRaw, setTdsRaw] = useState(invoice.tdsRaw ?? '');
  const [tdsTreated, setTdsTreated] = useState(invoice.tdsTreated ?? '');
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const types = useServiceTypes(invoice.serviceCategory);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isService) api.get('/users/technicians').then(({ data }) => setStaff(data)).catch(() => setStaff([]));
  }, [isService]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const { data } = await api.patch(`/billing/invoices/${invoice.id}`, {
        customerId: customerId || null,
        notes: notes.trim() || null,
        terms: terms.trim() || null,
        ...(isService ? {
          technicianId: tech.id || null,
          technicianName: tech.id ? null : tech.name.trim() || null,
          serviceCategory: category || null,
          tdsRaw: tdsRaw.trim() || null,
          tdsTreated: tdsTreated.trim() || null,
        } : {}),
      });
      onSaved(data);
    } catch (e: any) {
      const m = e?.response?.data?.message;
      setError((Array.isArray(m) ? m.join(', ') : m) || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const label = 'mb-1 block text-xs font-medium text-gray-600';
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-lg sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b p-5">
          <h2 className="text-lg font-bold">Edit bill details</h2>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">
          {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
          <div>
            <span className={label}>Customer</span>
            <CustomerSearch selectedId={customerId} onSelect={setCustomerId} />
          </div>
          {isService && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className={label}>Technician</span>
                  <TechnicianPicker staff={staff} value={tech} onChange={setTech} emptyLabel="—" />
                </div>
                <label className="block">
                  <span className={label}>Service type</span>
                  <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                    <option value="">—</option>
                    {types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className={label}>TDS — raw water</span><input value={tdsRaw} onChange={(e) => setTdsRaw(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" /></label>
                <label className="block"><span className={label}>TDS — treated water</span><input value={tdsTreated} onChange={(e) => setTdsTreated(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" /></label>
              </div>
            </>
          )}
          <label className="block">
            <span className={label}>Notes</span>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className={label}>Terms &amp; Conditions (one per line)</span>
            <textarea rows={4} value={terms} onChange={(e) => setTerms(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
          <p className="text-xs text-gray-500">Items and amounts can&apos;t be edited — use Return, Cancel or Delete for those.</p>
        </div>
        <div className="flex shrink-0 gap-3 border-t p-5">
          <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={save} disabled={saving} className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
