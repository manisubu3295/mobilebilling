'use client';

import React, { useEffect, useState } from 'react';
import { X, Pencil, Trash2, Check, EyeOff, Eye } from 'lucide-react';
import api from '@/lib/api';

// Manage categories: rename, hide, delete, or merge one into another (delete
// and move its products). Every product needs a category, so a category that
// still has products must say where they go. A hidden category keeps its
// products but isn't offered when adding or editing a product.

interface Category { id: string; name: string; productCount: number; isActive?: boolean }

function errMsg(e: any, fallback: string) {
  const m = e?.response?.data?.message;
  return (Array.isArray(m) ? m.join(', ') : m) || fallback;
}

export function CategoriesModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [cats, setCats] = useState<Category[] | null>(null);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<{ cat: Category; moveTo: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api.get('/inventory/categories').then(({ data }) => setCats(data)).catch((e) => setError(errMsg(e, 'Could not load categories')));
  useEffect(() => { load(); }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setRenaming(null);
      setDeleting(null);
      await load();
      onChanged();
    } catch (e) {
      setError(errMsg(e, 'Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  const saveRename = () => renaming && run(() => api.patch(`/inventory/categories/${renaming.id}`, { name: renaming.name }));
  const toggleHidden = (c: Category) => run(() => api.patch(`/inventory/categories/${c.id}`, { isActive: c.isActive === false }));
  const confirmDelete = () =>
    deleting && run(() => api.delete(`/inventory/categories/${deleting.cat.id}`, { params: deleting.moveTo ? { moveTo: deleting.moveTo } : {} }));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex items-start justify-between border-b px-5 py-4">
          <div>
            <h2 className="text-lg font-bold">Categories</h2>
            <p className="text-xs text-gray-500">Rename, hide, delete, or merge duplicates (delete one and move its products into the other). Hidden categories aren&apos;t offered for new products.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {error && <p className="mb-2 rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
          {cats === null ? (
            <p className="py-6 text-center text-sm text-gray-400">Loading…</p>
          ) : cats.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-400">No categories yet</p>
          ) : (
            <ul className="divide-y">
              {cats.map((c) => (
                <li key={c.id} className="py-2">
                  {renaming?.id === c.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        autoFocus
                        value={renaming.name}
                        onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }}
                        aria-label={`New name for ${c.name}`}
                        className="flex-1 rounded-lg border px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                      <button onClick={saveRename} disabled={busy || !renaming.name.trim()} aria-label="Save name" className="rounded-lg bg-red-700 p-2 text-white hover:bg-red-800 disabled:opacity-50"><Check className="h-4 w-4" /></button>
                      <button onClick={() => setRenaming(null)} aria-label="Cancel rename" className="rounded-lg border p-2 text-gray-500 hover:bg-gray-50"><X className="h-4 w-4" /></button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm font-medium ${c.isActive === false ? 'text-gray-400 line-through' : 'text-gray-900'}`}>{c.name}</p>
                        <p className="text-xs text-gray-500">
                          {c.productCount} product{c.productCount === 1 ? '' : 's'}
                          {c.isActive === false && <span className="ml-1.5 rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600">Hidden</span>}
                        </p>
                      </div>
                      <button
                        onClick={() => toggleHidden(c)}
                        disabled={busy}
                        aria-label={c.isActive === false ? `Show ${c.name}` : `Hide ${c.name}`}
                        title={c.isActive === false ? 'Show again' : 'Hide (inactive)'}
                        className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
                      >
                        {c.isActive === false ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      </button>
                      <button onClick={() => { setDeleting(null); setRenaming({ id: c.id, name: c.name }); }} aria-label={`Rename ${c.name}`} title="Rename" className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => { setRenaming(null); setDeleting({ cat: c, moveTo: '' }); }} aria-label={`Delete ${c.name}`} title="Delete" className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  )}

                  {deleting?.cat.id === c.id && (
                    <div className="mt-2 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
                      {c.productCount > 0 ? (
                        <>
                          <p className="text-red-800">
                            “{c.name}” has {c.productCount} product{c.productCount === 1 ? '' : 's'}. Move {c.productCount === 1 ? 'it' : 'them'} to:
                          </p>
                          <select
                            value={deleting.moveTo}
                            onChange={(e) => setDeleting({ cat: c, moveTo: e.target.value })}
                            aria-label="Move products to"
                            className="w-full rounded-lg border bg-white px-2 py-2 text-sm"
                          >
                            <option value="">Choose a category…</option>
                            {cats.filter((o) => o.id !== c.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                          </select>
                        </>
                      ) : (
                        <p className="text-red-800">Delete “{c.name}”? No products use it.</p>
                      )}
                      <div className="flex gap-2">
                        <button onClick={() => setDeleting(null)} className="flex-1 rounded-lg border bg-white py-1.5 text-gray-600 hover:bg-gray-50">Cancel</button>
                        <button
                          onClick={confirmDelete}
                          disabled={busy || (c.productCount > 0 && !deleting.moveTo)}
                          className="flex-1 rounded-lg bg-red-700 py-1.5 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          {busy ? 'Deleting…' : c.productCount > 0 ? 'Move & delete' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
