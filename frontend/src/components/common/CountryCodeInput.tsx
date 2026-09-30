'use client';

import React from 'react';

// "+ 91" box in front of a phone number: the country calling code, digits only.
export function CountryCodeInput({ value, onChange, label = 'Country code' }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <span className="flex shrink-0 items-center rounded-lg border bg-gray-50 pl-2 text-sm text-gray-500 focus-within:ring-2 focus-within:ring-red-500">
      +
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onBlur={() => { if (!value) onChange('91'); }}
        inputMode="numeric"
        aria-label={label}
        className="w-10 bg-transparent px-1 py-2 text-gray-900 focus:outline-none"
      />
    </span>
  );
}
