'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';

// Service types (Settings → Service types). Bills and visits store the key.
export interface ServiceType { id: string; key: string; name: string; sortOrder: number; isActive: boolean }

const DEFAULTS: ServiceType[] = [
  ['WARRANTY', 'Warranty'],
  ['OUT_OF_WARRANTY', 'Out of Warranty'],
  ['OTHER_SERVICE', 'Other Service'],
  ['IRF', 'IRF'],
  ['AMC', 'AMC'],
].map(([key, name], i) => ({ id: key, key, name, sortOrder: i + 1, isActive: true }));

// Every type including hidden ones (labels for older records); kept in
// memory so labels and prints can be worked out without waiting.
let known: ServiceType[] = DEFAULTS;
let pending: Promise<ServiceType[]> | null = null;
const listeners = new Set<(list: ServiceType[]) => void>();

export function loadServiceTypes(force = false): Promise<ServiceType[]> {
  if (!pending || force) {
    pending = api.get<ServiceType[]>('/service-types', { params: { all: 1 } })
      .then(({ data }) => {
        known = data.length ? data : DEFAULTS;
        listeners.forEach((fn) => fn(known));
        return known;
      })
      .catch(() => { pending = null; return known; });
  }
  return pending;
}

export function serviceTypeLabel(key: string | null | undefined): string | null {
  if (!key) return null;
  return known.find((t) => t.key === key)?.name ?? key;
}

// Active types for the choices on screens and prints.
export function activeServiceTypes(): ServiceType[] {
  return known.filter((t) => t.isActive);
}

// Active types for dropdowns — plus `keep` (a hidden type a record already has).
export function useServiceTypes(keep?: string | null) {
  const [list, setList] = useState<ServiceType[]>(known);
  useEffect(() => {
    listeners.add(setList);
    loadServiceTypes();
    return () => { listeners.delete(setList); };
  }, []);
  return list.filter((t) => t.isActive || t.key === keep);
}

// Pages without a login (the public bill) pass the shop's types in directly.
export function primeServiceTypes(list: Array<{ key: string; name: string; sortOrder: number; isActive: boolean }>) {
  if (list.length) known = list.map((t) => ({ id: t.key, ...t }));
}
