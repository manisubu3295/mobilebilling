import { Prisma, ProductType, StockMovementType, StockStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

type Tx = Pick<Prisma.TransactionClient, 'sKU' | 'serialInventory' | 'stockMovement'>;

export interface MovementInput {
  storeId: string;
  skuId: string;
  type: StockMovementType;
  // Signed: + stock came in, − stock went out.
  quantity: number | Decimal;
  userId?: string | null;
  reference?: string | null;
  reason?: string | null;
  note?: string | null;
  unitCost?: number | Decimal | null;
  invoiceId?: string | null;
  serviceJobId?: string | null;
  purchaseOrderId?: string | null;
  supplierId?: string | null;
}

// Current stock of a SKU: counted units, or the serial units still in stock.
export async function currentStock(tx: Tx, skuId: string, isSerialized: boolean): Promise<Decimal> {
  if (!isSerialized) {
    const sku = await tx.sKU.findUnique({ where: { id: skuId }, select: { stockQty: true } });
    return sku?.stockQty ?? new Decimal(0);
  }
  return new Decimal(await tx.serialInventory.count({ where: { skuId, status: StockStatus.IN_STOCK } }));
}

// Adds a row to the product's stock history. Call it after the stock itself
// has changed (inside the same transaction) so balanceAfter is the new stock.
// Service / fee items have no stock and are skipped.
export async function recordMovement(tx: Tx, m: MovementInput) {
  if (new Decimal(m.quantity).isZero()) return;
  const sku = await tx.sKU.findUnique({
    where: { id: m.skuId },
    select: { isSerialized: true, product: { select: { type: true } } },
  });
  if (!sku || sku.product.type === ProductType.SERVICE) return;
  const balanceAfter = await currentStock(tx, m.skuId, sku.isSerialized);
  await tx.stockMovement.create({
    data: {
      storeId: m.storeId,
      skuId: m.skuId,
      type: m.type,
      quantity: new Decimal(m.quantity),
      balanceAfter,
      unitCost: m.unitCost != null ? new Decimal(m.unitCost) : null,
      reference: m.reference ?? null,
      reason: m.reason ?? null,
      note: m.note ?? null,
      invoiceId: m.invoiceId ?? null,
      serviceJobId: m.serviceJobId ?? null,
      purchaseOrderId: m.purchaseOrderId ?? null,
      supplierId: m.supplierId ?? null,
      createdById: m.userId ?? null,
    },
  });
}
