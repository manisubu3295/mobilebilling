'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Search, Users, Plus, Phone, ChevronRight, X, Pencil, UserCheck, UserX } from 'lucide-react';
import api from '@/lib/api';
import { useRouter, useSearchParams } from 'next/navigation';
import { ProductTag, ProductTagRows, saveProductTags, useCanTagProducts } from '@/components/customers/ProductTagger';

interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  city?: string | null;
  landmark?: string | null;
  gstin: string | null;
  cardNo?: string | null;
  isActive: boolean;
  customFields: Record<string, any> | null;
  createdAt: string;
  altPhones?: Array<{ phone: string; label: string | null }>;
  invoices?: { id: string; invoiceNumber: string; totalAmount: string; status: string; createdAt: string }[];
}

const STATUS_STYLE: Record<string, string> = {
  PAID: 'bg-green-100 text-green-700',
  PARTIALLY_PAID: 'bg-amber-100 text-amber-700',
  CANCELLED: 'bg-red-100 text-red-600',
  RETURNED: 'bg-purple-100 text-purple-700',
  DRAFT: 'bg-gray-100 text-gray-600',
};

export default function CustomersPage() {
  return (
    <React.Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading…</div>}>
      <CustomersInner />
    </React.Suspense>
  );
}

function CustomersInner() {
  const router = useRouter();
  const editParam = useSearchParams().get('edit');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Customer | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);

  const load = useCallback(async (q = '') => {
    setLoading(true);
    try {
      const { data } = await api.get('/customers', { params: { search: q || undefined, includeInactive: true } });
      setCustomers(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const t = setTimeout(() => load(search), 300);
    return () => clearTimeout(t);
  }, [search, load]);

  // Each customer opens their full history page.
  const handleView = (id: string) => router.push(`/customers/${id}`);

  // Customer page "Edit" comes back here with ?edit=<id>.
  useEffect(() => {
    if (!editParam) return;
    api.get(`/customers/${editParam}`).then(({ data }) => setEditing(data)).catch(() => undefined);
  }, [editParam]);

  const handleToggle = async (id: string) => {
    await api.patch(`/customers/${id}/toggle`);
    load(search);
    if (selected?.id === id) setSelected((s) => (s ? { ...s, isActive: !s.isActive } : s));
  };

  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Customers</h1>
          <p className="text-sm text-gray-500 mt-0.5">{customers.length} records</p>
        </div>
        <button aria-label="Add Customer"
          onClick={() => setShowAdd(true)}
          className="flex items-center gap-2 px-4 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 shrink-0"
        >
          <Plus className="h-4 w-4" /> <span className="hidden sm:inline">Add Customer</span>
        </button>
      </div>

      {/* Search */}
      <div className="px-4 sm:px-6 py-3 bg-white border-b">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, phone, email or card no…"
            className="w-full pl-9 pr-4 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 sm:p-6">
        {loading ? (
          <div className="flex justify-center items-center h-40 text-gray-400">Loading…</div>
        ) : customers.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-400 gap-2">
            <Users className="h-10 w-10 opacity-40" />
            <p>{search ? 'No customers match your search' : 'No customers yet'}</p>
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="sm:hidden space-y-3">
              {customers.map((c) => (
                <div key={c.id} className={`bg-white rounded-xl border p-4 ${!c.isActive ? 'opacity-60' : ''}`}>
                  <button onClick={() => handleView(c.id)} className="w-full text-left">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <p className="font-semibold text-gray-900">
                            {c.cardNo && <span className="mr-1 font-mono text-xs text-blue-700">#{c.cardNo}</span>}{c.name}
                          </p>
                          {!c.isActive && <span className="text-xs px-1.5 py-0.5 rounded-full bg-red-100 text-red-600 font-medium">Inactive</span>}
                        </div>
                        <p className="text-sm text-gray-500 flex items-center gap-1 mt-0.5">
                          <Phone className="h-3.5 w-3.5" /> {c.phone}
                        </p>
                        {!!c.altPhones?.length && (
                          <p className="text-xs text-gray-400">Also: {c.altPhones.map((p) => (p.label ? `${p.phone} (${p.label})` : p.phone)).join(', ')}</p>
                        )}
                      </div>
                      <ChevronRight className="h-5 w-5 text-gray-300 shrink-0" />
                    </div>
                  </button>
                  <div className="flex justify-end mt-2">
                    <button
                      onClick={() => handleToggle(c.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium border ${
                        c.isActive ? 'hover:bg-red-50 text-gray-600 hover:text-red-600' : 'hover:bg-green-50 text-gray-600 hover:text-green-600'
                      }`}
                    >
                      {c.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden sm:block bg-white rounded-xl border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Card No</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Name</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Phone</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Email</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Status</th>
                    <th className="px-4 py-3 w-24"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {customers.map((c) => (
                    <tr key={c.id} className={`hover:bg-gray-50 ${!c.isActive ? 'opacity-50' : ''}`}>
                      <td className="px-4 py-3 font-mono text-blue-700 cursor-pointer" onClick={() => handleView(c.id)}>{c.cardNo || '—'}</td>
                      <td className="px-4 py-3 font-medium text-gray-900 cursor-pointer" onClick={() => handleView(c.id)}>{c.name}</td>
                      <td className="px-4 py-3 text-gray-600 cursor-pointer" onClick={() => handleView(c.id)}>
                        {c.phone}
                        {c.altPhones?.map((p) => (
                          <span key={p.phone} className="block text-xs text-gray-400">{p.phone}{p.label ? ` (${p.label})` : ''}</span>
                        ))}
                      </td>
                      <td className="px-4 py-3 text-gray-500 cursor-pointer" onClick={() => handleView(c.id)}>{c.email || '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`flex items-center gap-1 text-xs font-medium ${c.isActive ? 'text-green-600' : 'text-red-500'}`}>
                          {c.isActive ? <><UserCheck className="h-3.5 w-3.5" /> Active</> : <><UserX className="h-3.5 w-3.5" /> Inactive</>}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => handleToggle(c.id)}
                          className={`p-1.5 rounded text-xs font-medium transition-colors ${
                            c.isActive ? 'hover:bg-red-50 text-gray-400 hover:text-red-600' : 'hover:bg-green-50 text-gray-400 hover:text-green-600'
                          }`}
                          title={c.isActive ? 'Deactivate' : 'Activate'}
                        >
                          {c.isActive ? <UserX className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {showAdd && <CustomerFormModal onClose={() => setShowAdd(false)} onSave={() => { setShowAdd(false); load(search); }} />}
      {editing && (
        <CustomerFormModal
          customer={editing}
          onClose={() => { setEditing(null); if (editParam) router.push(`/customers/${editParam}`); }}
          onSave={() => {
            setEditing(null);
            if (editParam) router.push(`/customers/${editParam}`);
            else load(search);
          }}
        />
      )}
    </div>
  );
}

function CustomerFormModal({ customer, onClose, onSave }: { customer?: Customer; onClose: () => void; onSave: () => void }) {
  const isEdit = !!customer;
  const [form, setForm] = useState({
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    address: customer?.address ?? '',
    city: customer?.city ?? '',
    landmark: customer?.landmark ?? '',
    gstin: customer?.gstin ?? '',
    cardNo: customer?.cardNo ?? '',
  });
  // Other numbers (son, office…); the main phone stays the one above.
  const [alts, setAlts] = useState<Array<{ phone: string; label: string }>>(
    () => (customer?.altPhones ?? []).map((p) => ({ phone: p.phone, label: p.label ?? '' })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const canTag = useCanTagProducts();
  const [tags, setTags] = useState<ProductTag[]>([]);
  // Set once the customer is saved, so a retry after a product error only
  // saves the remaining products (never a second customer).
  const [savedId, setSavedId] = useState<string | null>(null);

  const handleSave = async () => {
    setError('');
    if (!form.name || !form.phone) { setError('Name and phone are required.'); return; }
    if (tags.some((t) => !t.productId)) { setError('Select a product for each product row, or remove the empty row.'); return; }
    setSaving(true);
    let customerId = savedId;
    try {
      if (!customerId) {
        const payload = {
          ...form,
          altPhones: alts.filter((a) => a.phone.trim()).map((a) => ({ phone: a.phone.trim(), label: a.label.trim() || undefined })),
        };
        if (isEdit) {
          await api.put(`/customers/${customer!.id}`, payload);
          customerId = customer!.id;
        } else {
          const { data } = await api.post('/customers', payload);
          customerId = data.id as string;
        }
        setSavedId(customerId);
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
    onSave();
  };

  const f = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((p) => ({ ...p, [k]: e.target.value }));
  // Once the customer is saved, closing still refreshes the list.
  const close = () => (savedId ? onSave() : onClose());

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
            { label: 'Phone *', key: 'phone', placeholder: '9876543210' },
            { label: '__alts__', key: '__alts__', placeholder: '' },
            { label: 'Email', key: 'email', placeholder: '' },
            { label: 'Address', key: 'address', placeholder: '' },
            { label: 'City', key: 'city', placeholder: '' },
            { label: 'Land Mark', key: 'landmark', placeholder: '' },
            { label: 'GSTIN', key: 'gstin', placeholder: '33XXXXX1234X1ZX' },
            { label: 'Card No / Customer ID', key: 'cardNo', placeholder: 'Number on the warranty card' },
          ].map(({ label, key, placeholder }) => key === '__alts__' ? (
            <div key={key} className="space-y-2">
              {alts.map((a, i) => (
                <div key={i} className="flex gap-2">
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
              <button type="button" onClick={() => setAlts((l) => [...l, { phone: '', label: '' }])} className="flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800">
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
