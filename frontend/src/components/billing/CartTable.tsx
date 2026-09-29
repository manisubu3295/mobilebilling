'use client';

import React, { useEffect, useState } from 'react';
import { Trash2, Minus, Plus, StickyNote } from 'lucide-react';
import { useBillingStore, type CartItem } from '@/store/billing.store';
import { unitAllowsDecimal } from '@/lib/units';

// KG/LITER/METER items need precise fractional entry (2.25, 0.5, …) that +/-
// buttons alone can't reach — an editable field, kept as its own draft string
// so mid-typing states like "2." don't get clobbered by the numeric store
// value on every keystroke. PCS/SET/PAIR items keep the plain read-only
// display they've always had; only decimal-eligible units get this input.
function QtyValue({ item, className }: { item: CartItem; className: string }) {
  const updateQuantity = useBillingStore((s) => s.updateQuantity);
  const decimal = !item.isSerialized && unitAllowsDecimal(item.unit);
  const [text, setText] = useState(String(item.quantity));

  useEffect(() => {
    if (parseFloat(text) !== item.quantity) setText(String(item.quantity));
  }, [item.quantity]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!decimal) return <span className={className}>{item.quantity} {item.unit}</span>;

  const commit = (val: string) => {
    const n = parseFloat(val);
    if (!isNaN(n) && n > 0) updateQuantity(item.skuId, n);
    else setText(String(item.quantity)); // invalid entry — revert to last known-good value
  };

  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        inputMode="decimal"
        step="0.01"
        min="0.01"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        className={`${className} border rounded text-center`}
      />
      <span className="text-xs text-gray-500">{item.unit}</span>
    </span>
  );
}

// Note printed under the item on the bill (e.g. "Pump: 1 year warranty").
// Starts as the product's bill note; can be changed or added for this bill.
function LineNote({ item }: { item: CartItem }) {
  const updateNote = useBillingStore((s) => s.updateNote);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.note ?? '');

  if (editing) {
    const done = () => { updateNote(item.skuId, text.trim()); setEditing(false); };
    return (
      <div className="mt-1 flex items-center gap-1">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setEditing(false); }}
          placeholder="e.g. Pump: 1 year warranty"
          maxLength={500}
          className="min-w-0 flex-1 rounded border px-2 py-1 text-xs"
          aria-label={`Note for ${item.productName}`}
        />
        <button onClick={done} className="rounded bg-red-700 px-2 py-1 text-xs font-medium text-white">OK</button>
      </div>
    );
  }
  return (
    <button
      onClick={() => { setText(item.note ?? ''); setEditing(true); }}
      className="mt-0.5 block max-w-full text-left text-xs text-amber-700 hover:underline"
      title="Printed under the item on the bill"
    >
      {item.note
        ? <span className="inline-flex items-start gap-1 whitespace-pre-wrap"><StickyNote className="mt-0.5 h-3 w-3 shrink-0" />{item.note}</span>
        : <span className="text-gray-400">+ Add note</span>}
    </button>
  );
}

export function CartTable() {
  const { items, removeItem, updateQuantity } = useBillingStore();

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-32 text-gray-400 gap-1">
        <p className="text-sm">Cart is empty</p>
        <p className="text-xs">Scan a barcode or enter an item code above</p>
      </div>
    );
  }

  return (
    <>
      {/* ── Mobile: card list ─────────────────────────────────────── */}
      <div className="sm:hidden divide-y">
        {items.map((item) => {
          const lineBase = item.unitPrice * item.quantity;
          const lineTax = (lineBase * item.taxRate) / 100;
          const lineTotal = lineBase + lineTax;
          const atMaxStock = !item.isSerialized && item.stockQty !== undefined && item.quantity >= item.stockQty;

          return (
            <div key={item.skuId} className="p-3 flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm text-gray-900 leading-tight">{item.productName}</p>
                <p className="text-xs text-gray-500 mt-0.5">
                  {item.variantName}
                  {item.partNumber && <span className="ml-1 font-mono text-gray-400">[{item.partNumber}]</span>}
                </p>
                {item.serialNumber && (
                  <p className="text-xs text-blue-500 font-mono">S/N: {item.serialNumber}</p>
                )}
                <LineNote item={item} />
                <div className="flex items-center gap-3 mt-1.5">
                  {/* Qty control */}
                  <div className="flex items-center gap-1 border rounded-lg overflow-hidden">
                    <button
                      onClick={() => updateQuantity(item.skuId, item.quantity - 1)}
                      disabled={item.isSerialized}
                      className="px-2 py-1 bg-gray-100 hover:bg-gray-200 disabled:opacity-30"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <QtyValue item={item} className="px-2 text-sm font-semibold w-16" />
                    <button
                      onClick={() => updateQuantity(item.skuId, item.quantity + 1)}
                      disabled={item.isSerialized || atMaxStock}
                      className="px-2 py-1 bg-gray-100 hover:bg-gray-200 disabled:opacity-30"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <span className="text-xs text-gray-400">× ₹{item.unitPrice.toFixed(0)}</span>
                </div>
                {atMaxStock && (
                  <p className="text-[11px] text-amber-600 mt-1">Only {item.stockQty} {item.unit} in stock</p>
                )}
              </div>
              <div className="text-right shrink-0">
                <p className="font-bold text-gray-900 text-sm">₹{lineTotal.toFixed(2)}</p>
                <p className="text-xs text-gray-400">(+₹{lineTax.toFixed(0)} GST)</p>
                <button
                  onClick={() => removeItem(item.skuId)}
                  className="mt-1.5 p-3 rounded hover:bg-red-100 text-gray-300 hover:text-red-600 min-w-[44px] min-h-[44px] flex items-center justify-center"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Desktop: table ────────────────────────────────────────── */}
      <table className="hidden sm:table w-full text-sm">
        <thead className="bg-gray-50 sticky top-0">
          <tr>
            <th className="text-left px-4 py-2.5 font-medium text-gray-600">Item</th>
            <th className="text-center px-2 py-2.5 font-medium text-gray-600 w-32">Qty</th>
            <th className="text-right px-4 py-2.5 font-medium text-gray-600">Price</th>
            <th className="text-right px-4 py-2.5 font-medium text-gray-600">GST</th>
            <th className="text-right px-4 py-2.5 font-medium text-gray-600">Total</th>
            <th className="px-2 py-2.5 w-8"></th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => {
            const lineBase = item.unitPrice * item.quantity;
            const lineTax = (lineBase * item.taxRate) / 100;
            const lineTotal = lineBase + lineTax;
            const atMaxStock = !item.isSerialized && item.stockQty !== undefined && item.quantity >= item.stockQty;

            return (
              <tr key={item.skuId} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <p className="font-medium text-gray-900">{item.productName}</p>
                  <p className="text-xs text-gray-500">
                    {item.variantName}
                    {item.partNumber && <span className="ml-1 font-mono text-gray-400">[{item.partNumber}]</span>}
                  </p>
                  {item.serialNumber && (
                    <p className="text-xs text-blue-500 font-mono mt-0.5">S/N: {item.serialNumber}</p>
                  )}
                  <LineNote item={item} />
                </td>
                <td className="px-2 py-3">
                  <div className="flex items-center justify-center gap-1">
                    <button
                      onClick={() => updateQuantity(item.skuId, item.quantity - 1)}
                      disabled={item.isSerialized}
                      className="p-1 rounded hover:bg-gray-200 disabled:opacity-30"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <QtyValue item={item} className="w-12 text-center font-medium text-xs" />
                    <button
                      onClick={() => updateQuantity(item.skuId, item.quantity + 1)}
                      disabled={item.isSerialized || atMaxStock}
                      className="p-1 rounded hover:bg-gray-200 disabled:opacity-30"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  {atMaxStock && (
                    <p className="text-[11px] text-amber-600 text-center mt-0.5">Only {item.stockQty} in stock</p>
                  )}
                </td>
                <td className="px-4 py-3 text-right text-gray-700">
                  ₹{item.unitPrice.toFixed(2)}<span className="text-xs text-gray-400">/{item.unit}</span>
                </td>
                <td className="px-4 py-3 text-right text-gray-500 text-xs">
                  {item.taxRate}%<br />
                  <span className="font-medium text-gray-700">₹{lineTax.toFixed(2)}</span>
                </td>
                <td className="px-4 py-3 text-right font-semibold text-gray-900">
                  ₹{lineTotal.toFixed(2)}
                </td>
                <td className="px-2 py-3">
                  <button
                    onClick={() => removeItem(item.skuId)}
                    className="p-1 rounded hover:bg-red-100 text-gray-400 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
