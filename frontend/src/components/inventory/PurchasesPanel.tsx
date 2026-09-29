'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, PackagePlus } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { PurchaseModal, SupplierLite } from './PurchaseModal';

interface Purchase {
  id: string;
  purchaseDate: string;
  supplierBillNo: string | null;
  totalAmount: string;
  status: string;
  notes: string | null;
  supplier: { id: string; name: string; phone: string | null } | null;
  createdBy: string | null;
  items: Array<{ id: string; quantity: string; unitCost: string; sku: { variantName: string; unit: string; product: { id: string; name: string } } }>;
}

const money = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateOf = (d: string) => new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' });

// Inventory → Purchases: every stock-in entry, by supplier and date.
export function PurchasesPanel({ canCancel, onChanged }: { canCancel: boolean; onChanged: () => void }) {
  const [purchases, setPurchases] = useState<Purchase[] | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierLite[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [from, setFrom] = useState(localDateString(new Date(Date.now() - 90 * 864e5)));
  const [to, setTo] = useState(localDateString());
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get<Purchase[]>('/inventory/purchases', { params: { supplierId: supplierId || undefined, from, to } })
      .then(({ data }) => setPurchases(data))
      .catch(() => setPurchases([]));
  }, [supplierId, from, to]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get<SupplierLite[]>('/inventory/suppliers', { params: { all: 1 } }).then(({ data }) => setSuppliers(data)).catch(() => setSuppliers([]));
  }, []);

  const cancel = async (p: Purchase) => {
    if (!window.confirm(`Cancel this purchase${p.supplierBillNo ? ` (bill ${p.supplierBillNo})` : ''}? Its stock will be taken back out.`)) return;
    setError('');
    try {
      await api.patch(`/inventory/purchases/${p.id}/cancel`);
      load();
      onChanged();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not cancel the purchase');
    }
  };

  const live = (purchases ?? []).filter((p) => p.status !== 'CANCELLED');
  const total = live.reduce((s, p) => s + parseFloat(p.totalAmount), 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="mb-1 block text-xs text-gray-500">Supplier</span>
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5 text-sm">
            <option value="">All suppliers</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-500">From</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border px-2 py-1.5 text-sm" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-500">To</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border px-2 py-1.5 text-sm" />
        </label>
        <button onClick={() => setAdding(true)} className="ml-auto flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800">
          <PackagePlus className="h-4 w-4" /> Stock In / Purchase
        </button>
      </div>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      <p className="text-sm text-gray-600">{live.length} purchase{live.length === 1 ? '' : 's'} · <b>{money(total)}</b></p>
      {purchases === null ? (
        <p className="text-sm text-gray-400">Loading…</p>
      ) : purchases.length === 0 ? (
        <p className="rounded-xl border border-dashed bg-white py-8 text-center text-sm text-gray-400">No purchases in this period</p>
      ) : (
        <div className="divide-y rounded-xl border bg-white">
          {purchases.map((p) => {
            const isOpen = open === p.id;
            const cancelled = p.status === 'CANCELLED';
            return (
              <div key={p.id} className={cancelled ? 'opacity-60' : ''}>
                <button onClick={() => setOpen(isOpen ? null : p.id)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {p.supplier?.name ?? 'No supplier'}
                      {p.supplierBillNo && <span className="ml-1.5 font-mono text-xs text-gray-500">Bill {p.supplierBillNo}</span>}
                      {cancelled && <span className="ml-1.5 rounded-full bg-red-100 px-1.5 py-0.5 text-xs text-red-600">Cancelled</span>}
                    </p>
                    <p className="truncate text-xs text-gray-500">
                      {dateOf(p.purchaseDate)} · {p.items.map((i) => i.sku.product.name).join(', ')}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold">{money(parseFloat(p.totalAmount))}</span>
                  {isOpen ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
                </button>
                {isOpen && (
                  <div className="space-y-2 bg-gray-50 px-4 pb-3 text-sm">
                    <table className="w-full">
                      <thead><tr className="text-xs text-gray-500"><th className="py-1 text-left font-medium">Item</th><th className="text-right font-medium">Qty</th><th className="text-right font-medium">Cost</th><th className="text-right font-medium">Amount</th></tr></thead>
                      <tbody>
                        {p.items.map((i) => (
                          <tr key={i.id}>
                            <td className="py-1">{i.sku.product.name}{i.sku.variantName !== 'Standard' ? ` — ${i.sku.variantName}` : ''}</td>
                            <td className="text-right">{parseFloat(i.quantity)} {i.sku.unit}</td>
                            <td className="text-right">{money(parseFloat(i.unitCost))}</td>
                            <td className="text-right">{money(parseFloat(i.quantity) * parseFloat(i.unitCost))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="text-xs text-gray-500">
                      {p.createdBy && `Entered by ${p.createdBy}`}{p.notes && ` · ${p.notes}`}
                    </p>
                    {canCancel && !cancelled && (
                      <button onClick={() => cancel(p)} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50">
                        Cancel this purchase
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {adding && <PurchaseModal onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); onChanged(); }} />}
    </div>
  );
}
