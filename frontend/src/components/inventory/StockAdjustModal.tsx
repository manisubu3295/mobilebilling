'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import api from '@/lib/api';
import { unitAllowsDecimal } from '@/lib/units';

const REASONS: Record<'OUT' | 'IN', Array<[string, string]>> = {
  OUT: [['DAMAGED', 'Damaged'], ['LOST', 'Lost'], ['EXPIRED', 'Expired'], ['RETURNED_TO_SUPPLIER', 'Returned to supplier'], ['COUNT_CORRECTION', 'Stock count correction'], ['OTHER', 'Other']],
  IN: [['FOUND', 'Found / recounted'], ['COUNT_CORRECTION', 'Stock count correction'], ['OTHER', 'Other']],
};

interface Unit { id: string; serialNumber: string | null; batchNumber: string | null }

// Remove stock (damaged, lost…) or add it back by hand, with a reason — it
// shows in the product's stock history.
export function StockAdjustModal({ sku, productName, onClose, onSaved }: {
  sku: { id: string; variantName: string; unit: string; isSerialized: boolean; stock: number };
  productName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [direction, setDirection] = useState<'OUT' | 'IN'>('OUT');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('DAMAGED');
  const [note, setNote] = useState('');
  const [units, setUnits] = useState<Unit[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [serials, setSerials] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!sku.isSerialized) return;
    api.get<Unit[]>(`/inventory/skus/${sku.id}/units`).then(({ data }) => setUnits(data)).catch(() => setUnits([]));
  }, [sku.id, sku.isSerialized]);

  const switchTo = (d: 'OUT' | 'IN') => { setDirection(d); setReason(REASONS[d][0][0]); setError(''); };

  const save = async () => {
    setError('');
    const body: Record<string, unknown> = { skuId: sku.id, direction, reason, note: note.trim() || undefined };
    if (sku.isSerialized) {
      if (direction === 'OUT') {
        if (!picked.length) { setError('Tick the units to remove.'); return; }
        body.serialUnitIds = picked;
      } else {
        const nums = serials.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
        if (nums.length) body.serialNumbers = nums;
        else body.quantity = parseInt(quantity, 10) || 0;
      }
    } else {
      const q = parseFloat(quantity);
      if (!(q > 0)) { setError('Enter the quantity.'); return; }
      if (!unitAllowsDecimal(sku.unit) && !Number.isInteger(q)) { setError('Whole numbers only.'); return; }
      if (direction === 'OUT' && q > sku.stock) { setError(`Only ${sku.stock} ${sku.unit} in stock.`); return; }
      body.quantity = q;
    }
    setSaving(true);
    try {
      await api.post('/inventory/stock-adjust', body);
      onSaved();
    } catch (e: any) {
      const m = e?.response?.data?.message;
      setError((Array.isArray(m) ? m.join(', ') : m) || 'Could not update the stock');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex shrink-0 items-start justify-between border-b p-5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold">Adjust stock</h2>
            <p className="truncate text-sm text-gray-500">{productName}{sku.variantName !== 'Standard' ? ` — ${sku.variantName}` : ''} · {sku.stock} {sku.unit} in stock</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">
          {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Remove or add">
            {(['OUT', 'IN'] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={direction === d}
                onClick={() => switchTo(d)}
                className={`rounded-lg border py-2 text-sm font-semibold ${direction === d ? (d === 'OUT' ? 'border-red-600 bg-red-50 text-red-700' : 'border-green-600 bg-green-50 text-green-700') : 'text-gray-600 hover:bg-gray-50'}`}
              >
                {d === 'OUT' ? '− Remove stock' : '+ Add back'}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Reason</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
              {REASONS[direction].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {sku.isSerialized && direction === 'OUT' ? (
            <div>
              <span className="mb-1 block text-xs font-medium text-gray-600">Units to remove</span>
              {units === null ? <p className="text-sm text-gray-400">Loading…</p> : units.length === 0 ? <p className="text-sm text-gray-400">No units in stock</p> : (
                <div className="max-h-48 space-y-1 overflow-auto rounded-lg border p-2">
                  {units.map((u) => (
                    <label key={u.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, u.id] : p.filter((x) => x !== u.id)))} />
                      <span className="font-mono">{u.serialNumber || '(no serial number)'}</span>
                      {u.batchNumber && <span className="text-xs text-gray-400">batch {u.batchNumber}</span>}
                    </label>
                  ))}
                </div>
              )}
            </div>
          ) : sku.isSerialized ? (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Serial numbers (one per line) — or leave blank and enter a quantity</span>
              <textarea rows={3} value={serials} onChange={(e) => setSerials(e.target.value)} className="w-full rounded-lg border px-3 py-2 font-mono text-xs" />
              {!serials.trim() && <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="mt-2 w-full rounded-lg border px-3 py-2 text-sm" aria-label="Quantity" />}
            </label>
          ) : (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">Quantity ({sku.unit})</span>
              <input type="number" min={0} step={unitAllowsDecimal(sku.unit) ? '0.01' : '1'} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Note (optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. broken during installation" className="w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
        </div>
        <div className="flex shrink-0 gap-3 border-t p-5">
          <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={save} disabled={saving} className={`flex-1 rounded-lg py-2 text-sm font-semibold text-white disabled:opacity-50 ${direction === 'OUT' ? 'bg-red-700 hover:bg-red-800' : 'bg-green-600 hover:bg-green-700'}`}>
            {saving ? 'Saving…' : direction === 'OUT' ? 'Remove stock' : 'Add stock'}
          </button>
        </div>
      </div>
    </div>
  );
}
