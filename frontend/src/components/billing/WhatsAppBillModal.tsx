'use client';

import React, { useEffect, useState } from 'react';
import { Lock, MessageCircle, X } from 'lucide-react';
import api from '@/lib/api';
import { PrintedBill, billMessage, loadMessaging, openWhatsApp, phoneLabel } from '@/lib/whatsapp';

// Any bill object with its id — the rest is loaded fresh from the server.
export interface ShareableBill {
  id: string;
  [key: string]: unknown;
}

interface WaNumber { phone: string; countryCode?: string; label: string }

// "Send on WhatsApp": the full bill (items, totals, paid, balance) and its
// link in a ready message, sent to the customer's own number. The message and
// link can't be edited here — only an optional note can be added.
export function WhatsAppBillModal({ bill, onClose }: { bill: ShareableBill; onClose: () => void }) {
  const [numbers, setNumbers] = useState<WaNumber[] | null>(null);
  const [pick, setPick] = useState(0);
  const [typed, setTyped] = useState({ phone: '', countryCode: '91' });
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([loadMessaging(), api.get<{ token: string; bill: PrintedBill }>(`/billing/invoices/${bill.id}/share`)])
      .then(([m, { data }]) => {
        const c = data.bill.customer;
        setNumbers(c ? [
          { phone: c.phone, countryCode: c.countryCode, label: 'Main' },
          ...(c.altPhones ?? []).map((p) => ({ phone: p.phone, countryCode: p.countryCode, label: p.label || 'Other' })),
        ] : []);
        setMessage(billMessage(data.bill, `${window.location.origin}/b/${data.token}`, m));
      })
      .catch((e) => setError(e?.response?.data?.message || 'Could not prepare the message'));
  }, [bill.id]);

  const onFile = !!numbers?.length;
  const to = onFile ? numbers![pick] : typed;
  const text = note.trim() ? `${message}\n\n${note.trim()}` : message;
  const send = () => {
    if (to.phone.replace(/\D/g, '').length < 6) { setError('Enter the WhatsApp number.'); return; }
    openWhatsApp(to.phone, text, to.countryCode);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex shrink-0 items-center gap-2 border-b p-5">
          <MessageCircle className="h-5 w-5 text-green-600" />
          <h2 className="text-lg font-bold">Send bill on WhatsApp</h2>
          <button onClick={onClose} aria-label="Close" className="ml-auto text-gray-400 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">
          {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
          {numbers === null && !error && <p className="text-sm text-gray-400">Preparing…</p>}
          {onFile && (
            <div>
              <span className="mb-1 block text-xs font-medium text-gray-600">Send to</span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="WhatsApp number">
                {numbers!.map((n, i) => (
                  <button key={n.phone} role="radio" aria-checked={pick === i} onClick={() => setPick(i)}
                    className={`rounded-full border px-3 py-1.5 text-sm ${pick === i ? 'border-green-600 bg-green-50 text-green-800' : 'text-gray-600 hover:bg-gray-50'}`}>
                    {phoneLabel(n.phone, n.countryCode)} <span className="text-xs text-gray-500">({n.label})</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {numbers !== null && !onFile && (
            <div>
              <span className="mb-1 block text-xs font-medium text-gray-600">WhatsApp number (no customer number on this bill)</span>
              <div className="flex gap-2">
                <span className="flex items-center rounded-lg border bg-gray-50 pl-2 text-sm text-gray-500">+
                  <input value={typed.countryCode} onChange={(e) => setTyped((t) => ({ ...t, countryCode: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                    aria-label="Country code" className="w-12 bg-transparent px-1 py-2 text-gray-900 focus:outline-none" inputMode="numeric" />
                </span>
                <input type="tel" value={typed.phone} onChange={(e) => setTyped((t) => ({ ...t, phone: e.target.value }))} placeholder="98xxxxxxxx"
                  aria-label="WhatsApp number" className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm" />
              </div>
            </div>
          )}
          {message && (
            <>
              <div>
                <span className="mb-1 flex items-center gap-1 text-xs font-medium text-gray-600"><Lock className="h-3 w-3" /> Message (bill details and link can&apos;t be changed)</span>
                <p data-testid="wa-message" className="max-h-72 overflow-y-auto overflow-x-hidden whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg border bg-green-50 p-3 text-sm text-gray-800">{message}</p>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-600">Add a note (optional)</span>
                <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Installation on Monday"
                  className="w-full rounded-lg border px-3 py-2 text-sm" />
              </label>
            </>
          )}
          <p className="text-xs text-gray-500">WhatsApp opens with this message — press Send there. The wording and review link are set in Settings → WhatsApp messages.</p>
        </div>
        <div className="flex shrink-0 gap-3 border-t p-5">
          <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={send} disabled={!message} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-600 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
            <MessageCircle className="h-4 w-4" /> Open WhatsApp
          </button>
        </div>
      </div>
    </div>
  );
}
