'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Search, Users, Plus, Phone, ChevronRight, X, Pencil, UserCheck, UserX, Package } from 'lucide-react';
import api from '@/lib/api';
import { useRouter, useSearchParams } from 'next/navigation';
import { CustomerFormModal } from '@/components/customers/CustomerFormModal';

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
  countryCode?: string;
  altPhones?: Array<{ phone: string; countryCode?: string; label: string | null }>;
  products?: string[];
  invoices?: { id: string; invoiceNumber: string; totalAmount: string; status: string; createdAt: string }[];
}

const PAGE = 50;

const STATUS_STYLE: Record<string, string> = {
  PAID: 'bg-green-100 text-green-700',
  PARTIALLY_PAID: 'bg-amber-100 text-amber-700',
  CANCELLED: 'bg-red-100 text-red-600',
  RETURNED: 'bg-purple-100 text-purple-700',
  DRAFT: 'bg-gray-100 text-gray-600',
};

// What the customer bought, newest first: the first two, then "+N more".
function ProductList({ names }: { names: string[] }) {
  return (
    <span title={names.join(', ')}>
      {names.slice(0, 2).join(', ')}
      {names.length > 2 && <span className="text-gray-400"> +{names.length - 2} more</span>}
    </span>
  );
}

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
  const [total, setTotal] = useState(0);
  const [sort, setSort] = useState<'card' | 'name'>('card');
  const [loadingMore, setLoadingMore] = useState(false);

  // One page of the full list (sorted on the server). A reload keeps however
  // many rows were already showing, so saving doesn't jump back to the top.
  const fetchPage = useCallback(
    (q: string, offset: number, limit: number) =>
      api.get('/customers', {
        params: { search: q || undefined, includeInactive: true, withProducts: true, paged: true, sort, offset, limit },
      }).then(({ data }) => data as { items: Customer[]; total: number }),
    [sort],
  );

  const load = useCallback(async (q = '', keep = 0) => {
    setLoading(true);
    try {
      const data = await fetchPage(q, 0, Math.max(PAGE, keep));
      setCustomers(data.items);
      setTotal(data.total);
    } finally {
      setLoading(false);
    }
  }, [fetchPage]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const data = await fetchPage(search, customers.length, PAGE);
      setCustomers((prev) => [...prev, ...data.items.filter((c) => !prev.some((p) => p.id === c.id))]);
      setTotal(data.total);
    } finally {
      setLoadingMore(false);
    }
  };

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
    load(search, customers.length);
    if (selected?.id === id) setSelected((s) => (s ? { ...s, isActive: !s.isActive } : s));
  };

  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Customers</h1>
          <p className="text-sm text-gray-500 mt-0.5">{total} records</p>
        </div>
        <button aria-label="Add Customer"
          onClick={() => setShowAdd(true)}
          className="flex items-center gap-2 px-4 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 shrink-0"
        >
          <Plus className="h-4 w-4" /> <span className="hidden sm:inline">Add Customer</span>
        </button>
      </div>

      {/* Search */}
      <div className="px-4 sm:px-6 py-3 bg-white border-b flex items-center gap-2">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, phone, card no or product…"
            className="w-full pl-9 pr-4 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as 'card' | 'name')}
          aria-label="Sort customers"
          className="shrink-0 rounded-lg border bg-white px-2 py-2 text-sm"
        >
          <option value="card">Card no</option>
          <option value="name">Name</option>
        </select>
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
                        {!!c.products?.length && (
                          <p className="text-xs text-gray-600 mt-1 flex items-start gap-1">
                            <Package className="h-3.5 w-3.5 mt-px shrink-0 text-gray-400" /> <ProductList names={c.products} />
                          </p>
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
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Products</th>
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
                      <td className="px-4 py-3 text-gray-600 cursor-pointer" onClick={() => handleView(c.id)}>
                        {c.products?.length ? <ProductList names={c.products} /> : <span className="text-gray-400">—</span>}
                      </td>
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

            {customers.length < total && (
              <div className="mt-4 flex flex-col items-center gap-1">
                <button
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="rounded-lg border bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
                <span className="text-xs text-gray-400">Showing {customers.length} of {total}</span>
              </div>
            )}
          </>
        )}
      </div>

      {showAdd && (
        <CustomerFormModal
          onClose={() => setShowAdd(false)}
          onSave={() => { setShowAdd(false); load(search, customers.length + 1); }}
          onUseExisting={(c) => { setShowAdd(false); router.push(`/customers/${c.id}`); }}
          useExistingLabel="Open customer — add the new product there"
        />
      )}
      {editing && (
        <CustomerFormModal
          customer={editing}
          onClose={() => { setEditing(null); if (editParam) router.push(`/customers/${editParam}`); }}
          onSave={() => {
            setEditing(null);
            if (editParam) router.push(`/customers/${editParam}`);
            else load(search, customers.length);
          }}
        />
      )}
    </div>
  );
}
