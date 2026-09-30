import { createHmac, timingSafeEqual } from 'crypto';

// Public bill links ("/b/<token>") for sending a bill on WhatsApp. The token
// names the shop's account and the bill, signed so it can't be guessed or
// changed to open another bill; nothing is stored.
const secret = () => process.env.BILL_LINK_SECRET || process.env.JWT_ACCESS_SECRET || 'bill-link';

const sign = (accountId: string, invoiceId: string) =>
  createHmac('sha256', secret()).update(`${accountId}:${invoiceId}`).digest('base64url').slice(0, 22);

export function billToken(accountId: string, invoiceId: string): string {
  return `${accountId}.${invoiceId}.${sign(accountId, invoiceId)}`;
}

export function readBillToken(token: string): { accountId: string; invoiceId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every(Boolean)) return null;
  const [accountId, invoiceId, sig] = parts;
  const expected = Buffer.from(sign(accountId, invoiceId));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { accountId, invoiceId };
}
