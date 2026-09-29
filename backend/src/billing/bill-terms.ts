import { BillSeries, Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'store'>;

// Which Settings box a bill's default Terms & Conditions come from: one per
// bill series, plus quotations.
export type TermsKind = BillSeries | 'QUOTATION';

export async function billTermsDefaults(db: Db, storeId: string): Promise<Record<TermsKind, string>> {
  const store = await db.store.findUnique({
    where: { id: storeId },
    select: { termsGstSales: true, termsSales: true, termsService: true, termsQuotation: true },
  });
  return {
    GST_SALES: store?.termsGstSales ?? '',
    SALES: store?.termsSales ?? '',
    SERVICE: store?.termsService ?? '',
    QUOTATION: store?.termsQuotation ?? '',
  };
}

// Terms to save on a new bill: what the bill screen sent (possibly edited,
// possibly cleared on purpose), or the Settings default when it sent nothing.
export async function resolveTerms(db: Db, storeId: string, kind: TermsKind, provided?: string | null): Promise<string | null> {
  if (provided !== undefined && provided !== null) return provided.trim() || null;
  return (await billTermsDefaults(db, storeId))[kind].trim() || null;
}
