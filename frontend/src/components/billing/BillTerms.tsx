'use client';

import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, FileText } from 'lucide-react';
import api from '@/lib/api';

// Which Settings box a bill's default terms come from.
export type TermsKind = 'GST_SALES' | 'SALES' | 'SERVICE' | 'QUOTATION';
export type BillTerms = Record<TermsKind, string>;

let cache: Promise<BillTerms> | null = null;

// After Settings saves new defaults.
export function clearBillTermsCache() {
  cache = null;
}

// Settings defaults, fetched once and reused by every bill screen.
export function loadBillTerms(): Promise<BillTerms> {
  if (!cache) {
    cache = api.get<BillTerms>('/settings/bill-terms')
      .then(({ data }) => data)
      .catch(() => {
        cache = null;
        return { GST_SALES: '', SALES: '', SERVICE: '', QUOTATION: '' };
      });
  }
  return cache;
}

// The terms for the bill being made: the Settings default for `kind` until
// the person edits them; switching kind (e.g. GST on/off) reloads the default
// unless they were edited. `value` is what to send with the bill.
export function useBillTerms(kind: TermsKind) {
  const [defaults, setDefaults] = useState<BillTerms | null>(null);
  const [value, setValue] = useState('');
  const [edited, setEdited] = useState(false);

  useEffect(() => {
    let live = true;
    loadBillTerms().then((d) => live && setDefaults(d));
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (defaults && !edited) setValue(defaults[kind]);
  }, [defaults, kind, edited]);

  return {
    value,
    loaded: defaults !== null,
    onChange: (v: string) => { setValue(v); setEdited(true); },
    // After a bill is saved: the next one starts from the default again.
    reset: () => { setEdited(false); if (defaults) setValue(defaults[kind]); },
  };
}

// Collapsible "Terms & Conditions" box on a bill screen.
export function BillTermsField({ value, onChange, loaded = true }: { value: string; onChange: (v: string) => void; loaded?: boolean }) {
  const [open, setOpen] = useState(false);
  const lines = value.split('\n').filter((l) => l.trim()).length;
  return (
    <div className="rounded-lg border bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
        aria-expanded={open}
      >
        <FileText className="h-4 w-4 text-gray-500" />
        <span className="font-medium text-gray-700">Terms &amp; Conditions</span>
        <span className="text-xs text-gray-400">{!loaded ? 'Loading…' : lines ? `${lines} line${lines === 1 ? '' : 's'}` : 'None'}</span>
        {open ? <ChevronUp className="ml-auto h-4 w-4 text-gray-400" /> : <ChevronDown className="ml-auto h-4 w-4 text-gray-400" />}
      </button>
      {open && (
        <div className="border-t px-3 pb-3 pt-2">
          <textarea
            rows={4}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="One condition per line"
            className="w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
          <p className="mt-1 text-xs text-gray-400">Changes apply to this bill only. Defaults are in Settings.</p>
        </div>
      )}
    </div>
  );
}
