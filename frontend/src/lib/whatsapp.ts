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
  'Dear {name}, thank you for choosing {shop}!\n\n{details}\n\nView / download your bill: {link}\n\nPlease share your feedback on Google: {review}';
export const DEFAULT_REMINDER_MESSAGE =
  'Dear {name}, your {product} service is due on {due}. Please reply with a convenient time for our technician visit.\n— {shop}';

export const PLACEHOLDERS: Array<[string, string]> = [
  ['{name}', 'customer name'], ['{shop}', 'shop name'], ['{billNo}', 'bill number'], ['{amount}', 'bill total'],
  ['{date}', 'bill date'], ['{details}', 'full bill: items, totals, paid, balance'], ['{link}', 'bill link'], ['{review}', 'Google review link'], ['{product}', 'product (reminders)'], ['{due}', 'service due date (reminders)'],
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

// wa.me wants the number with its country code and no symbols. The code comes
// from the customer record (India, 91, when not set). A number typed with a
// leading 0 drops it; one already starting with the code is left alone.
export function waNumber(phone: string, countryCode?: string | null): string {
  const cc = (countryCode || '91').replace(/\D/g, '') || '91';
  let digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+')) return digits;
  if (digits.startsWith('0')) digits = digits.replace(/^0+/, '');
  if (cc === '91' && digits.length === 12 && digits.startsWith('91')) return digits;
  if (cc !== '91' && digits.startsWith(cc) && digits.length > 10) return digits;
  return cc + digits;
}

// A number as shown to staff: "+971 501234567", or just the number for India.
export const phoneLabel = (phone: string, countryCode?: string | null) =>
  countryCode && countryCode !== '91' ? `+${countryCode} ${phone}` : phone;

export function waUrl(phone: string, text: string, countryCode?: string | null): string {
  return `https://wa.me/${waNumber(phone, countryCode)}?text=${encodeURIComponent(text)}`;
}

// In the Android app a new window is not possible — hand the link to the
// system (it opens WhatsApp); in a browser, a new tab.
export function openWhatsApp(phone: string, text: string, countryCode?: string | null) {
  const url = waUrl(phone, text, countryCode);
  const cap = (window as any).Capacitor;
  if (cap?.isNativePlatform?.()) window.location.href = url;
  else window.open(url, '_blank', 'noopener');
}

export const dateText = (d: string | Date) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

// ── The bill written out for the message ────────────────────────────────────

export interface PrintedBill {
  invoiceNumber: string; billNo: string | null; billType: string; createdAt: string;
  subtotal: string | number; discountAmount: string | number; taxAmount: string | number;
  totalAmount: string | number; paidAmount: string | number; notes: string | null;
  customerLabel: string | null;
  customer: {
    name: string; phone: string; countryCode?: string;
    altPhones?: Array<{ phone: string; countryCode?: string; label: string | null }>;
  } | null;
  payments: Array<{ mode: string; amount: string | number }>;
  items: Array<{
    description: string | null; note: string | null; quantity: number; lineTotal: string | number;
    sku: { variantName: string | null; product: { name: string } };
  }>;
}

const rupees = (n: string | number) => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Items, totals, paid and balance — WhatsApp shows *text* in bold.
export function billDetailsText(b: PrintedBill): string {
  const lines = [`*Bill No. ${b.billNo || b.invoiceNumber}* · ${dateText(b.createdAt)}`, ''];
  b.items.forEach((it, i) => {
    const name = it.description || [it.sku.product.name, it.sku.variantName && it.sku.variantName !== 'Standard' ? it.sku.variantName : ''].filter(Boolean).join(' ');
    lines.push(`${i + 1}. ${name} × ${it.quantity} = ${rupees(it.lineTotal)}`);
    if (it.note) lines.push(`   (${it.note})`);
  });
  lines.push('');
  const discount = Number(b.discountAmount);
  const tax = Number(b.taxAmount);
  if (discount > 0 || tax > 0) lines.push(`Sub total: ${rupees(b.subtotal)}`);
  if (discount > 0) lines.push(`Discount: − ${rupees(discount)}`);
  if (tax > 0) lines.push(`GST: ${rupees(tax)}`);
  lines.push(`*Total: ${rupees(b.totalAmount)}*`);
  const paid = Number(b.paidAmount);
  const balance = Number(b.totalAmount) - paid;
  if (paid > 0) lines.push(`Paid: ${rupees(paid)}${b.payments.length ? ` (${Array.from(new Set(b.payments.map((p) => p.mode.replace('_', ' ').toLowerCase()))).join(', ')})` : ''}`);
  if (balance > 0.009) lines.push(`*Balance due: ${rupees(balance)}*`);
  if (b.notes) lines.push('', `Note: ${b.notes}`);
  return lines.join('\n');
}

// The full bill message. The bill details and the link are always included,
// even if the wording in Settings leaves them out.
export function billMessage(b: PrintedBill, link: string, m: Messaging): string {
  let tpl = m.waBillMessage || DEFAULT_BILL_MESSAGE;
  if (!tpl.includes('{details}')) tpl += '\n\n{details}';
  if (!tpl.includes('{link}')) tpl += '\n\nView / download your bill: {link}';
  return fillTemplate(tpl, {
    name: b.customer?.name || b.customerLabel || 'Customer',
    shop: m.name,
    billNo: b.billNo || b.invoiceNumber,
    amount: Number(b.totalAmount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    date: dateText(b.createdAt),
    details: billDetailsText(b),
    link,
    review: m.reviewLink,
  });
}
