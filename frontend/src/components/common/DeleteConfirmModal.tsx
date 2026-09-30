'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import api from '@/lib/api';

interface Preview {
  title: string;
  effects: string[];
  warnings: string[];
  options?: Array<{ key: string; label: string; hint?: string }>;
}

// Permanent delete with a pop-up of everything linked to the record: the
// preview comes from the server, the person ticks any options and types
// DELETE to confirm.
export function DeleteConfirmModal({ previewUrl, deleteUrl, onClose, onDeleted }: {
  previewUrl: string;
  deleteUrl: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [options, setOptions] = useState<Record<string, boolean>>({});
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<Preview>(previewUrl)
      .then(({ data }) => setPreview(data))
      .catch((e) => setError(e?.response?.data?.message || 'Could not load what will be deleted'));
  }, [previewUrl]);

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const params: Record<string, string> = { confirm: 'DELETE' };
      for (const [k, v] of Object.entries(options)) if (v) params[k] = 'true';
      await api.delete(deleteUrl, { params });
      onDeleted();
    } catch (e: any) {
      const m = e?.response?.data?.message;
      setError((Array.isArray(m) ? m.join(', ') : m) || 'Could not delete');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="alertdialog" aria-labelledby="del-title">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-lg sm:rounded-2xl">
        <div className="flex shrink-0 items-start gap-3 border-b p-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-100"><Trash2 className="h-5 w-5 text-red-700" /></span>
          <div className="min-w-0 flex-1">
            <h2 id="del-title" className="font-bold text-gray-900">{preview?.title ?? 'Delete permanently'}</h2>
            <p className="text-xs text-gray-500">This can&apos;t be undone.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5 text-sm">
          {error && <p className="rounded bg-red-50 p-2 text-red-700">{error}</p>}
          {!preview && !error && <p className="text-gray-400">Checking what is linked…</p>}
          {preview && (
            <>
              {preview.effects.length > 0 && (
                <div>
                  <p className="mb-1 font-medium text-gray-800">This will also:</p>
                  <ul className="list-disc space-y-1 pl-5 text-gray-700">
                    {preview.effects.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </div>
              )}
              {preview.warnings.map((w, i) => (
                <p key={i} className="flex gap-2 rounded-lg bg-amber-50 p-2 text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {w}
                </p>
              ))}
              {(preview.options ?? []).map((o) => (
                <label key={o.key} className="flex items-start gap-2 rounded-lg border p-3">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-red-700" checked={!!options[o.key]} onChange={(e) => setOptions((p) => ({ ...p, [o.key]: e.target.checked }))} />
                  <span>
                    <span className="font-medium text-gray-900">{o.label}</span>
                    {o.hint && <span className="block text-xs text-gray-500">{o.hint}</span>}
                  </span>
                </label>
              ))}
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">Type DELETE to confirm</span>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="w-full rounded-lg border px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-red-500" aria-label="Type DELETE to confirm" />
              </label>
            </>
          )}
        </div>
        <div className="flex shrink-0 gap-3 border-t p-5">
          <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Keep it</button>
          <button
            onClick={confirm}
            disabled={!preview || typed.trim() !== 'DELETE' || busy}
            className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-40"
          >
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
        </div>
      </div>
    </div>
  );
}
