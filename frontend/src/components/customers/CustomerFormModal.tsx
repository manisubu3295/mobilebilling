'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Users, X } from 'lucide-react';
import api from '@/lib/api';
import { CountryCodeInput } from '@/components/common/CountryCodeInput';
import { ProductTag, ProductTagRows, saveProductTags, useCanTagProducts } from '@/components/customers/ProductTagger';

export interface CustomerFormCustomer {
  id: string;
  name: string;
  phone: string;
  countryCode?: string;
  email: string | null;
  address: string | null;
  city?: string | null;
  landmark?: string | null;
  gstin: string | null;
  cardNo?: string | null;
  altPhones?: Array<{ phone: string; countryCode?: string; label: string | null }>;
}

export interface ExistingCustomer {
  id: string;
  name: string;
  phone: string;
  countryCode?: string;
  cardNo: string | null;
  isActive: boolean;
  address: string | null;
  city: string | null;
}

// Add / edit a customer — the one form used everywhere (Customers page and
// the "New" button while billing). onSave gets the saved customer.
// While adding, the number is looked up as it is typed: a customer who is
// already here (buying another product, say) is shown with a button to use
// them instead — onUseExisting; each product they buy gets its own
// warranty/AMC either way.
export function CustomerFormModal({ customer, onClose, onSave, onUseExisting, useExistingLabel = 'Use this customer' }: {
  customer?: CustomerFormCustomer;
  onClose: () => void;
  onSave: (saved: any) => void;
  onUseExisting?: (c: ExistingCustomer) => void;
  useExistingLabel?: string;
}) {
  const isEdit = !!customer;
  const [form, setForm] = useState({
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    countryCode: customer?.countryCode ?? '91',
    email: customer?.email ?? '',
    address: customer?.address ?? '',
    city: customer?.city ?? '',
    landmark: customer?.landmark ?? '',
    gstin: customer?.gstin ?? '',
    cardNo: customer?.cardNo ?? '',
  });
  // Other numbers (son, office…); the main phone stays the one above.
  const [alts, setAlts] = useState<Array<{ phone: string; countryCode: string; label: string }>>(
    () => (customer?.altPhones ?? []).map((p) => ({ phone: p.phone, countryCode: p.countryCode ?? '91', label: p.label ?? '' })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const canTag = useCanTagProducts();
  const [tags, setTags] = useState<ProductTag[]>([]);
  // Set once the customer is saved, so a retry after a product error only
  // saves the remaining products (never a second customer).
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saved, setSaved] = useState<any>(null);
  const [existing, setExisting] = useState<ExistingCustomer | null>(null);
  const [usingExisting, setUsingExisting] = useState(false);

  // New customer: who already has this number? (digits only, so spaces / +91 don't matter)
  useEffect(() => {
    if (isEdit || savedId) return;
    const digits = form.phone.replace(/\D/g, '');
    if (digits.length < 7) { setExisting(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      api.get('/customers/by-phone', { params: { phone: form.phone } })
        .then(({ data }) => { if (!cancelled) setExisting(data?.customer ?? null); })
        .catch(() => {});
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [form.phone, isEdit, savedId]);

  const useExisting = async () => {
    if (!existing || !onUseExisting) return;
    setUsingExisting(true);
    // An inactive customer is switched back on so they show in lists again.
    if (!existing.isActive) await api.patch(`/customers/${existing.id}/toggle`).catch(() => {});
    setUsingExisting(false);
    onUseExisting({ ...existing, isActive: true });
  };

  const handleSave = async () => {
    setError('');
    if (!form.name || !form.phone) { setError('Name and WhatsApp number are required.'); return; }
    if (tags.some((t) => !t.productId)) { setError('Select a product for each product row, or remove the empty row.'); return; }
    setSaving(true);
    let customerId = savedId;
    let savedCustomer = saved;
    try {
      if (!customerId) {
        const payload = {
          ...form,
          altPhones: alts.filter((a) => a.phone.trim()).map((a) => ({ phone: a.phone.trim(), countryCode: a.countryCode || '91', label: a.label.trim() || undefined })),
        };
        const { data } = isEdit
          ? await api.put(`/customers/${customer!.id}`, payload)
          : await api.post('/customers', payload);
        customerId = data.id as string;
        savedCustomer = data;
        setSavedId(customerId);
        setSaved(data);
      }
    } catch (e: any) {
      setError(e.response?.data?.message || `Failed to ${isEdit ? 'update' : 'create'} customer`);
      setSaving(false);
      return;
    }
    if (tags.length) {
      const { remaining, savedCount, error: tagError } = await saveProductTags(customerId!, tags);
      setTags(remaining);
      if (tagError) {
        setError(`Customer saved${savedCount ? ` with ${savedCount} product${savedCount === 1 ? '' : 's'}` : ''}. ${tagError}`);
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    onSave(savedCustomer);
  };

  const f = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((p) => ({ ...p, [k]: e.target.value }));
  // Once the customer is saved, closing still refreshes the list.
  const close = () => (savedId ? onSave(saved) : onClose());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      {/* Capped to the screen height: the fields scroll, the header and the
          Save button stay visible. */}
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col">
        <div className="flex items-center gap-2 px-6 py-4 border-b shrink-0">
          <Users className="h-5 w-5 text-red-700" />
          <h2 className="text-lg font-bold">{isEdit ? 'Edit Customer' : 'Add Customer'}</h2>
          <button onClick={close} aria-label="Close" className="ml-auto text-gray-400 hover:text-gray-700 text-2xl">&times;</button>
        </div>
        <div className="p-6 space-y-3 overflow-y-auto min-h-0">
          {error && <p className="text-sm text-red-600 bg-red-50 p-2 rounded">{error}</p>}
          {[
            { label: 'Full Name *', key: 'name', placeholder: '' },
            { label: 'WhatsApp number *', key: 'phone', placeholder: '9876543210' },
            { label: '__alts__', key: '__alts__', placeholder: '' },
            { label: 'Address', key: 'address', placeholder: '' },
            { label: 'City', key: 'city', placeholder: '' },
            { label: 'Land Mark', key: 'landmark', placeholder: '' },
            { label: 'GSTIN', key: 'gstin', placeholder: '33XXXXX1234X1ZX' },
            { label: 'Card No / Customer ID', key: 'cardNo', placeholder: 'Number on the warranty card' },
          ].map(({ label, key, placeholder }) => key === 'phone' ? (
            <div key={key}>
              <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
              <div className="flex gap-2">
                <CountryCodeInput value={form.countryCode} onChange={(v) => setForm((p) => ({ ...p, countryCode: v }))} />
                <input
                  type="tel"
                  value={form.phone}
                  onChange={f('phone')}
                  placeholder={placeholder}
                  aria-label="WhatsApp number"
                  className="min-w-0 flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
              {existing && !isEdit && !savedId && (
                <div role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
                  <p className="text-amber-900">
                    Already a customer: <span className="font-semibold">{existing.name}</span>
                    {existing.cardNo ? ` · Card ${existing.cardNo}` : ''}
                    {existing.city ? ` · ${existing.city}` : ''}
                    {!existing.isActive ? ' · inactive' : ''}
                  </p>
                  <p className="mt-0.5 text-xs text-amber-800">
                    Buying another product? Use the same customer — each product gets its own warranty and service.
                  </p>
                  {onUseExisting && (
                    <button type="button" onClick={useExisting} disabled={usingExisting} className="mt-2 w-full rounded-lg bg-amber-600 py-1.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                      {usingExisting ? 'Opening…' : useExistingLabel}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : key === '__alts__' ? (
            <div key={key} className="space-y-2">
              {alts.map((a, i) => (
                <div key={i} className="flex gap-2">
                  <CountryCodeInput value={a.countryCode} onChange={(v) => setAlts((l) => l.map((x, j) => (j === i ? { ...x, countryCode: v } : x)))} label={`Country code for number ${i + 1}`} />
                  <input
                    type="tel"
                    value={a.phone}
                    onChange={(e) => setAlts((l) => l.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))}
                    placeholder="Other number"
                    aria-label={`Other number ${i + 1}`}
                    className="min-w-0 flex-[3] border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                  <input
                    value={a.label}
                    onChange={(e) => setAlts((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                    placeholder="Whose? e.g. Son"
                    maxLength={30}
                    aria-label={`Label for number ${i + 1}`}
                    className="min-w-0 flex-[2] border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                  <button type="button" onClick={() => setAlts((l) => l.filter((_, j) => j !== i))} aria-label={`Remove number ${i + 1}`} className="px-2 text-gray-400 hover:text-red-600">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => setAlts((l) => [...l, { phone: '', countryCode: '91', label: '' }])} className="flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800">
                <Plus className="h-3.5 w-3.5" /> Add another number
              </button>
            </div>
          ) : (
            <div key={key}>
              <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
              <input
                type="text"
                value={(form as any)[key]}
                onChange={key === 'gstin' ? (e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() })) : f(key)}
                placeholder={placeholder}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          ))}
          {canTag && (
            <div className="border-t pt-4">
              <p className="text-sm font-semibold text-gray-800">Products they have</p>
              <p className="mb-2 text-xs text-gray-500">
                Bought earlier or elsewhere, without a bill here. It shows in the customer&apos;s history; service can be scheduled now or later.
              </p>
              <ProductTagRows tags={tags} onChange={setTags} />
            </div>
          )}
        </div>
        <div className="flex gap-3 px-6 py-4 border-t shrink-0">
          <button onClick={close} className="flex-1 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">{savedId ? 'Close' : 'Cancel'}</button>
          <button onClick={handleSave} disabled={saving} className="flex-1 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:opacity-50">
            {saving ? 'Saving…' : savedId ? 'Save products' : isEdit ? 'Save Changes' : 'Add Customer'}
          </button>
        </div>
      </div>
    </div>
  );
}
