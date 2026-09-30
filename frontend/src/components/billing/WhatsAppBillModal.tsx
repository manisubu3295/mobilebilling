'use client';

import React, { useEffect, useState } from 'react';
import { MessageCircle, X } from 'lucide-react';
import api from '@/lib/api';
import { DEFAULT_BILL_MESSAGE, dateText, fillTemplate, loadMessaging, openWhatsApp } from '@/lib/whatsapp';

export interface ShareableBill {
  id: string;
  billNo?: string | null;
  invoiceNumber: string;
  totalAmount: string | number;
  createdAt: string;
  customer?: { name?: string | null; phone?: string | null; altPhones?: Array<{ phone: string; label?: string | null }> | null } | null;
}

// "Send on WhatsApp": the bill link + review link in a ready message; pick the
// number (or type one), check the text, open WhatsApp.
export function WhatsAppBillModal({ bill, onClose }: { bill: ShareableBill; onClose: () => void }) {
  const numbers = [
    ...(bill.customer?.phone ? [{ phone: bill.customer.phone, label: 'Main' }] : []),
    ...(bill.customer?.altPhones ?? []).map((p) => ({ phone: p.phone, label: p.label || 'Other' })),
  ];
  const [phone, setPhone] = useState(numbers[0]?.phone ?? '');
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([loadMessaging(), api.get<{ token: string }>(`/billing/invoices/${bill.id}/share`)])
      .then(([m, { data }]) => {
        setText(fillTemplate(m.waBillMessage || DEFAULT_BILL_MESSAGE, {
          name: bill.customer?.name || 'Customer',
          shop: m.name,
          billNo: bill.billNo || bill.invoiceNumber,
          amount: Number(bill.totalAmount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
          date: dateText(bill.createdAt),
          link: `${window.location.origin}/b/${data.token}`,
          review: m.reviewLink,
        }));
      })
      .catch((e) => setError(e?.response?.data?.message || 'Could not prepare the message'));
  }, [bill]);

  const digits = phone.replace(/\D/g, '');
  const send = () => {
    if (digits.length < 10) { setError('Enter the WhatsApp number.'); return; }
    openWhatsApp(phone, text);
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
          {numbers.length > 1 && (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Number">
              {numbers.map((n) => (
                <button key={n.phone} role="radio" aria-checked={phone === n.phone} onClick={() => setPhone(n.phone)}
                  className={`rounded-full border px-3 py-1.5 text-sm ${phone === n.phone ? 'border-green-600 bg-green-50 text-green-800' : 'text-gray-600 hover:bg-gray-50'}`}>
                  {n.phone} <span className="text-xs text-gray-500">({n.label})</span>
                </button>
              ))}
            </div>
          )}
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">WhatsApp number</span>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98xxxxxxxx" className="w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Message</span>
            <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Preparing…" className="w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
          <p className="text-xs text-gray-500">WhatsApp opens with this message — press Send there. The wording and review link are set in Settings → WhatsApp messages.</p>
        </div>
        <div className="flex shrink-0 gap-3 border-t p-5">
          <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
          <button onClick={send} disabled={!text} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-600 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
            <MessageCircle className="h-4 w-4" /> Open WhatsApp
          </button>
        </div>
      </div>
    </div>
  );
}
