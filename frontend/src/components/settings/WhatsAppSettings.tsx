'use client';

import React, { useEffect, useState } from 'react';
import { MessageCircle, Save } from 'lucide-react';
import api from '@/lib/api';
import { DEFAULT_BILL_MESSAGE, DEFAULT_REMINDER_MESSAGE, PLACEHOLDERS, fillTemplate, loadMessaging } from '@/lib/whatsapp';

const SAMPLE = {
  name: 'Ravi', billNo: '045', amount: '4,720.00', date: '05 Oct 2026', link: 'https://…/b/…',
  details: '*Bill No. 045* · 05 Oct 2026\n\n1. Aqua Magna RO × 1 = ₹4,000.00\n   (Pump 1 year warranty)\n\nSub total: ₹4,000.00\nGST: ₹720.00\n*Total: ₹4,720.00*\nPaid: ₹2,000.00 (cash)\n*Balance due: ₹2,720.00*',
  product: 'Aqua Magna RO', due: '12 Oct 2026',
};

// Settings → WhatsApp messages: Google review link and the wording of the
// bill and service-reminder messages (Tamil or English).
export function WhatsAppSettings({ canEdit }: { canEdit: boolean }) {
  const [review, setReview] = useState('');
  const [bill, setBill] = useState('');
  const [reminder, setReminder] = useState('');
  const [shop, setShop] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    loadMessaging(true).then((m) => {
      setShop(m.name);
      setReview(m.reviewLink ?? '');
      setBill(m.waBillMessage ?? DEFAULT_BILL_MESSAGE);
      setReminder(m.waReminderMessage ?? DEFAULT_REMINDER_MESSAGE);
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await api.patch('/settings/store', { reviewLink: review, waBillMessage: bill, waReminderMessage: reminder });
      await loadMessaging(true);
      setMessage({ ok: true, text: 'Saved' });
    } catch (e: any) {
      const m = e?.response?.data?.message;
      setMessage({ ok: false, text: (Array.isArray(m) ? m.join(', ') : m) || 'Could not save' });
    } finally {
      setSaving(false);
    }
  };

  const preview = (tpl: string) => fillTemplate(tpl, { ...SAMPLE, shop, review });
  const box = 'w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 disabled:bg-gray-50';

  return (
    <div className="bg-white rounded-xl border p-6 space-y-4">
      <div className="flex items-center gap-2">
        <MessageCircle className="h-5 w-5 text-green-600" />
        <h2 className="font-semibold text-gray-900">WhatsApp messages</h2>
      </div>
      <p className="text-sm text-gray-500">
        &ldquo;Send on WhatsApp&rdquo; opens WhatsApp with the customer&apos;s number and this message filled in — staff just press Send.
        Placeholders: {PLACEHOLDERS.map(([k, l]) => <span key={k} className="mr-1 whitespace-nowrap"><code className="rounded bg-gray-100 px-1">{k}</code> {l};</span>)}
      </p>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-gray-700">Google review link</span>
        <input value={review} onChange={(e) => setReview(e.target.value)} disabled={!canEdit} placeholder="https://g.page/r/…/review" className={box} />
        <span className="text-xs text-gray-400">Google Business Profile → &ldquo;Ask for reviews&rdquo; → copy the link.</span>
      </label>
      <div className="grid gap-4 lg:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-700">Bill message</span>
          <textarea rows={6} value={bill} onChange={(e) => setBill(e.target.value)} disabled={!canEdit} className={box} />
          <span className="mt-1 block whitespace-pre-wrap rounded-lg bg-green-50 p-2 text-xs text-gray-700">{preview(bill)}</span>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-700">Service reminder message</span>
          <textarea rows={6} value={reminder} onChange={(e) => setReminder(e.target.value)} disabled={!canEdit} className={box} />
          <span className="mt-1 block whitespace-pre-wrap rounded-lg bg-green-50 p-2 text-xs text-gray-700">{preview(reminder)}</span>
        </label>
      </div>
      {message && <p className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <button onClick={save} disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-red-700 text-white rounded-lg text-sm font-medium hover:bg-red-800 disabled:opacity-50">
            <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save WhatsApp settings'}
          </button>
          <button onClick={() => { setBill(DEFAULT_BILL_MESSAGE); setReminder(DEFAULT_REMINDER_MESSAGE); }} className="px-4 py-2 border rounded-lg text-sm text-gray-700 hover:bg-gray-50">
            Use default wording
          </button>
        </div>
      )}
    </div>
  );
}
