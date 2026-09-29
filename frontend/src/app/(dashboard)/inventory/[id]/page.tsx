'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, History, PackageMinus, PackagePlus, Printer } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { printReceipt } from '@/lib/print-receipt';
import { useAuthStore } from '@/store/auth.store';
import { PurchaseModal } from '@/components/inventory/PurchaseModal';
import { StockAdjustModal } from '@/components/inventory/StockAdjustModal';

interface Sku { id: string; variantName: string; unit: string; isSerialized: boolean; stock: number; costPrice: number; sellingPrice: number }
interface Movement {
  id: string; date: string; type: string; quantity: number; balanceAfter: number; unitCost: number | null;
  reference: string | null; reason: string | null; note: string | null; invoiceId: string | null; serviceJobId: string | null;
  purchaseOrderId: string | null; supplier: { id: string; name: string } | null; by: string | null; variant: string; unit: string;
}
interface History {
  product: { id: string; name: string; brand: string | null; partNumber: string | null; category: string; skus: Sku[] };
  summary: { opening: number | null; closing: number; in: number; out: number; movements: number };
  movements: Movement[];
  purchases: Array<{ purchaseId: string; date: string; supplier: { id: string; name: string } | null; supplierBillNo: string | null; variant: string; unit: string; quantity: number; unitCost: number; amount: number }>;
  suppliers: Array<{ supplierId: string | null; name: string; quantity: number; amount: number; purchases: number; lastDate: string }>;
}

const TYPE: Record<string, { label: string; tone: string }> = {
  OPENING: { label: 'Opening stock', tone: 'bg-gray-100 text-gray-700' },
  PURCHASE: { label: 'Purchase', tone: 'bg-green-100 text-green-800' },
  PURCHASE_CANCEL: { label: 'Purchase cancelled', tone: 'bg-red-100 text-red-700' },
  STOCK_IN: { label: 'Stock added', tone: 'bg-green-100 text-green-800' },
  SALE: { label: 'Sold', tone: 'bg-blue-100 text-blue-800' },
  SALE_RETURN: { label: 'Returned by customer', tone: 'bg-amber-100 text-amber-800' },
  BILL_CANCEL: { label: 'Bill cancelled', tone: 'bg-amber-100 text-amber-800' },
  SERVICE_PART: { label: 'Used on service', tone: 'bg-purple-100 text-purple-800' },
  SERVICE_PART_BACK: { label: 'Back from service', tone: 'bg-purple-100 text-purple-800' },
  ADJUST_IN: { label: 'Added by hand', tone: 'bg-green-100 text-green-800' },
  ADJUST_OUT: { label: 'Removed', tone: 'bg-red-100 text-red-700' },
};

type Tab = 'HISTORY' | 'PURCHASES' | 'SUPPLIERS';
const money = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, ''));
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// One product's stock history: every in / out with the balance after it,
// what was bought from which supplier, and supplier-wise totals.
export default function ProductHistoryPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuthStore();
  const canStock = ['SUPER_ADMIN', 'STORE_MANAGER', 'INVENTORY_MANAGER'].includes(user?.role ?? '');
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(localDateString(new Date(Date.now() - 90 * 864e5)));
  const [to, setTo] = useState(localDateString());
  const [skuId, setSkuId] = useState('');
  const [tab, setTab] = useState<Tab>('HISTORY');
  const [buying, setBuying] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState<Sku | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<History>(`/inventory/products/${id}/history`, { params: { from: from || undefined, to: to || undefined, skuId: skuId || undefined } });
      setData(data);
      setError(null);
    } catch (e: any) {
      setError(e.response?.data?.message || 'Could not load this product');
    }
  }, [id, from, to, skuId]);

  useEffect(() => { load(); }, [load]);

  const openBill = async (invoiceId: string) => {
    const { data: inv } = await api.get(`/billing/invoices/${invoiceId}`);
    printReceipt(inv);
  };

  if (error) return <div className="p-6 text-sm text-red-600">{error}</div>;
  if (!data) return <div className="p-6 text-sm text-gray-400">Loading…</div>;

  const p = data.product;
  const s = data.summary;

  return (
    <div className="h-full overflow-auto bg-gray-50">
      <div className="border-b bg-white px-4 py-4 sm:px-6">
        <button onClick={() => router.push('/inventory')} className="mb-2 flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
          <ArrowLeft className="h-4 w-4" /> Inventory
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900"><History className="h-5 w-5 text-red-700" /> {p.name}</h1>
            <p className="text-sm text-gray-500">{[p.brand, p.category, p.partNumber && `Code ${p.partNumber}`].filter(Boolean).join(' · ')}</p>
          </div>
          {canStock && (
            <button onClick={() => setBuying(skuId || p.skus[0]?.id)} className="flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800">
              <PackagePlus className="h-4 w-4" /> Stock In / Purchase
            </button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {p.skus.map((v) => (
            <div key={v.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <div>
                <p className="font-medium">{v.variantName}</p>
                <p className="text-xs text-gray-500">{qtyText(v.stock)} {v.isSerialized ? 'units' : v.unit} in stock · cost {money(v.costPrice)}</p>
              </div>
              {canStock && (
                <button onClick={() => setAdjusting(v)} className="flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50" title="Remove damaged / lost stock, or add back">
                  <PackageMinus className="h-3.5 w-3.5" /> Adjust
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="mb-1 block text-xs text-gray-500">From</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5 text-sm" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-gray-500">To</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5 text-sm" />
          </label>
          <button onClick={() => setFrom('')} className="rounded-lg border bg-white px-2.5 py-1.5 text-sm text-gray-600 hover:bg-gray-50">All time</button>
          {p.skus.length > 1 && (
            <label className="block">
              <span className="mb-1 block text-xs text-gray-500">Variant</span>
              <select value={skuId} onChange={(e) => setSkuId(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5 text-sm">
                <option value="">All variants</option>
                {p.skus.map((v) => <option key={v.id} value={v.id}>{v.variantName}</option>)}
              </select>
            </label>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Stock at start" value={s.opening == null ? '—' : qtyText(s.opening)} />
          <Stat label="In" value={`+${qtyText(s.in)}`} tone="text-green-700" />
          <Stat label="Out" value={`−${qtyText(s.out)}`} tone="text-red-700" />
          <Stat label="Stock at end" value={qtyText(s.closing)} />
        </div>

        <div className="flex gap-1">
          {([['HISTORY', `Stock history (${s.movements})`], ['PURCHASES', `Purchases (${data.purchases.length})`], ['SUPPLIERS', `Suppliers (${data.suppliers.length})`]] as [Tab, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} aria-pressed={tab === k} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${tab === k ? 'bg-red-700 text-white' : 'bg-white text-gray-600 hover:bg-gray-100'}`}>{l}</button>
          ))}
        </div>

        {tab === 'HISTORY' && (
          data.movements.length === 0 ? <Empty text="No stock changes in this period" /> : (
            <div className="overflow-hidden rounded-xl border bg-white">
              <table className="hidden w-full text-sm sm:table">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-left font-medium">What</th>
                    <th className="px-3 py-2 text-left font-medium">Details</th>
                    <th className="px-3 py-2 text-right font-medium">In / Out</th>
                    <th className="px-3 py-2 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.movements.map((m) => (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap px-3 py-2 text-gray-600">{when(m.date)}</td>
                      <td className="px-3 py-2"><TypeChip type={m.type} /></td>
                      <td className="px-3 py-2"><Details m={m} onBill={openBill} showVariant={p.skus.length > 1} /></td>
                      <td className={`whitespace-nowrap px-3 py-2 text-right font-semibold ${m.quantity > 0 ? 'text-green-700' : 'text-red-700'}`}>{m.quantity > 0 ? '+' : '−'}{qtyText(Math.abs(m.quantity))}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">{qtyText(m.balanceAfter)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul className="divide-y sm:hidden">
                {data.movements.map((m) => (
                  <li key={m.id} className="flex gap-3 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2"><TypeChip type={m.type} /><span className="text-xs text-gray-500">{when(m.date)}</span></div>
                      <Details m={m} onBill={openBill} showVariant={p.skus.length > 1} />
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={`font-semibold ${m.quantity > 0 ? 'text-green-700' : 'text-red-700'}`}>{m.quantity > 0 ? '+' : '−'}{qtyText(Math.abs(m.quantity))}</p>
                      <p className="text-xs text-gray-500">bal {qtyText(m.balanceAfter)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )
        )}

        {tab === 'PURCHASES' && (
          data.purchases.length === 0 ? <Empty text="No purchases in this period" /> : (
            <div className="divide-y rounded-xl border bg-white">
              {data.purchases.map((pu, i) => (
                <div key={`${pu.purchaseId}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{pu.supplier?.name ?? 'No supplier'}{pu.supplierBillNo && <span className="ml-1.5 font-mono text-xs text-gray-500">Bill {pu.supplierBillNo}</span>}</p>
                    <p className="text-xs text-gray-500">{new Date(pu.date).toLocaleDateString('en-IN', { dateStyle: 'medium' })}{p.skus.length > 1 ? ` · ${pu.variant}` : ''} · {qtyText(pu.quantity)} {pu.unit} × {money(pu.unitCost)}</p>
                  </div>
                  <span className="font-semibold">{money(pu.amount)}</span>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'SUPPLIERS' && (
          data.suppliers.length === 0 ? <Empty text="Not bought from any supplier in this period" /> : (
            <div className="divide-y rounded-xl border bg-white">
              {data.suppliers.map((sp) => (
                <div key={sp.supplierId ?? 'none'} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <div>
                    <p className="font-medium">{sp.name}</p>
                    <p className="text-xs text-gray-500">{sp.purchases} purchase{sp.purchases === 1 ? '' : 's'} · {qtyText(sp.quantity)} bought · last {new Date(sp.lastDate).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</p>
                  </div>
                  <span className="font-semibold">{money(sp.amount)}</span>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {buying !== null && (
        <PurchaseModal preset={buying ? { skuId: buying } : undefined} onClose={() => setBuying(null)} onSaved={() => { setBuying(null); load(); }} />
      )}
      {adjusting && (
        <StockAdjustModal sku={adjusting} productName={p.name} onClose={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); load(); }} />
      )}
    </div>
  );
}

function TypeChip({ type }: { type: string }) {
  const t = TYPE[type] ?? { label: type, tone: 'bg-gray-100 text-gray-700' };
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${t.tone}`}>{t.label}</span>;
}

function Details({ m, onBill, showVariant }: { m: Movement; onBill: (id: string) => void; showVariant: boolean }) {
  const bits = [
    showVariant ? m.variant : null,
    m.supplier?.name,
    m.unitCost != null ? `@ ₹${m.unitCost.toLocaleString('en-IN')}` : null,
    m.reason,
    m.note,
    m.by ? `by ${m.by}` : null,
  ].filter(Boolean);
  return (
    <div className="text-xs text-gray-600">
      {m.reference && (m.invoiceId ? (
        <button onClick={() => onBill(m.invoiceId!)} className="mr-1 inline-flex items-center gap-1 font-mono text-red-700 underline">
          <Printer className="h-3 w-3" /> {m.type === 'SALE' || m.type === 'SALE_RETURN' || m.type === 'BILL_CANCEL' ? `Bill ${m.reference}` : m.reference}
        </button>
      ) : <span className="mr-1 font-mono text-gray-700">{m.reference}</span>)}
      {bits.join(' · ')}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-white p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-lg font-bold ${tone ?? 'text-gray-900'}`}>{value}</p>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed bg-white py-8 text-center text-sm text-gray-400">{text}</p>;
}
