'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { PackagePlus, Search, Trash2, X } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { unitAllowsDecimal } from '@/lib/units';

export interface StockSku { id: string; label: string; unit: string; isSerialized: boolean; costPrice: number }
export interface SupplierLite { id: string; name: string; phone?: string | null; isActive?: boolean }

// Every stock-carrying variant, labelled "Product — Variant", for pickers.
export async function loadStockSkus(): Promise<StockSku[]> {
  const { data } = await api.get('/inventory/products');
  const out: StockSku[] = [];
  for (const p of data) {
    if (p.type === 'SERVICE' || p.isActive === false) continue;
    for (const s of p.skus ?? []) {
      out.push({
        id: s.id,
        label: `${p.name}${s.variantName && s.variantName !== 'Standard' ? ` — ${s.variantName}` : ''}${p.partNumber ? ` [${p.partNumber}]` : ''}`,
        unit: s.unit, isSerialized: s.isSerialized, costPrice: parseFloat(s.costPrice),
      });
    }
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

// Type-to-search list of stock items.
export function SkuPicker({ skus, onPick, placeholder = 'Search item to add…' }: { skus: StockSku[]; onPick: (s: StockSku) => void; placeholder?: string }) {
  const [q, setQ] = useState('');
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? skus.filter((s) => s.label.toLowerCase().includes(t)).slice(0, 12) : [];
  }, [q, skus]);
  return (
    <div className="relative">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        aria-label="Search item"
        className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
      />
      {matches.length > 0 && (
        <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-lg border bg-white shadow-lg" role="listbox">
          {matches.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => { onPick(s); setQ(''); }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-gray-50"
              >
                <span className="truncate">{s.label}</span>
                <span className="ml-2 shrink-0 text-xs text-gray-400">{s.isSerialized ? 'serial' : s.unit}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface Row { key: number; sku: StockSku; quantity: string; unitCost: string; serials: string }
let seq = 0;

const errMsg = (e: any, fallback: string) => {
  const m = e?.response?.data?.message;
  return Array.isArray(m) ? m.join(', ') : m || fallback;
};

// Stock In / Purchase: what came in, from which supplier, at what cost.
export function PurchaseModal({ onClose, onSaved, preset }: {
  onClose: () => void;
  onSaved: () => void;
  preset?: { skuId: string };
}) {
  const [skus, setSkus] = useState<StockSku[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierLite[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [newSupplier, setNewSupplier] = useState<{ name: string; phone: string } | null>(null);
  const [billNo, setBillNo] = useState('');
  const [date, setDate] = useState(localDateString());
  const [notes, setNotes] = useState('');
  const [updateCost, setUpdateCost] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    loadStockSkus().then((list) => {
      setSkus(list);
      const p = preset && list.find((s) => s.id === preset.skuId);
      if (p) setRows([{ key: ++seq, sku: p, quantity: '1', unitCost: String(p.costPrice || ''), serials: '' }]);
    }).catch(() => setSkus([]));
    api.get<SupplierLite[]>('/inventory/suppliers').then(({ data }) => setSuppliers(data)).catch(() => setSuppliers([]));
  }, [preset]);

  const add = (s: StockSku) => {
    if (rows.some((r) => r.sku.id === s.id)) return;
    setRows((r) => [...r, { key: ++seq, sku: s, quantity: '1', unitCost: String(s.costPrice || ''), serials: '' }]);
  };
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + (parseFloat(r.quantity) || 0) * (parseFloat(r.unitCost) || 0), 0);

  const save = async () => {
    setError('');
    if (!rows.length) { setError('Add at least one item.'); return; }
    for (const r of rows) {
      const q = parseFloat(r.quantity);
      if (!(q > 0)) { setError(`Enter the quantity for ${r.sku.label}.`); return; }
      if ((r.sku.isSerialized || !unitAllowsDecimal(r.sku.unit)) && !Number.isInteger(q)) { setError(`${r.sku.label}: whole numbers only.`); return; }
      if (r.unitCost === '' || parseFloat(r.unitCost) < 0) { setError(`Enter the cost for ${r.sku.label}.`); return; }
    }
    setSaving(true);
    try {
      let sid = supplierId;
      if (newSupplier) {
        if (!newSupplier.name.trim()) { setError('Enter the new supplier\'s name.'); setSaving(false); return; }
        const { data } = await api.post('/inventory/suppliers', { name: newSupplier.name.trim(), phone: newSupplier.phone.trim() || undefined });
        sid = data.id;
        setSuppliers((l) => [...l, data]);
        setSupplierId(data.id);
        setNewSupplier(null);
      }
      await api.post('/inventory/purchases', {
        supplierId: sid || undefined,
        supplierBillNo: billNo.trim() || undefined,
        purchaseDate: date,
        notes: notes.trim() || undefined,
        updateCostPrice: updateCost,
        items: rows.map((r) => ({
          skuId: r.sku.id,
          quantity: parseFloat(r.quantity),
          unitCost: parseFloat(r.unitCost),
          ...(r.sku.isSerialized ? { serialNumbers: r.serials.split(/[\n,]/).map((s) => s.trim()).filter(Boolean) } : {}),
        })),
      });
      onSaved();
    } catch (e) {
      setError(errMsg(e, 'Could not save the purchase'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <div className="flex max-h-[94dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl">
        <div className="flex shrink-0 items-center gap-2 border-b px-5 py-4">
          <PackagePlus className="h-5 w-5 text-red-700" />
          <h2 className="text-lg font-bold">Stock In / Purchase</h2>
          <button onClick={onClose} aria-label="Close" className="ml-auto text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-4 overflow-y-auto p-5">
          {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-1">
              <span className="mb-1 block text-xs font-medium text-gray-600">Supplier</span>
              {newSupplier ? (
                <div className="space-y-1.5">
                  <input autoFocus value={newSupplier.name} onChange={(e) => setNewSupplier({ ...newSupplier, name: e.target.value })} placeholder="Supplier name" className="w-full rounded-lg border px-3 py-2 text-sm" />
                  <input value={newSupplier.phone} onChange={(e) => setNewSupplier({ ...newSupplier, phone: e.target.value })} placeholder="Phone (optional)" className="w-full rounded-lg border px-3 py-2 text-sm" />
                  <button type="button" onClick={() => setNewSupplier(null)} className="text-xs text-gray-500 underline">Pick an existing supplier</button>
                </div>
              ) : (
                <select
                  value={supplierId}
                  onChange={(e) => (e.target.value === '__new__' ? setNewSupplier({ name: '', phone: '' }) : setSupplierId(e.target.value))}
                  className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                >
                  <option value="">No supplier / local purchase</option>
                  {suppliers.filter((s) => s.isActive !== false).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  <option value="__new__">+ New supplier…</option>
                </select>
              )}
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Supplier bill no.</span>
              <input value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder="Optional" className="w-full rounded-lg border px-3 py-2 text-sm" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Purchase date</span>
              <input type="date" value={date} max={localDateString()} onChange={(e) => setDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
            </label>
          </div>

          <SkuPicker skus={skus} onPick={add} />

          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed py-6 text-center text-sm text-gray-400">Search and add the items received</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {rows.map((r) => (
                <div key={r.key} className="space-y-2 p-3">
                  <div className="flex items-start gap-2">
                    <p className="min-w-0 flex-1 text-sm font-medium">{r.sku.label}</p>
                    <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Remove ${r.sku.label}`} className="text-gray-400 hover:text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block">
                      <span className="mb-0.5 block text-xs text-gray-500">Qty ({r.sku.isSerialized ? 'units' : r.sku.unit})</span>
                      <input type="number" min={0} step={unitAllowsDecimal(r.sku.unit) && !r.sku.isSerialized ? '0.01' : '1'} value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} className="w-full rounded border px-2 py-1.5 text-sm" />
                    </label>
                    <label className="block">
                      <span className="mb-0.5 block text-xs text-gray-500">Cost / {r.sku.unit} ₹</span>
                      <input type="number" min={0} value={r.unitCost} onChange={(e) => update(r.key, { unitCost: e.target.value })} className="w-full rounded border px-2 py-1.5 text-sm" />
                    </label>
                    <div className="text-right">
                      <span className="mb-0.5 block text-xs text-gray-500">Amount</span>
                      <p className="py-1.5 text-sm font-semibold">₹{((parseFloat(r.quantity) || 0) * (parseFloat(r.unitCost) || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                    </div>
                  </div>
                  {r.sku.isSerialized && (
                    <label className="block">
                      <span className="mb-0.5 block text-xs text-gray-500">Serial numbers (one per line or comma-separated; leave blank if none)</span>
                      <textarea rows={2} value={r.serials} onChange={(e) => update(r.key, { serials: e.target.value })} className="w-full rounded border px-2 py-1.5 font-mono text-xs" />
                    </label>
                  )}
                </div>
              ))}
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Notes</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" className="w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} className="h-4 w-4 accent-red-700" />
            Update each item&apos;s cost price to this purchase cost
          </label>
        </div>
        <div className="flex shrink-0 items-center gap-3 border-t px-5 py-4">
          <p className="text-sm text-gray-600">Total <span className="text-lg font-bold text-gray-900">₹{total.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span></p>
          <button onClick={onClose} className="ml-auto rounded-lg border px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={save} disabled={saving} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save purchase'}
          </button>
        </div>
      </div>
    </div>
  );
}
