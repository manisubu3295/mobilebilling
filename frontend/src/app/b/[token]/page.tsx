'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Download, Star } from 'lucide-react';
import { buildA4InvoiceHtml } from '@/lib/print-a4';
import { primeServiceTypes } from '@/lib/service-types';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

// The bill a customer opens from the WhatsApp message — no login. Shows the
// same A4 bill the shop prints, with Download (PDF) and the review link.
export default function PublicBillPage() {
  const { token } = useParams<{ token: string }>();
  const [html, setHtml] = useState<string | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [shop, setShop] = useState('');
  const [error, setError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  // The A4 page is ~820px wide: on a phone, show it shrunk to fit the screen.
  const PAGE_W = 820;
  const [scale, setScale] = useState(1);
  const [pageH, setPageH] = useState(1200);
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerWidth - 16) / PAGE_W));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    fetch(`${API}/public/bill/${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? 'This bill link is not valid.' : 'Could not open the bill. Please try again.');
        return r.json();
      })
      .then((bill) => {
        primeServiceTypes(bill.serviceTypes ?? []);
        setShop(bill.store?.name ?? '');
        setReview(bill.reviewLink ?? null);
        setHtml(buildA4InvoiceHtml(bill));
        document.title = `Bill ${bill.billNo || bill.invoiceNumber} — ${bill.store?.name ?? ''}`;
      })
      .catch((e) => setError(e.message));
  }, [token]);

  // Save as PDF is the browser's own print dialog ("Save as PDF").
  const download = () => {
    frame.current?.contentWindow?.focus();
    frame.current?.contentWindow?.print();
  };

  if (error) return <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6 text-center text-gray-600">{error}</div>;
  if (!html) return <div className="flex min-h-screen items-center justify-center bg-gray-50 text-gray-400">Opening your bill…</div>;

  return (
    <div className="min-h-screen bg-gray-100">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-center gap-2 border-b bg-white px-4 py-3 shadow-sm">
        <p className="hidden min-w-0 flex-1 truncate font-semibold text-gray-900 sm:block">{shop}</p>
        <button onClick={download} className="flex items-center gap-1.5 rounded-lg bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-black">
          <Download className="h-4 w-4" /> Download PDF
        </button>
        {review && (
          <a href={review} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600">
            <Star className="h-4 w-4" /> Review us on Google
          </a>
        )}
      </div>
      <div className="mx-auto my-2 overflow-hidden" style={{ width: PAGE_W * scale, height: pageH * scale }}>
        <iframe
          ref={frame}
          title="Bill"
          srcDoc={html}
          onLoad={() => setPageH(Math.max(600, frame.current?.contentDocument?.documentElement.scrollHeight ?? 1200))}
          style={{ width: PAGE_W, height: pageH, transform: `scale(${scale})`, transformOrigin: 'top left' }}
          className="block border-0 bg-white shadow"
        />
      </div>
    </div>
  );
}
