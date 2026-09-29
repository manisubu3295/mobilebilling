'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Phone, Plus, X } from 'lucide-react';
import api from '@/lib/api';

interface Supplier {
  id: string; name: string; phone: string | null; email: string | null; address: string | null; gstin: string | null; notes: string | null;
  isActive: boolean; purchases: number; purchasedAmount: number; lastPurchase: string | null;
}

const money = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });

// Inventory → Suppliers: who stock is bought from, with purchase totals.
export function SuppliersPanel({ canDelete }: { canDelete: boolean }) {
  const [list, setList] = useState<Supplier[] | null>(null);
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get<Supplier[]>('/inventory/suppliers', { params: { all: 1 } }).then(({ data }) => setList(data)).catch(() => setList([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggle = async (s: Supplier) => {
    setError('');
    try { await api.patch(`/inventory/suppliers/${s.id}`, { isActive: !s.isActive }); load(); }
    catch (e: any) { setError(e?.response?.data?.message || 'Could not update'); }
  };
  const remove = async (s: Supplier) => {
    if (!window.confirm(`Delete supplier ${s.name}?`)) return;
    setError('');
    try { await api.delete(`/inventory/suppliers/${s.id}`); load(); }
    catch (e: any) { setError(e?.response?.data?.message || 'Could not delete'); }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-600">{list?.filter((s) => s.isActive).length ?? 0} active suppliers</p>
        <button onClick={() => setEditing('new')} className="flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800">
          <Plus className="h-4 w-4" /> Add supplier
        </button>
      </div>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      {list === null ? <p className="text-sm text-gray-400">Loading…</p> : list.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-white py-8 text-center text-sm text-gray-400">No suppliers yet</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {list.map((s) => (
            <div key={s.id} className={`rounded-xl border bg-white p-4 ${s.isActive ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{s.name} {!s.isActive && <span className="text-xs font-normal text-gray-500">(hidden)</span>}</p>
                  {s.phone && <a href={`tel:${s.phone}`} className="flex items-center gap-1 text-sm text-blue-600"><Phone className="h-3.5 w-3.5" /> {s.phone}</a>}
                  {s.gstin && <p className="text-xs text-gray-500">GSTIN {s.gstin}</p>}
                  {s.address && <p className="text-xs text-gray-500">{s.address}</p>}
                </div>
                <button onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`} className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><Pencil className="h-4 w-4" /></button>
              </div>
              <p className="mt-2 text-xs text-gray-600">
                {s.purchases} purchase{s.purchases === 1 ? '' : 's'} · {money(s.purchasedAmount)}
                {s.lastPurchase && ` · last ${new Date(s.lastPurchase).toLocaleDateString('en-IN', { dateStyle: 'medium' })}`}
              </p>
              <div className="mt-2 flex gap-2">
                <button onClick={() => toggle(s)} className="rounded-lg border px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50">{s.isActive ? 'Hide' : 'Show'}</button>
                {canDelete && s.purchases === 0 && (
                  <button onClick={() => remove(s)} className="rounded-lg border border-red-200 px-2.5 py-1 text-xs text-red-600 hover:bg-red-50">Delete</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <SupplierModal supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function SupplierModal({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: supplier?.name ?? '', phone: supplier?.phone ?? '', email: supplier?.email ?? '',
    address: supplier?.address ?? '', gstin: supplier?.gstin ?? '', notes: supplier?.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!form.name.trim()) { setError('Enter the supplier name.'); return; }
    setSaving(true);
    setError('');
    try {
      if (supplier) await api.patch(`/inventory/suppliers/${supplier.id}`, form);
      else await api.post('/inventory/suppliers', form);
      onSaved();
    } catch (e: any) {
      const m = e?.response?.data?.message;
      setError((Array.isArray(m) ? m.join(', ') : m) || 'Could not save');
    } finally {
      setSaving(false);
    }
  };
  const field = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
      <input value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className="w-full rounded-lg border px-3 py-2 text-sm" {...props} />
    </label>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between border-b p-5">
          <h2 className="text-lg font-bold">{supplier ? 'Edit supplier' : 'Add supplier'}</h2>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">
          {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
          {field('name', 'Name *', { autoFocus: true })}
          <div className="grid grid-cols-2 gap-3">
            {field('phone', 'Phone', { type: 'tel' })}
            {field('gstin', 'GSTIN')}
          </div>
          {field('email', 'Email', { type: 'email' })}
          {field('address', 'Address')}
          {field('notes', 'Notes')}
        </div>
        <div className="flex shrink-0 gap-3 border-t p-5">
          <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={save} disabled={saving} className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
