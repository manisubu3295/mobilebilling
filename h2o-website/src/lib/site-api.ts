// Talks to the Mobilebilling backend's public, unauthenticated storefront API
// (see backend/src/website/website-public.controller.ts) — resolved server-side
// there via the siteKey already baked into this base URL, not a login/JWT.
const BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:4000/api/v1/public/site/h2o-water-care';

export interface WebsiteProduct {
  id: string;
  category: string;
  categoryId?: string | null;
  subCategoryId?: string | null;
  brand?: string | null;
  categoryRef?: { name: string } | null;
  subCategory?: { name: string } | null;
  name: string;
  shortDescription: string | null;
  description: string | null;
  mrpPrice: string | null;
  sellingPrice: string | null;
  capacityLph: number | null;
  images: string[];
  specSheetUrl: string | null;
  isFeatured: boolean;
}

// Uploaded photos come back as paths on the API host (/api/v1/…/images/0?v=…);
// make those absolute so the shop (a different domain) can load them. Other
// paths (e.g. /images/… from this site's own public folder) stay as they are.
const API_ORIGIN = new URL(BASE).origin;
function withAbsoluteImages(p: WebsiteProduct): WebsiteProduct {
  return { ...p, images: (p.images || []).map((src) => (src.startsWith('/api/') ? API_ORIGIN + src : src)) };
}

export async function fetchProducts(): Promise<WebsiteProduct[]> {
  const res = await fetch(`${BASE}/products`, { cache: 'no-store' });
  if (!res.ok) return [];
  return ((await res.json()) as WebsiteProduct[]).map(withAbsoluteImages);
}

export async function fetchProduct(id: string): Promise<WebsiteProduct | null> {
  try {
    const res = await fetch(`${BASE}/products/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return withAbsoluteImages(await res.json());
  } catch {
    return null;
  }
}

export interface CatalogCategory {
  id: string;
  name: string;
  children: { id: string; name: string }[];
}

// Category → sub-category menu. Empty when the store hasn't set one up; the
// shop then falls back to grouping by each product's category name.
export async function fetchCategories(): Promise<CatalogCategory[]> {
  try {
    const res = await fetch(`${BASE}/categories`, { cache: 'no-store' });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

export interface LeadInput {
  customerName: string;
  phone: string;
  email?: string;
  address?: string;
  message?: string;
  items: { productId: string; name: string; qty: number }[];
  source: 'WHATSAPP' | 'FORM';
}

export async function submitLead(input: LeadInput): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    return res.ok;
  } catch {
    return false;
  }
}
