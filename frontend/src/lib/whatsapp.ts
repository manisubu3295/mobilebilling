'use client';

import api from '@/lib/api';

// One-tap WhatsApp: the message is prepared here and WhatsApp opens with the
// customer's number and the text filled in — staff just press Send. Uses the
// shop's own WhatsApp (wa.me), no paid API.

export interface Messaging {
  name: string;
  phone: string | null;
  reviewLink: string | null;
  waBillMessage: string | null;
  waReminderMessage: string | null;
}

export const DEFAULT_BILL_MESSAGE =
  'Dear {name}, thank you for choosing {shop}!\nYour bill No. {billNo} for ₹{amount} ({date}):\n{link}\n\nPlease share your feedback on Google: {review}';
export const DEFAULT_REMINDER_MESSAGE =
  'Dear {name}, your {product} service is due on {due}. Please reply with a convenient time for our technician visit.\n— {shop}';

export const PLACEHOLDERS: Array<[string, string]> = [
  ['{name}', 'customer name'], ['{shop}', 'shop name'], ['{billNo}', 'bill number'], ['{amount}', 'bill total'],
  ['{date}', 'bill date'], ['{link}', 'bill link'], ['{review}', 'Google review link'], ['{product}', 'product (reminders)'], ['{due}', 'service due date (reminders)'],
];

let cache: Promise<Messaging> | null = null;
export function loadMessaging(force = false): Promise<Messaging> {
  if (!cache || force) {
    cache = api.get<Messaging>('/settings/messaging').then(({ data }) => data).catch(() => {
      cache = null;
      return { name: '', phone: null, reviewLink: null, waBillMessage: null, waReminderMessage: null };
    });
  }
  return cache;
}

// Fills {placeholders}; a line whose placeholder has no value (e.g. no review
// link set yet) is left out instead of sending a half-empty line.
export function fillTemplate(template: string, values: Record<string, string | null | undefined>): string {
  return template
    .split('\n')
    .filter((line) => !Array.from(line.matchAll(/\{(\w+)\}/g)).some(([, k]) => k in values && !values[k]))
    .map((line) => line.replace(/\{(\w+)\}/g, (m, k) => (k in values ? String(values[k] ?? '') : m)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// wa.me wants the number with country code and no symbols (India by default).
export function waNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.length === 11 && digits.startsWith('0')) return '91' + digits.slice(1);
  return digits;
}

export function waUrl(phone: string, text: string): string {
  return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
}

// In the Android app a new window is not possible — hand the link to the
// system (it opens WhatsApp); in a browser, a new tab.
export function openWhatsApp(phone: string, text: string) {
  const url = waUrl(phone, text);
  const cap = (window as any).Capacitor;
  if (cap?.isNativePlatform?.()) window.location.href = url;
  else window.open(url, '_blank', 'noopener');
}

export const dateText = (d: string | Date) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
