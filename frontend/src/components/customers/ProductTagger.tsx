'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Search, Trash2 } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { useAuthStore } from '@/store/auth.store';
import { FrequencyPicker } from '@/components/service/ServiceAdminModals';

// Tagging the products a customer already has (bought before this system, or
// elsewhere) — recorded on the customer with no bill. Each row can also go on
// an AMC straight away; otherwise service can be scheduled later from the
// customer page.

export interface ProductTag {
  key: number;
  productId: string;
  purchaseDate: string;
  quantity: string;
  pricePaid: string;
  serialNo: string;
  notes: string;
  setupService: boolean;
  warrantyMonths: string;
  frequency: string;
  freqMonths: string;
  nextDate: string;
  nextDateEdited: boolean;
  // Set once the product itself is saved, so a retry after the AMC step
  // failed doesn't tag it twice.
  savedId?: string;
}

const FREQ_MONTHS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 };

// Next service date after today: install date stepped forward by the
// frequency (an old install shouldn't start out overdue).
export function nextServiceAfterToday(startDate: string, frequency: string, customMonths: string): string {
  const step = frequency === 'CUSTOM' ? Math.max(1, parseInt(customMonths, 10) || 3) : FREQ_MONTHS[frequency] ?? 3;
  const today = localDateString();
  const [y, m, d] = startDate.split('-').map(Number);
  if (!y || !m || !d) return today;
  for (let k = 1; k < 1200; k++) {
    const next = new Date(y, m - 1 + step * k, 1);
    next.setDate(Math.min(d, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
    const iso = localDateString(next);
    if (iso >= today) return iso;
  }
  return today;
}

let seq = 0;
export function newProductTag(): ProductTag {
  const purchaseDate = localDateString();
  return {
    key: ++seq, productId: '', purchaseDate, quantity: '1', pricePaid: '', serialNo: '', notes: '',
    setupService: false, warrantyMonths: '12', frequency: 'QUARTERLY', freqMonths: '3',
    nextDate: nextServiceAfterToday(purchaseDate, 'QUARTERLY', '3'), nextDateEdited: false,
  };
}

// Owners / managers can tag products.
export function useCanTagProducts() {
  const { user } = useAuthStore();
  return ['SUPER_ADMIN', 'STORE_MANAGER'].includes(user?.role ?? '');
}

interface CatalogProduct { id: string; name: string; brand: string | null; isService: boolean }

// Fetched fresh whenever a picker mounts or opens, so a product just added in
// Inventory shows straight away. Only a request still in flight is shared
// (rows that mount together); nothing is kept once it lands.
let inFlight: Promise<CatalogProduct[]> | null = null;
export function loadCatalogProducts(): Promise<CatalogProduct[]> {
  if (!inFlight) {
    inFlight = api.get('/inventory/products')
      .then(({ data }) => (data as any[])
        .filter((p) => p.isActive !== false)
        .map((p) => ({ id: p.id, name: p.name, brand: p.brand, isService: p.type === 'SERVICE' }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })))
      .catch(() => [] as CatalogProduct[])
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

const label = (p: CatalogProduct) => `${p.name}${p.brand ? ` — ${p.brand}` : ''}`;

// Search-as-you-type product picker. Machines and spares are listed; items
// set up as "Service or Fee" only appear (in their own group) when searched
// for, since a customer doesn't own a service.
export function ProductSelect({ value, onChange, disabled }: { value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const [products, setProducts] = useState<CatalogProduct[] | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => { loadCatalogProducts().then(setProducts); }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('touchstart', close); };
  }, [open]);

  const selected = products?.find((p) => p.id === value);
  const q = query.trim().toLowerCase();
  const matches = (products ?? []).filter((p) => !q || label(p).toLowerCase().includes(q));
  const goods = matches.filter((p) => !p.isService);
  const services = q ? matches.filter((p) => p.isService) : [];

  const pick = (id: string) => { onChange(id); setOpen(false); setQuery(''); };
  const option = (p: CatalogProduct) => (
    <li key={p.id}>
      <button
        type="button"
        onClick={() => pick(p.id)}
        className={`block w-full px-3 py-2 text-left text-sm hover:bg-red-50 ${p.id === value ? 'bg-red-50 font-medium text-red-800' : 'text-gray-800'}`}
      >
        {label(p)}
      </button>
    </li>
  );

  return (
    <div ref={boxRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => { setOpen((o) => !o); loadCatalogProducts().then(setProducts); }}
        className="flex w-full items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-left text-sm disabled:bg-gray-50"
      >
        <span className={selected ? 'text-gray-900' : 'text-gray-500'}>
          {selected ? label(selected) : products === null ? 'Loading products…' : 'Select product…'}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
      </button>
      {open && !disabled && (
        <div className="mt-1 rounded-lg border bg-white shadow-sm">
          <div className="relative border-b p-2">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'Enter') { e.preventDefault(); const first = goods[0] ?? services[0]; if (first) pick(first.id); }
              }}
              placeholder="Type to search products…"
              aria-label="Search products"
              className="w-full rounded-md border py-1.5 pl-8 pr-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
          <ul className="max-h-60 overflow-y-auto py-1">
            {products === null && <li className="px-3 py-2 text-sm text-gray-400">Loading…</li>}
            {goods.map(option)}
            {services.length > 0 && (
              <li className="border-t px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Service / fee items</li>
            )}
            {services.map(option)}
            {products !== null && goods.length === 0 && services.length === 0 && (
              <li className="px-3 py-2 text-sm text-gray-500">
                No product matches “{query.trim()}”. Add it in Inventory first.
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ProductTagRows({ tags, onChange }: { tags: ProductTag[]; onChange: (tags: ProductTag[]) => void }) {
  const { account } = useAuthStore();
  const serviceOn = !!account?.serviceModuleEnabled;

  const update = (key: number, patch: Partial<ProductTag>) =>
    onChange(tags.map((t) => {
      if (t.key !== key) return t;
      const next = { ...t, ...patch };
      // Keep the suggested next visit in step with the dates until it is edited by hand.
      if (!next.nextDateEdited && ('purchaseDate' in patch || 'frequency' in patch || 'freqMonths' in patch)) {
        next.nextDate = nextServiceAfterToday(next.purchaseDate, next.frequency, next.freqMonths);
      }
      return next;
    }));

  return (
    <div className="space-y-3">
      {tags.map((t, i) => (
        <div key={t.key} className="rounded-lg border bg-gray-50 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500">Product {i + 1}{t.savedId ? ' · saved' : ''}</span>
            {!t.savedId && (
              <button type="button" onClick={() => onChange(tags.filter((x) => x.key !== t.key))} aria-label={`Remove product ${i + 1}`} className="p-1 text-gray-400 hover:text-red-600">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
          <ProductSelect value={t.productId} onChange={(id) => update(t.key, { productId: id })} disabled={!!t.savedId} />
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-0.5 block text-xs text-gray-600">Purchased on</span>
              <input type="date" value={t.purchaseDate} max={localDateString()} disabled={!!t.savedId} onChange={(e) => update(t.key, { purchaseDate: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm disabled:bg-gray-50" />
            </label>
            <label className="block">
              <span className="mb-0.5 block text-xs text-gray-600">Qty</span>
              <input type="number" min={1} value={t.quantity} disabled={!!t.savedId} onChange={(e) => update(t.key, { quantity: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm disabled:bg-gray-50" />
            </label>
            <label className="block">
              <span className="mb-0.5 block text-xs text-gray-600">Price paid ₹ (optional)</span>
              <input type="number" min={0} value={t.pricePaid} disabled={!!t.savedId} onChange={(e) => update(t.key, { pricePaid: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm disabled:bg-gray-50" />
            </label>
            <label className="block">
              <span className="mb-0.5 block text-xs text-gray-600">Serial no (optional)</span>
              <input value={t.serialNo} disabled={!!t.savedId} onChange={(e) => update(t.key, { serialNo: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm disabled:bg-gray-50" />
            </label>
          </div>
          <label className="block">
            <span className="mb-0.5 block text-xs text-gray-600">Notes (optional)</span>
            <input value={t.notes} disabled={!!t.savedId} onChange={(e) => update(t.key, { notes: e.target.value })} placeholder="e.g. bought from another dealer" className="w-full rounded-lg border bg-white px-2 py-2 text-sm disabled:bg-gray-50" />
          </label>

          {serviceOn && (
            <label className="flex items-center gap-2 pt-1 text-sm text-gray-700">
              <input type="checkbox" checked={t.setupService} onChange={(e) => update(t.key, { setupService: e.target.checked })} className="h-4 w-4 accent-red-700" />
              Set up AMC / service now
            </label>
          )}
          {serviceOn && t.setupService && (
            <div className="space-y-2 rounded-lg border border-dashed bg-white p-2">
              <label className="block">
                <span className="mb-0.5 block text-xs text-gray-600">Warranty (months)</span>
                <input type="number" min={1} value={t.warrantyMonths} onChange={(e) => update(t.key, { warrantyMonths: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm" />
              </label>
              <div>
                <span className="mb-0.5 block text-xs text-gray-600">Service</span>
                <FrequencyPicker value={t.frequency} months={t.freqMonths} onChange={(v, mo) => update(t.key, { frequency: v, freqMonths: mo })} />
              </div>
              <label className="block">
                <span className="mb-0.5 block text-xs text-gray-600">Next service visit</span>
                <input type="date" value={t.nextDate} onChange={(e) => update(t.key, { nextDate: e.target.value, nextDateEdited: true })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm" />
              </label>
            </div>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...tags, newProductTag()])}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        <Plus className="h-4 w-4" /> {tags.length ? 'Add another product' : 'Add a product they have'}
      </button>
    </div>
  );
}

function apiError(e: any, fallback: string): string {
  const msg = e.response?.data?.message;
  return (Array.isArray(msg) ? msg.join(', ') : msg) || fallback;
}

// Starts an AMC on a tagged product (same form fields as Register AMC).
export function startAmc(customerId: string, customerProductId: string, productId: string, f: {
  startDate: string; warrantyMonths: string; frequency: string; freqMonths: string; nextDate: string;
}) {
  return api.post('/warranty', {
    customerId,
    productId,
    customerProductId,
    startDate: f.startDate,
    warrantyPeriodMonths: Math.max(1, parseInt(f.warrantyMonths, 10) || 12),
    serviceFrequency: f.frequency,
    ...(f.frequency === 'CUSTOM' ? { frequencyMonths: Math.max(1, parseInt(f.freqMonths, 10) || 3) } : {}),
    nextServiceDate: f.nextDate,
  });
}

// Saves each row against the customer (and its AMC when asked). Returns the
// rows still to save — a row whose product saved but AMC failed comes back
// with savedId set, so a retry only does the AMC — plus the first error.
export async function saveProductTags(customerId: string, tags: ProductTag[]): Promise<{ remaining: ProductTag[]; savedCount: number; error: string | null }> {
  const remaining = [...tags];
  let savedCount = 0;
  while (remaining.length) {
    const t = remaining[0];
    if (!t.productId) return { remaining, savedCount, error: 'Select a product for each row, or remove the empty row.' };
    let savedId = t.savedId;
    try {
      if (!savedId) {
        const { data } = await api.post(`/customers/${customerId}/products`, {
          productId: t.productId,
          purchaseDate: t.purchaseDate,
          quantity: Math.max(0.001, parseFloat(t.quantity) || 1),
          ...(t.pricePaid.trim() !== '' ? { pricePaid: Math.max(0, parseFloat(t.pricePaid) || 0) } : {}),
          serialNo: t.serialNo.trim() || undefined,
          notes: t.notes.trim() || undefined,
        });
        savedId = data.id as string;
      }
    } catch (e: any) {
      return { remaining, savedCount, error: apiError(e, 'Could not add the product') };
    }
    if (t.setupService) {
      try {
        await startAmc(customerId, savedId!, t.productId, { ...t, startDate: t.purchaseDate });
      } catch (e: any) {
        remaining[0] = { ...t, savedId };
        return { remaining, savedCount, error: `Product saved, but the AMC wasn't set up: ${apiError(e, 'unknown error')}` };
      }
    }
    remaining.shift();
    savedCount++;
  }
  return { remaining, savedCount, error: null };
}
