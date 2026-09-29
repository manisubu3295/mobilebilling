'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import api from '@/lib/api';
import { localDateString } from '@/lib/local-date';
import { FrequencyPicker } from '@/components/service/ServiceAdminModals';
import { TechChoice, TechnicianPicker } from '@/components/service/TechnicianPicker';
import { useServiceTypes } from '@/lib/service-types';
import { ProductSelect, nextServiceAfterToday, startAmc } from './ProductTagger';

// A product the customer already has (tagged, no bill here) — as the customer
// history returns it.
export interface OwnedProduct {
  id: string;
  productId: string;
  product: string;
  brand: string | null;
  purchaseDate: string;
  quantity: number;
  pricePaid: number | null;
  serialNo: string | null;
  notes: string | null;
  hasService: boolean;
  amc: { id: string; serviceFrequency: string | null; frequencyMonths: number | null } | null;
  nextVisit: { id: string; dueDate: string; technician: string | null } | null;
}

function Shell({ title, subtitle, onClose, children, footer }: {
  title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex shrink-0 items-start justify-between border-b p-5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold">{title}</h2>
            {subtitle && <p className="truncate text-sm text-gray-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-5">{children}</div>
        <div className="flex shrink-0 gap-3 border-t p-5">{footer}</div>
      </div>
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="mb-1 block text-xs font-medium text-gray-600">{label}</span>
    {children}
  </label>
);
const inputCls = 'w-full rounded-lg border bg-white px-3 py-2 text-sm';
const errMsg = (e: any, fallback: string) => {
  const m = e?.response?.data?.message;
  return Array.isArray(m) ? m.join(', ') : m || fallback;
};

// "Schedule service" on a tagged product: a single appointment, or an AMC
// with repeat visits (not offered once it has one).
export function ScheduleServiceModal({ customerId, customerName, item, onClose, onSaved }: {
  customerId: string; customerName: string; item: OwnedProduct; onClose: () => void; onSaved: () => void;
}) {
  const purchase = localDateString(new Date(item.purchaseDate));
  const [mode, setMode] = useState<'VISIT' | 'AMC'>('VISIT');
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [dueDate, setDueDate] = useState(localDateString(new Date(Date.now() + 86400000)));
  const [tech, setTech] = useState<TechChoice>({ id: '', name: '' });
  const types = useServiceTypes();
  const [type, setType] = useState('');
  const [warrantyMonths, setWarrantyMonths] = useState('12');
  const [frequency, setFrequency] = useState('QUARTERLY');
  const [freqMonths, setFreqMonths] = useState('3');
  const [nextDate, setNextDate] = useState(() => nextServiceAfterToday(purchase, 'QUARTERLY', '3'));
  const [nextEdited, setNextEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/users/technicians').then(({ data }) => setStaff(data)).catch(() => setStaff([]));
  }, []);

  const pickFrequency = (v: string, mo: string) => {
    setFrequency(v);
    setFreqMonths(mo);
    if (!nextEdited) setNextDate(nextServiceAfterToday(purchase, v, mo));
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      if (mode === 'VISIT') {
        await api.post('/warranty/product-visit', {
          customerProductId: item.id, dueDate,
          ...(tech.id ? { assignedToId: tech.id } : tech.name.trim() ? { assignedToName: tech.name.trim() } : {}),
          ...(type ? { serviceCategory: type } : {}),
        });
      } else {
        await startAmc(customerId, item.id, item.productId, { startDate: purchase, warrantyMonths, frequency, freqMonths, nextDate });
      }
      onSaved();
    } catch (e) {
      setError(errMsg(e, 'Could not schedule the service'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell
      title="Schedule service"
      subtitle={`${item.product} — ${customerName}`}
      onClose={onClose}
      footer={<>
        <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
        <button
          onClick={save}
          disabled={saving || (mode === 'VISIT' ? !dueDate : !nextDate)}
          className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          {saving ? 'Saving…' : mode === 'VISIT' ? 'Book visit' : 'Start AMC'}
        </button>
      </>}
    >
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      {!item.amc && (
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="What to schedule">
          {([['VISIT', 'One-off visit', 'A single appointment'], ['AMC', 'Start AMC', 'Repeat visits on a schedule']] as const).map(([k, l, d]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={mode === k}
              onClick={() => setMode(k)}
              className={`rounded-lg border p-2 text-left ${mode === k ? 'border-red-600 bg-red-50' : 'hover:bg-gray-50'}`}
            >
              <span className="block text-sm font-semibold">{l}</span>
              <span className="block text-xs text-gray-500">{d}</span>
            </button>
          ))}
        </div>
      )}
      {mode === 'VISIT' ? (
        <>
          <Field label="Visit date"><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} /></Field>
          <div>
            <span className="mb-1 block text-xs font-medium text-gray-600">Technician</span>
            <TechnicianPicker staff={staff} value={tech} onChange={setTech} />
          </div>
          <Field label="Service type (optional)">
            <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls}>
              <option value="">—</option>
              {types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
            </select>
          </Field>
          {item.amc && <p className="text-xs text-gray-500">This product has an AMC — this visit is an extra one, outside its regular schedule.</p>}
        </>
      ) : (
        <>
          <p className="text-xs text-gray-500">Warranty counted from the purchase date ({new Date(item.purchaseDate).toLocaleDateString('en-IN', { dateStyle: 'medium' })}).</p>
          <Field label="Warranty (months)">
            <input type="number" min={1} value={warrantyMonths} onChange={(e) => setWarrantyMonths(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Service">
            <FrequencyPicker value={frequency} months={freqMonths} onChange={pickFrequency} />
          </Field>
          <Field label="First service visit">
            <input type="date" value={nextDate} onChange={(e) => { setNextDate(e.target.value); setNextEdited(true); }} className={inputCls} />
          </Field>
        </>
      )}
    </Shell>
  );
}

export function EditOwnedProductModal({ customerId, item, onClose, onSaved }: {
  customerId: string; item: OwnedProduct; onClose: () => void; onSaved: () => void;
}) {
  const [productId, setProductId] = useState(item.productId);
  const [purchaseDate, setPurchaseDate] = useState(localDateString(new Date(item.purchaseDate)));
  const [quantity, setQuantity] = useState(String(item.quantity));
  const [pricePaid, setPricePaid] = useState(item.pricePaid == null ? '' : String(item.pricePaid));
  const [serialNo, setSerialNo] = useState(item.serialNo ?? '');
  const [notes, setNotes] = useState(item.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!productId) { setError('Select a product.'); return; }
    setSaving(true);
    setError('');
    try {
      await api.patch(`/customers/${customerId}/products/${item.id}`, {
        productId, purchaseDate,
        quantity: Math.max(0.001, parseFloat(quantity) || 1),
        pricePaid: pricePaid.trim() === '' ? null : Math.max(0, parseFloat(pricePaid) || 0),
        serialNo, notes,
      });
      onSaved();
    } catch (e) {
      setError(errMsg(e, 'Could not save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell
      title="Edit product"
      subtitle={item.product}
      onClose={onClose}
      footer={<>
        <button onClick={onClose} className="flex-1 rounded-lg border py-2 text-sm text-gray-600 hover:bg-gray-50">Cancel</button>
        <button onClick={save} disabled={saving} className="flex-1 rounded-lg bg-red-700 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
      </>}
    >
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-600">{error}</p>}
      <Field label="Product">
        <ProductSelect value={productId} onChange={setProductId} disabled={item.hasService} />
      </Field>
      {item.hasService && <p className="-mt-2 text-xs text-gray-500">Service is scheduled for it, so the product can&apos;t be changed.</p>}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Purchased on"><input type="date" value={purchaseDate} max={localDateString()} onChange={(e) => setPurchaseDate(e.target.value)} className={inputCls} /></Field>
        <Field label="Qty"><input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className={inputCls} /></Field>
        <Field label="Price paid ₹"><input type="number" min={0} value={pricePaid} onChange={(e) => setPricePaid(e.target.value)} className={inputCls} /></Field>
        <Field label="Serial no"><input value={serialNo} onChange={(e) => setSerialNo(e.target.value)} className={inputCls} /></Field>
      </div>
      <Field label="Notes"><input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} /></Field>
    </Shell>
  );
}
