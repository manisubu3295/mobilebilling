'use client';

import React, { useEffect, useId, useState } from 'react';
import api from '@/lib/api';

// A staff technician (user) or a typed-in name for a temporary technician.
export interface TechChoice { id: string; name: string }
export const NO_TECH: TechChoice = { id: '', name: '' };

const OTHER = '__other__';

let names: Promise<string[]> | null = null;
function loadTypedNames(): Promise<string[]> {
  if (!names) names = api.get<string[]>('/billing/technician-names').then(({ data }) => data).catch(() => { names = null; return []; });
  return names;
}

// Label for a visit / bill: staff name, or the typed name marked (temp).
export function techLabel(user?: { name: string } | null, typed?: string | null): string | null {
  return user?.name ?? (typed ? `${typed} (temp)` : null);
}

export function TechnicianPicker({ staff, value, onChange, emptyLabel = 'Assign later', className = '' }: {
  staff: Array<{ id: string; name: string }>;
  value: TechChoice;
  onChange: (v: TechChoice) => void;
  emptyLabel?: string;
  className?: string;
}) {
  const listId = useId();
  const [typing, setTyping] = useState(!value.id && !!value.name);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => { loadTypedNames().then(setSuggestions); }, []);
  useEffect(() => { if (!value.id && value.name) setTyping(true); }, [value.id, value.name]);

  return (
    <div className={`space-y-2 ${className}`}>
      <select
        value={typing ? OTHER : value.id}
        onChange={(e) => {
          if (e.target.value === OTHER) { setTyping(true); onChange({ id: '', name: value.id ? '' : value.name }); return; }
          setTyping(false);
          onChange({ id: e.target.value, name: '' });
        }}
        className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
        aria-label="Technician"
      >
        <option value="">{emptyLabel}</option>
        {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        <option value={OTHER}>Other — type a name…</option>
      </select>
      {typing && (
        <>
          <input
            autoFocus
            value={value.name}
            onChange={(e) => onChange({ id: '', name: e.target.value })}
            placeholder="Temporary technician's name"
            list={listId}
            maxLength={80}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            aria-label="Technician name"
          />
          <datalist id={listId}>{suggestions.map((n) => <option key={n} value={n} />)}</datalist>
        </>
      )}
    </div>
  );
}
