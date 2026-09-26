'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Trash2 } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { useAuthStore } from '@/store/auth.store';
import { FrequencyPicker } from '@/components/service/ServiceAdminModals';

// Registering the products a customer already owns (bought before this system,
// or elsewhere): each row becomes an active warranty / AMC on the service
// schedule, exactly like Service → "Register AMC / Existing Customer".

export interface ProductTag {
  key: number;
  productId: string;
  startDate: string;
  warrantyMonths: string;
  frequency: string;
  freqMonths: string;
  nextDate: string;
  nextDateEdited: boolean;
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
  const startDate = localDateString();
  return {
    key: ++seq, productId: '', startDate, warrantyMonths: '12', frequency: 'QUARTERLY', freqMonths: '3',
    nextDate: nextServiceAfterToday(startDate, 'QUARTERLY', '3'), nextDateEdited: false,
  };
}

// Owners / managers with the service module can register products.
export function useCanTagProducts() {
  const { user, account } = useAuthStore();
  return !!account?.serviceModuleEnabled && ['SUPER_ADMIN', 'STORE_MANAGER'].includes(user?.role ?? '');
}

interface ServiceProduct { id: string; name: string; brand: string | null }

export function ProductTagRows({ tags, onChange }: { tags: ProductTag[]; onChange: (tags: ProductTag[]) => void }) {
  const [products, setProducts] = useState<ServiceProduct[] | null>(null);

  useEffect(() => {
    api.get('/inventory/products')
      .then(({ data }) => setProducts(data.filter((p: any) => p.requiresService && p.isActive !== false).map((p: any) => ({ id: p.id, name: p.name, brand: p.brand }))))
      .catch(() => setProducts([]));
  }, []);

  const update = (key: number, patch: Partial<ProductTag>) =>
    onChange(tags.map((t) => {
      if (t.key !== key) return t;
      const next = { ...t, ...patch };
      // Keep the suggested next visit in step with the dates until it is edited by hand.
      if (!next.nextDateEdited && ('startDate' in patch || 'frequency' in patch || 'freqMonths' in patch)) {
        next.nextDate = nextServiceAfterToday(next.startDate, next.frequency, next.freqMonths);
      }
      return next;
    }));

  return (
    <div className="space-y-3">
      {tags.map((t, i) => (
        <div key={t.key} className="rounded-lg border bg-gray-50 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500">Product {i + 1}</span>
            <button type="button" onClick={() => onChange(tags.filter((x) => x.key !== t.key))} aria-label={`Remove product ${i + 1}`} className="p-1 text-gray-400 hover:text-red-600">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          <select
            value={t.productId}
            onChange={(e) => update(t.key, { productId: e.target.value })}
            className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
          >
            <option value="">{products === null ? 'Loading products…' : 'Select product…'}</option>
            {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.brand ? ` — ${p.brand}` : ''}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-0.5 block text-xs text-gray-600">Installed on</span>
              <input type="date" value={t.startDate} max={localDateString()} onChange={(e) => update(t.key, { startDate: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm" />
            </label>
            <label className="block">
              <span className="mb-0.5 block text-xs text-gray-600">Warranty (months)</span>
              <input type="number" min={1} value={t.warrantyMonths} onChange={(e) => update(t.key, { warrantyMonths: e.target.value })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm" />
            </label>
          </div>
          <div>
            <span className="mb-0.5 block text-xs text-gray-600">Service</span>
            <FrequencyPicker value={t.frequency} months={t.freqMonths} onChange={(v, mo) => update(t.key, { frequency: v, freqMonths: mo })} />
          </div>
          <label className="block">
            <span className="mb-0.5 block text-xs text-gray-600">Next service visit</span>
            <input type="date" value={t.nextDate} onChange={(e) => update(t.key, { nextDate: e.target.value, nextDateEdited: true })} className="w-full rounded-lg border bg-white px-2 py-2 text-sm" />
          </label>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...tags, newProductTag()])}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        <Plus className="h-4 w-4" /> {tags.length ? 'Add another product' : 'Add a product they have'}
      </button>
      {products !== null && products.length === 0 && (
        <p className="text-xs text-amber-700">
          No products are set up for service yet — turn on &ldquo;Requires service tracking&rdquo; for them in{' '}
          <Link href="/inventory" className="underline">Inventory</Link>.
        </p>
      )}
    </div>
  );
}

// Registers each row against the customer. Rows that save are returned so the
// caller can drop them (a retry then won't register them twice); the first
// failure message is returned too.
export async function saveProductTags(customerId: string, tags: ProductTag[]): Promise<{ saved: number[]; error: string | null }> {
  const saved: number[] = [];
  for (const t of tags) {
    if (!t.productId) return { saved, error: 'Select a product for each row, or remove the empty row.' };
    try {
      await api.post('/warranty', {
        customerId,
        productId: t.productId,
        startDate: t.startDate,
        warrantyPeriodMonths: Math.max(1, parseInt(t.warrantyMonths, 10) || 12),
        serviceFrequency: t.frequency,
        ...(t.frequency === 'CUSTOM' ? { frequencyMonths: Math.max(1, parseInt(t.freqMonths, 10) || 3) } : {}),
        nextServiceDate: t.nextDate,
      });
      saved.push(t.key);
    } catch (e: any) {
      const msg = e.response?.data?.message;
      return { saved, error: (Array.isArray(msg) ? msg.join(', ') : msg) || 'Could not add the product' };
    }
  }
  return { saved, error: null };
}
