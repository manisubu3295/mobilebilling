'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';
import api from '@/lib/api';
import { ServiceType, loadServiceTypes } from '@/lib/service-types';

const errMsg = (e: any, fallback: string) => {
  const m = e?.response?.data?.message;
  return Array.isArray(m) ? m.join(', ') : m || fallback;
};

// Settings → Service types: the choices on service bills and visits.
export function ServiceTypeSettings({ canEdit }: { canEdit: boolean }) {
  const [types, setTypes] = useState<ServiceType[] | null>(null);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    const list = await loadServiceTypes(true);
    setTypes(list);
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(errMsg(e, 'Could not save'));
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    run(async () => { await api.post('/service-types', { name }); setNewName(''); });
  };

  // Swap sort positions with the neighbour (renumbered 1..n so gaps never matter).
  const move = (index: number, dir: -1 | 1) => {
    if (!types) return;
    const order = [...types];
    const j = index + dir;
    if (j < 0 || j >= order.length) return;
    [order[index], order[j]] = [order[j], order[index]];
    run(() => Promise.all(order.map((t, i) => (t.sortOrder !== i + 1 ? api.patch(`/service-types/${t.id}`, { sortOrder: i + 1 }) : null))));
  };

  const remove = (t: ServiceType) => {
    if (!window.confirm(`Delete "${t.name}"?`)) return;
    run(() => api.delete(`/service-types/${t.id}`));
  };

  return (
    <div className="bg-white rounded-xl border p-6 space-y-4">
      <div className="flex items-center gap-2">
        <ListChecks className="h-5 w-5 text-red-700" />
        <h2 className="font-semibold text-gray-900">Service Types</h2>
      </div>
      <p className="text-sm text-gray-500">
        The choices on service bills and visits. Hide a type to stop offering it; bills that already use it keep it.
      </p>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      {types === null ? (
        <p className="text-sm text-gray-400">Loading…</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {types.map((t, i) => (
            <li key={t.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              {editing?.id === t.id ? (
                <input
                  autoFocus
                  value={editing.name}
                  onChange={(e) => setEditing({ id: t.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') run(async () => { await api.patch(`/service-types/${t.id}`, { name: editing.name }); setEditing(null); });
                    if (e.key === 'Escape') setEditing(null);
                  }}
                  className="min-w-0 flex-1 rounded border px-2 py-1"
                  aria-label="Service type name"
                />
              ) : (
                <span className={`min-w-0 flex-1 truncate ${t.isActive ? 'text-gray-800' : 'text-gray-400 line-through'}`}>{t.name}</span>
              )}
              {!t.isActive && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">Hidden</span>}
              {canEdit && (
                <div className="flex shrink-0 items-center gap-0.5">
                  {editing?.id === t.id ? (
                    <button
                      disabled={busy}
                      onClick={() => run(async () => { await api.patch(`/service-types/${t.id}`, { name: editing.name }); setEditing(null); })}
                      className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Save
                    </button>
                  ) : (
                    <IconBtn label={`Rename ${t.name}`} onClick={() => setEditing({ id: t.id, name: t.name })} disabled={busy}><Pencil className="h-3.5 w-3.5" /></IconBtn>
                  )}
                  <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={busy || i === 0}><ArrowUp className="h-3.5 w-3.5" /></IconBtn>
                  <IconBtn label="Move down" onClick={() => move(i, 1)} disabled={busy || i === types.length - 1}><ArrowDown className="h-3.5 w-3.5" /></IconBtn>
                  <IconBtn label={t.isActive ? `Hide ${t.name}` : `Show ${t.name}`} onClick={() => run(() => api.patch(`/service-types/${t.id}`, { isActive: !t.isActive }))} disabled={busy}>
                    {t.isActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </IconBtn>
                  <IconBtn label={`Delete ${t.name}`} onClick={() => remove(t)} disabled={busy}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            placeholder="New service type, e.g. Softener service"
            className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
          <button onClick={add} disabled={busy || !newName.trim()} className="flex items-center gap-1.5 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50">
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} title={label} aria-label={label} className="rounded p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-30">
      {children}
    </button>
  );
}
