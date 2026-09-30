'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BellRing, CalendarClock, Check, MapPin, MessageCircle, Phone, Search, UserCog } from 'lucide-react';
import api from '@/lib/api';
import { useAuthStore } from '@/store/auth.store';
import { localDateString } from '@/lib/local-date';
import { techLabel } from '@/components/service/TechnicianPicker';
import { CloseVisitModal } from '@/components/service/ServiceAdminModals';
import { useRouter } from 'next/navigation';
import { DEFAULT_REMINDER_MESSAGE, Messaging, dateText, fillTemplate, loadMessaging, openWhatsApp, phoneLabel } from '@/lib/whatsapp';

interface DueJob {
  id: string;
  dueDate: string;
  overdue: boolean;
  status: string;
  remindedAt: string | null;
  remindedBy: { id: string; name: string } | null;
  assignedTo: { id: string; name: string } | null;
  assignedToName?: string | null;
  invoice?: unknown;
  warranty: {
    customer: {
      id: string; name: string; phone: string; countryCode?: string; address: string | null; cardNo?: string | null;
      altPhones?: Array<{ phone: string; countryCode?: string; label: string | null }>;
    };
    product: { name: string };
  };
}

type Bucket = 'OVERDUE' | 'TODAY' | 'WEEK' | 'LATER';
const BUCKETS: Array<[Bucket, string]> = [['OVERDUE', 'Overdue'], ['TODAY', 'Today'], ['WEEK', 'This week'], ['LATER', 'Later']];

const DAY = 24 * 60 * 60 * 1000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysFromToday = (iso: string) => Math.round((startOfDay(new Date(iso)).getTime() - startOfDay(new Date()).getTime()) / DAY);

function bucketOf(job: DueJob): Bucket {
  const d = daysFromToday(job.dueDate);
  if (d < 0) return 'OVERDUE';
  if (d === 0) return 'TODAY';
  if (d <= 7) return 'WEEK';
  return 'LATER';
}

function dueInWords(iso: string) {
  const d = daysFromToday(iso);
  if (d < 0) return `${-d} day${d === -1 ? '' : 's'} overdue`;
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  return `Due in ${d} days`;
}

// The service reminder, worded from Settings → WhatsApp messages.
function reminderText(job: DueJob, m: Messaging | null): string {
  return fillTemplate(m?.waReminderMessage || DEFAULT_REMINDER_MESSAGE, {
    name: job.warranty.customer.name,
    product: job.warranty.product.name,
    due: dateText(job.dueDate),
    shop: m?.name ?? '',
  });
}

// Who to call about an upcoming/overdue service visit, with one-tap Call /
// WhatsApp / Mark reminded, and (for admins) assign + reschedule in place.
export default function NextServicePage() {
  const { user } = useAuthStore();
  const router = useRouter();
  const [closing, setClosing] = useState<DueJob | null>(null);
  const [messaging, setMessaging] = useState<Messaging | null>(null);
  const [queue, setQueue] = useState<DueJob[] | null>(null);
  useEffect(() => { loadMessaging().then(setMessaging); }, []);
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'STORE_MANAGER';
  const [items, setItems] = useState<DueJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState<number | null>(null);
  // Window: a number of days ahead, "until" a date, or a custom from–to range.
  const [mode, setMode] = useState<'DAYS' | 'UNTIL' | 'RANGE'>('DAYS');
  const [untilDate, setUntilDate] = useState(localDateString(new Date(Date.now() + 30 * 86400000)));
  const [rangeFrom, setRangeFrom] = useState(localDateString());
  const [rangeTo, setRangeTo] = useState(localDateString(new Date(Date.now() + 30 * 86400000)));
  const [techFilter, setTechFilter] = useState('ALL');
  const [bucket, setBucket] = useState<Bucket>('OVERDUE');
  const [query, setQuery] = useState('');
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (d: number | null, range?: { from?: string; until?: string }) => {
    setLoading(true);
    try {
      const params = range ? range : d != null ? { days: d } : {};
      const { data } = await api.get('/warranty/nearing-due', { params });
      setItems(data.items);
      setDays((cur) => cur ?? data.daysAhead);
      // Open on the first bucket that has something in it.
      const first = BUCKETS.find(([b]) => data.items.some((j: DueJob) => bucketOf(j) === b));
      if (first && d == null && !range) setBucket(first[0]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(null); }, [load]);
  useEffect(() => {
    if (!isAdmin) return;
    api.get('/users/technicians').then(({ data }) => setStaff(data)).catch(() => setStaff([]));
  }, [isAdmin]);

  const q = query.trim().toLowerCase();
  const matching = useMemo(() => items.filter((j) =>
    (techFilter === 'ALL' || (techFilter === 'NONE' ? !j.assignedTo && !j.assignedToName : j.assignedTo?.id === techFilter)) && (
    !q ||
    j.warranty.customer.name.toLowerCase().includes(q) ||
    j.warranty.customer.phone.includes(q) ||
    (j.warranty.customer.altPhones ?? []).some((p) => p.phone.includes(q)) ||
    (j.warranty.customer.cardNo || '').toLowerCase() === q ||
    j.warranty.product.name.toLowerCase().includes(q))), [items, q, techFilter]);
  const unassigned = items.filter((j) => !j.assignedTo && !j.assignedToName).length;
  const counts = useMemo(() => {
    const c: Record<Bucket, number> = { OVERDUE: 0, TODAY: 0, WEEK: 0, LATER: 0 };
    for (const j of matching) c[bucketOf(j)]++;
    return c;
  }, [matching]);
  const shown = matching.filter((j) => bucketOf(j) === bucket);

  const replace = (updated: DueJob) =>
    setItems((list) => list.map((j) => (j.id === updated.id ? { ...j, ...updated, overdue: j.overdue } : j)));

  const act = async (fn: () => Promise<{ data: DueJob }>) => {
    setError(null);
    try {
      const { data } = await fn();
      replace(data);
    } catch (e: any) {
      setError(e.response?.data?.message || 'Could not update this visit');
    }
  };

  return (
    <div className="h-full flex flex-col bg-gray-50">
      <div className="bg-white border-b px-4 sm:px-6 py-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-red-700" /> Next Service
          </h1>
          <select
            value={mode === 'DAYS' ? String(days ?? '') : mode}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'UNTIL') { setMode('UNTIL'); load(null, { until: untilDate }); return; }
              if (v === 'RANGE') { setMode('RANGE'); load(null, { from: rangeFrom, until: rangeTo }); return; }
              const d = +v; setMode('DAYS'); setDays(d); load(d);
            }}
            className="border rounded-lg px-2 py-1.5 text-sm bg-white"
          >
            {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>Next {d} days</option>)}
            {days !== null && ![7, 14, 30, 60, 90].includes(days) && <option value={days}>Next {days} days</option>}
            <option value="UNTIL">Until date…</option>
            <option value="RANGE">Custom range…</option>
          </select>
        </div>
        {mode === 'UNTIL' && (
          <label className="flex items-center gap-2 text-sm text-gray-600">
            Everything due up to
            <input type="date" value={untilDate} onChange={(e) => { setUntilDate(e.target.value); if (e.target.value) load(null, { until: e.target.value }); }} className="rounded-lg border px-2 py-1 text-sm" />
            <span className="text-xs text-gray-400">(overdue included)</span>
          </label>
        )}
        {mode === 'RANGE' && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
            Due from
            <input type="date" value={rangeFrom} onChange={(e) => { setRangeFrom(e.target.value); if (e.target.value) load(null, { from: e.target.value, until: rangeTo }); }} className="rounded-lg border px-2 py-1 text-sm" />
            to
            <input type="date" value={rangeTo} onChange={(e) => { setRangeTo(e.target.value); if (e.target.value) load(null, { from: rangeFrom, until: e.target.value }); }} className="rounded-lg border px-2 py-1 text-sm" />
          </div>
        )}
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <select value={techFilter} onChange={(e) => setTechFilter(e.target.value)} className="rounded-lg border bg-white px-2 py-1.5 text-sm">
              <option value="ALL">All technicians</option>
              <option value="NONE">Not assigned</option>
              {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            {unassigned > 0 && (
              <button
                onClick={() => setTechFilter(techFilter === 'NONE' ? 'ALL' : 'NONE')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${techFilter === 'NONE' ? 'bg-amber-600 text-white' : 'bg-amber-100 text-amber-800'}`}
              >
                {unassigned} need a technician
              </button>
            )}
          </div>
        )}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, phone, card no or product…"
            className="w-full border rounded-lg pl-8 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>
        {shown.some((j) => !j.remindedAt) && (
          <button
            onClick={() => setQueue(shown.filter((j) => !j.remindedAt))}
            className="flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold text-white hover:bg-green-700"
          >
            <MessageCircle className="h-4 w-4" /> Send reminders ({shown.filter((j) => !j.remindedAt).length})
          </button>
        )}
        <div className="flex gap-1.5 overflow-x-auto">
          {BUCKETS.map(([b, label]) => (
            <button
              key={b}
              onClick={() => setBucket(b)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold ${
                bucket === b
                  ? b === 'OVERDUE' ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {label} <span className="ml-0.5 opacity-80">{counts[b]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 sm:p-6 space-y-3">
        {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        {loading ? (
          <div className="flex justify-center items-center h-40 text-gray-400">Loading…</div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-gray-400 gap-2">
            <CalendarClock className="h-10 w-10 opacity-40" />
            <p>Nothing {BUCKETS.find(([b]) => b === bucket)?.[1].toLowerCase()}{q ? ' matching your search' : ''}</p>
          </div>
        ) : (
          shown.map((j) => (
            <DueCard
              key={j.id}
              job={j}
              isAdmin={isAdmin}
              staff={staff}
              onReminded={(reminded) => act(() => api.patch(`/warranty/service-jobs/${j.id}/reminded`, { reminded }))}
              reminder={reminderText(j, messaging)}
              onAssign={(to) => act(() => api.patch(`/warranty/service-jobs/${j.id}/assign`, to))}
              onClose={() => setClosing(j)}
              onReschedule={(dueDate) => act(async () => {
                const res = await api.patch(`/warranty/service-jobs/${j.id}/reschedule`, { dueDate });
                return res;
              })}
            />
          ))
        )}
      </div>
      {queue && (
        <ReminderQueue
          jobs={queue}
          text={(j) => reminderText(j, messaging)}
          onSent={(j) => act(() => api.patch(`/warranty/service-jobs/${j.id}/reminded`, { reminded: true }))}
          onClose={() => setQueue(null)}
        />
      )}
      {closing && (
        <CloseVisitModal
          visit={closing} staff={staff} title={`${closing.warranty.product.name} — ${closing.warranty.customer.name}`}
          onClose={() => setClosing(null)}
          onSaved={() => { setItems((list) => list.filter((j) => j.id !== closing.id)); setClosing(null); }}
          onBill={(jobId) => router.push(`/billing/service-bill?jobId=${jobId}`)}
        />
      )}
    </div>
  );
}

function DueCard({ job, isAdmin, staff, onReminded, onAssign, onReschedule, onClose, reminder }: {
  job: DueJob;
  reminder: string;
  isAdmin: boolean;
  staff: { id: string; name: string }[];
  onReminded: (reminded: boolean) => void;
  onAssign: (to: { assignedToId: string } | { assignedToName: string }) => void;
  onReschedule: (date: string) => void;
  onClose: () => void;
}) {
  const c = job.warranty.customer;
  const [typing, setTyping] = useState(false);
  const [typedName, setTypedName] = useState('');
  const overdue = daysFromToday(job.dueDate) < 0;
  const dueText = new Date(job.dueDate).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  // Sending the reminder marks the visit as reminded.
  const sendReminder = () => {
    openWhatsApp(c.phone, reminder, c.countryCode);
    if (!job.remindedAt) onReminded(true);
  };

  return (
    <div className={`bg-white rounded-xl border p-4 ${overdue ? 'border-red-200' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">
            {c.cardNo && <span className="mr-1 font-mono text-xs text-blue-700">#{c.cardNo}</span>}
            <Link href={`/customers/${c.id}`} className="hover:underline">{c.name}</Link>
          </p>
          <p className="text-sm text-gray-600">{job.warranty.product.name}</p>
          {c.address && (
            <a
              href={`https://maps.google.com/?q=${encodeURIComponent(c.address)}`}
              target="_blank" rel="noopener noreferrer"
              className="mt-0.5 flex items-center gap-1 text-xs text-gray-500 hover:underline"
            >
              <MapPin className="h-3 w-3 shrink-0" /> {c.address}
            </a>
          )}
        </div>
        <div className="text-right shrink-0">
          <p className={`text-sm font-semibold ${overdue ? 'text-red-600' : 'text-gray-800'}`}>{dueInWords(job.dueDate)}</p>
          <p className="text-xs text-gray-400">{dueText}</p>
        </div>
      </div>

      <p className="mt-2 text-xs text-gray-500">
        {techLabel(job.assignedTo, job.assignedToName) ? `Technician: ${techLabel(job.assignedTo, job.assignedToName)}` : 'No technician assigned'}
        {job.remindedAt && (
          <span className="ml-2 text-green-700">
            · Reminded {new Date(job.remindedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            {job.remindedBy ? ` by ${job.remindedBy.name}` : ''}
          </span>
        )}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <a href={`tel:${c.phone}`} className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-50">
          <Phone className="h-4 w-4" /> Call
        </a>
        {(c.altPhones ?? []).map((p) => (
          <a key={p.phone} href={`tel:${p.phone}`} className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm text-blue-700 hover:bg-blue-50" title={p.phone}>
            <Phone className="h-4 w-4" /> {p.label || p.phone}
          </a>
        ))}
        <button
          onClick={sendReminder}
          className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium text-green-700 hover:bg-green-50"
        >
          <MessageCircle className="h-4 w-4" /> WhatsApp reminder
        </button>
        <button
          onClick={() => onReminded(!job.remindedAt)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${
            job.remindedAt ? 'bg-green-600 text-white hover:bg-green-700' : 'border text-gray-700 hover:bg-gray-50'
          }`}
        >
          {job.remindedAt ? <Check className="h-4 w-4" /> : <BellRing className="h-4 w-4" />}
          {job.remindedAt ? 'Reminded' : 'Mark reminded'}
        </button>
        {isAdmin && (
          <>
            <label className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-sm text-gray-700">
              <UserCog className="h-4 w-4 text-gray-400" />
              <select
                value={typing || (!job.assignedTo && job.assignedToName) ? '__other__' : job.assignedTo?.id || ''}
                onChange={(e) => {
                  if (e.target.value === '__other__') { setTyping(true); setTypedName(job.assignedToName ?? ''); return; }
                  setTyping(false);
                  if (e.target.value) onAssign({ assignedToId: e.target.value });
                }}
                className="bg-transparent py-1 text-sm focus:outline-none"
              >
                <option value="">Assign…</option>
                {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                <option value="__other__">{job.assignedToName && !job.assignedTo ? `${job.assignedToName} (temp)` : 'Other — type a name…'}</option>
              </select>
            </label>
            {typing && (
              <form
                onSubmit={(e) => { e.preventDefault(); if (typedName.trim()) { onAssign({ assignedToName: typedName.trim() }); setTyping(false); } }}
                className="flex items-center gap-1"
              >
                <input autoFocus value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder="Technician's name" maxLength={80} className="w-40 rounded-lg border px-2 py-1.5 text-sm" aria-label="Technician name" />
                <button type="submit" className="rounded-lg bg-red-700 px-2.5 py-1.5 text-sm font-medium text-white">Assign</button>
              </form>
            )}
            <button onClick={onClose} className="rounded-lg border border-green-600 px-3 py-2 text-sm font-medium text-green-700 hover:bg-green-50">Close visit</button>
            <label className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-sm text-gray-700">
              <CalendarClock className="h-4 w-4 text-gray-400" />
              <input
                type="date"
                value={localDateString(new Date(job.dueDate))}
                onChange={(e) => e.target.value && onReschedule(e.target.value)}
                className="bg-transparent py-1 text-sm focus:outline-none"
                title="Reschedule"
              />
            </label>
          </>
        )}
      </div>
    </div>
  );
}

// "Send reminders": one customer at a time — WhatsApp opens with their
// reminder, staff send it and come back for the next (each is marked reminded).
function ReminderQueue({ jobs, text, onSent, onClose }: {
  jobs: DueJob[];
  text: (j: DueJob) => string;
  onSent: (j: DueJob) => void;
  onClose: () => void;
}) {
  const [i, setI] = useState(0);
  const job = jobs[i];
  const [phone, setPhone] = useState(job?.warranty.customer.phone ?? '');
  useEffect(() => { setPhone(jobs[i]?.warranty.customer.phone ?? ''); }, [i, jobs]);
  if (!job) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-label="Reminders sent">
        <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
          <Check className="mx-auto h-10 w-10 text-green-600" />
          <p className="mt-2 font-semibold">All {jobs.length} reminders done</p>
          <button onClick={onClose} className="mt-4 w-full rounded-lg bg-red-700 py-2 text-sm font-semibold text-white">Close</button>
        </div>
      </div>
    );
  }
  const c = job.warranty.customer;
  const numbers = [{ phone: c.phone, cc: c.countryCode }, ...(c.altPhones ?? []).map((p) => ({ phone: p.phone, cc: p.countryCode }))];
  const cc = numbers.find((n) => n.phone === phone)?.cc;
  const next = () => setI((n) => n + 1);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="dialog" aria-label="Send reminders">
      <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <p className="text-sm text-gray-500">Reminder {i + 1} of {jobs.length}</p>
          <button onClick={onClose} className="text-sm text-gray-500 underline">Stop</button>
        </div>
        <p className="mt-1 font-semibold">{c.name} <span className="font-normal text-gray-500">· {job.warranty.product.name}</span></p>
        {numbers.length > 1 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {numbers.map((n) => (
              <button key={n.phone} onClick={() => setPhone(n.phone)} className={`rounded-full border px-2.5 py-1 text-xs ${phone === n.phone ? 'border-green-600 bg-green-50 text-green-800' : 'text-gray-600'}`}>{phoneLabel(n.phone, n.cc)}</button>
            ))}
          </div>
        )}
        <p className="mt-3 whitespace-pre-wrap rounded-lg bg-green-50 p-3 text-sm text-gray-800">{text(job)}</p>
        <div className="mt-4 flex gap-3">
          <button onClick={next} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Skip</button>
          <button
            onClick={() => { openWhatsApp(phone, text(job), cc); onSent(job); next(); }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-600 py-2 text-sm font-semibold text-white hover:bg-green-700"
          >
            <MessageCircle className="h-4 w-4" /> Send &amp; next
          </button>
        </div>
      </div>
    </div>
  );
}
