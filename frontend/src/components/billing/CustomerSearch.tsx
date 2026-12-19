'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import api from '@/lib/api';
import { CustomerFormModal } from '@/components/customers/CustomerFormModal';
import { phonesText } from '@/lib/print-a4';

interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  cardNo?: string | null;
  customFields?: Record<string, any>;
  countryCode?: string;
  altPhones?: Array<{ phone: string; countryCode?: string; label: string | null }>;
}

interface CustomerSearchProps {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

export function CustomerSearch({ selectedId, onSelect }: CustomerSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  const selectedRef = useRef<Customer | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  // Keep the selected-customer chip in sync with the store's customerId —
  // covers page reload / persisted cart where this component remounts
  // with no local `selected` state even though a customer was already chosen.
  useEffect(() => {
    if (!selectedId) {
      if (selectedRef.current) setSelected(null);
      return;
    }
    if (selectedRef.current?.id === selectedId) return;

    let cancelled = false;
    api.get(`/customers/${selectedId}`)
      .then(({ data }) => { if (!cancelled) setSelected(data); })
      .catch(() => { if (!cancelled) onSelect(null); }); // stale/invalid id — drop it
    return () => { cancelled = true; };
  }, [selectedId, onSelect]);

  const searchIdRef = useRef(0);

  const handleSearch = useCallback(async (val: string) => {
    const requestId = ++searchIdRef.current;
    setLoading(true);
    try {
      const { data } = await api.get('/customers', { params: { search: val } });
      if (requestId === searchIdRef.current) setResults(data || []);
    } catch {
      if (requestId === searchIdRef.current) setResults([]);
    } finally {
      if (requestId === searchIdRef.current) setLoading(false);
    }
  }, []);

  // Debounce so we don't fire a request per keystroke — avoids hammering the
  // API (and tripping its rate limit) and out-of-order responses clobbering
  // the results for whatever was most recently typed.
  useEffect(() => {
    if (query.trim().length < 3) {
      searchIdRef.current++; // invalidate any in-flight request
      setResults([]);
      setLoading(false);
      return;
    }
    const timer = setTimeout(() => handleSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query, handleSearch]);

  const handleSelect = (customer: Customer) => {
    setSelected(customer);
    onSelect(customer.id);
    setQuery('');
    setResults([]);
  };

  const handleClear = () => {
    setSelected(null);
    onSelect(null);
  };

  if (selected) {
    return (
      <div className="flex items-center justify-between bg-red-50 border border-red-200 rounded-lg px-3 py-2">
        <div>
          <p className="text-sm font-semibold text-red-900">{selected.name}</p>
          <p className="text-xs text-red-600">
            {selected.cardNo && `#${selected.cardNo} · `}
            {phonesText(selected)}
            {selected.customFields?.vehicle_no && ` · ${selected.customFields.vehicle_no}`}
            {selected.customFields?.re_model && ` · ${selected.customFields.re_model}`}
          </p>
        </div>
        <button onClick={handleClear} className="text-red-400 hover:text-red-700">
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customer by name, phone or card no..."
            className="w-full pl-9 pr-4 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="px-3 py-2 border rounded-lg hover:bg-gray-50 text-sm flex items-center gap-1 text-gray-600"
        >
          <UserPlus className="h-4 w-4" /> New
        </button>
      </div>

      {query.trim().length >= 3 && (loading || results.length > 0) && (
        <div className="absolute top-full left-0 right-0 z-10 mt-1 bg-white border rounded-lg shadow-lg max-h-40 overflow-auto">
          {loading && results.length === 0 && (
            <p className="px-3 py-2 text-sm text-gray-400">Searching…</p>
          )}
          {results.map((c) => (
            <button
              key={c.id}
              onClick={() => handleSelect(c)}
              className="w-full text-left px-3 py-2 hover:bg-gray-50 flex justify-between text-sm"
            >
              <span className="font-medium">{c.name}</span>
              <span className="text-right text-gray-500">
                {c.cardNo ? `#${c.cardNo} · ` : ''}{c.phone}
                {!!c.altPhones?.length && <span className="block text-xs text-gray-400">{c.altPhones.map((p) => p.phone).join(', ')}</span>}
              </span>
            </button>
          ))}
        </div>
      )}

      {showCreate && (
        <CustomerFormModal
          onClose={() => setShowCreate(false)}
          onSave={(c) => { setShowCreate(false); if (c) handleSelect(c); }}
          onUseExisting={(c) => { setShowCreate(false); handleSelect(c as any); }}
          useExistingLabel="Bill to this customer"
        />
      )}
    </div>
  );
}
