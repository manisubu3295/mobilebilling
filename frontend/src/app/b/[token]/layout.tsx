import type { Metadata } from 'next';

// A customer's bill: never indexed by search engines, and the link is not
// passed on to other sites (e.g. when "Review us on Google" is tapped).
export const metadata: Metadata = {
  title: 'Your bill',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

export default function BillLayout({ children }: { children: React.ReactNode }) {
  return children;
}
