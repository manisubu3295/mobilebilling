import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ProductType, StockMovementType, StockStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '../prisma/prisma.service';
import { unitAllowsDecimal } from '../common/units';
import { recordMovement } from './stock-movements';
import { CreatePurchaseDto, StockAdjustDto, SupplierDto, UpdateSupplierDto } from './dto/stock.dto';

const REASON_LABEL: Record<string, string> = {
  DAMAGED: 'Damaged',
  LOST: 'Lost',
  EXPIRED: 'Expired',
  RETURNED_TO_SUPPLIER: 'Returned to supplier',
  COUNT_CORRECTION: 'Stock count correction',
  FOUND: 'Found / recounted',
  OTHER: 'Other',
};

// Dates from the screens are calendar days in India.
const dayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999+05:30`);
const round2 = (n: number) => Math.round(n * 100) / 100;

// Suppliers, purchases (stock in), manual stock corrections and each
// product's stock history.
@Injectable()
export class StockService {
  constructor(private prisma: PrismaService) {}

  // ── Suppliers ───────────────────────────────────────────────────────────

  async listSuppliers(storeId: string, includeInactive: boolean) {
    const suppliers = await this.prisma.supplier.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { name: 'asc' },
    });
    const stats = await this.prisma.purchaseOrder.groupBy({
      by: ['supplierId'],
      where: { storeId, status: 'RECEIVED', supplierId: { not: null } },
      _count: { _all: true },
      _sum: { totalAmount: true },
      _max: { purchaseDate: true },
    });
    return suppliers.map((s) => {
      const st = stats.find((x) => x.supplierId === s.id);
      return {
        ...s,
        purchases: st?._count._all ?? 0,
        purchasedAmount: round2(Number(st?._sum.totalAmount ?? 0)),
        lastPurchase: st?._max.purchaseDate ?? null,
      };
    });
  }

  async createSupplier(dto: SupplierDto) {
    await this.assertSupplierNameFree(dto.name);
    return this.prisma.supplier.create({ data: { ...this.supplierData(dto), name: dto.name.trim() } });
  }

  async updateSupplier(id: string, dto: UpdateSupplierDto) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    if (dto.name !== undefined) await this.assertSupplierNameFree(dto.name, id);
    return this.prisma.supplier.update({
      where: { id },
      data: { ...this.supplierData(dto), ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}) },
    });
  }

  // A supplier with purchases on record is hidden instead of deleted.
  async deleteSupplier(id: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    const [purchases, units] = await Promise.all([
      this.prisma.purchaseOrder.count({ where: { supplierId: id } }),
      this.prisma.serialInventory.count({ where: { supplierId: id } }),
    ]);
    if (purchases + units > 0) {
      throw new BadRequestException(`${supplier.name} has ${purchases} purchase(s) on record — hide the supplier instead`);
    }
    await this.prisma.supplier.delete({ where: { id } });
    return { ok: true };
  }

  private supplierData(dto: Partial<SupplierDto>) {
    const t = (v?: string) => (v === undefined ? undefined : v.trim() || null);
    return {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      phone: t(dto.phone), email: t(dto.email), address: t(dto.address),
      gstin: dto.gstin === undefined ? undefined : dto.gstin.trim().toUpperCase() || null,
      notes: t(dto.notes),
    };
  }

  private async assertSupplierNameFree(name: string, exceptId?: string) {
    const clash = await this.prisma.supplier.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (clash) throw new ConflictException(`Supplier "${name.trim()}" already exists`);
  }

  // ── Purchases (stock in) ───────────────────────────────────────────────

  async createPurchase(storeId: string, userId: string, dto: CreatePurchaseDto) {
    if (dto.supplierId) {
      const supplier = await this.prisma.supplier.findUnique({ where: { id: dto.supplierId } });
      if (!supplier) throw new NotFoundException('Supplier not found');
    }
    const skuIds = [...new Set(dto.items.map((i) => i.skuId))];
    const skus = await this.prisma.sKU.findMany({ where: { id: { in: skuIds }, storeId }, include: { product: true } });
    if (skus.length !== skuIds.length) throw new NotFoundException('One or more items not found');

    const serials: string[] = [];
    for (const item of dto.items) {
      const sku = skus.find((s) => s.id === item.skuId)!;
      const label = `${sku.product.name}${sku.variantName !== 'Standard' ? ` (${sku.variantName})` : ''}`;
      if (sku.product.type === ProductType.SERVICE) throw new BadRequestException(`"${label}" is a service item — it has no stock`);
      if ((sku.isSerialized || !unitAllowsDecimal(sku.unit)) && !Number.isInteger(item.quantity)) {
        throw new BadRequestException(`"${label}" is stocked in whole ${sku.unit} — enter a whole number`);
      }
      if (sku.isSerialized) {
        const given = (item.serialNumbers ?? []).map((s) => s.trim()).filter(Boolean);
        if (given.length > item.quantity) throw new BadRequestException(`"${label}": more serial numbers than the quantity`);
        serials.push(...given);
      }
    }
    if (new Set(serials).size !== serials.length) throw new BadRequestException('The same serial number is entered twice');
    if (serials.length) {
      const clash = await this.prisma.serialInventory.findFirst({ where: { serialNumber: { in: serials } } });
      if (clash) throw new ConflictException(`Serial number "${clash.serialNumber}" already exists`);
    }

    const purchaseDate = dto.purchaseDate ? dayStart(dto.purchaseDate) : new Date();
    const total = dto.items.reduce((s, i) => s.add(new Decimal(i.quantity).mul(i.unitCost)), new Decimal(0));
    const updateCost = dto.updateCostPrice ?? true;
    const reference = dto.supplierBillNo?.trim() ? `Bill ${dto.supplierBillNo.trim()}` : 'Purchase';

    return this.prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
        data: {
          storeId,
          supplierId: dto.supplierId || null,
          supplierBillNo: dto.supplierBillNo?.trim() || null,
          purchaseDate,
          totalAmount: total.toDecimalPlaces(2),
          notes: dto.notes?.trim() || null,
          createdById: userId,
          status: 'RECEIVED',
          items: { create: dto.items.map((i) => ({ skuId: i.skuId, quantity: i.quantity, unitCost: i.unitCost })) },
        },
      });
      for (const item of dto.items) {
        const sku = skus.find((s) => s.id === item.skuId)!;
        if (sku.isSerialized) {
          const numbers = (item.serialNumbers ?? []).map((s) => s.trim());
          await tx.serialInventory.createMany({
            data: Array.from({ length: item.quantity }, (_, k) => ({
              skuId: sku.id, storeId, supplierId: dto.supplierId || null, purchaseOrderId: po.id,
              serialNumber: numbers[k] || null, purchasedAt: purchaseDate,
            })),
          });
        } else {
          await tx.sKU.update({ where: { id: sku.id }, data: { stockQty: { increment: item.quantity } } });
        }
        if (updateCost) await tx.sKU.update({ where: { id: sku.id }, data: { costPrice: new Decimal(item.unitCost) } });
        await recordMovement(tx, {
          storeId, skuId: sku.id, type: StockMovementType.PURCHASE, quantity: item.quantity, unitCost: item.unitCost,
          reference, purchaseOrderId: po.id, supplierId: dto.supplierId || null, userId,
        });
      }
      return tx.purchaseOrder.findUnique({ where: { id: po.id }, include: this.purchaseInclude });
    });
  }

  private purchaseInclude = {
    supplier: { select: { id: true, name: true, phone: true, gstin: true } },
    items: { include: { sku: { select: { id: true, variantName: true, unit: true, isSerialized: true, product: { select: { id: true, name: true } } } } } },
  } as const;

  async listPurchases(storeId: string, q: { supplierId?: string; from?: string; to?: string; skuId?: string }) {
    const purchases = await this.prisma.purchaseOrder.findMany({
      where: {
        storeId,
        ...(q.supplierId ? { supplierId: q.supplierId } : {}),
        ...(q.skuId ? { items: { some: { skuId: q.skuId } } } : {}),
        ...(q.from || q.to ? { purchaseDate: { ...(q.from ? { gte: dayStart(q.from) } : {}), ...(q.to ? { lte: dayEnd(q.to) } : {}) } } : {}),
      },
      include: this.purchaseInclude,
      orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const users = await this.userNames(purchases.map((p) => p.createdById));
    return purchases.map((p) => ({ ...p, createdBy: p.createdById ? users.get(p.createdById) ?? null : null }));
  }

  async getPurchase(storeId: string, id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id, storeId }, include: this.purchaseInclude });
    if (!po) throw new NotFoundException('Purchase not found');
    return po;
  }

  // Undo a purchase entered by mistake: its stock goes back out, if it is
  // still all there (nothing from it sold or used yet). The entry stays,
  // marked CANCELLED.
  async cancelPurchase(storeId: string, userId: string, id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, storeId },
      include: { items: { include: { sku: { include: { product: { select: { name: true } } } } } } },
    });
    if (!po) throw new NotFoundException('Purchase not found');
    if (po.status === 'CANCELLED') throw new BadRequestException('This purchase is already cancelled');

    return this.prisma.$transaction(async (tx) => {
      for (const item of po.items) {
        const name = item.sku.product.name;
        if (item.sku.isSerialized) {
          const units = await tx.serialInventory.findMany({ where: { purchaseOrderId: po.id, skuId: item.skuId }, select: { id: true, status: true } });
          if (units.some((u) => u.status !== StockStatus.IN_STOCK)) {
            throw new BadRequestException(`Some "${name}" units from this purchase are already sold or removed — it can't be undone`);
          }
          await tx.serialInventory.deleteMany({ where: { id: { in: units.map((u) => u.id) } } });
        } else {
          const updated = await tx.sKU.update({ where: { id: item.skuId }, data: { stockQty: { decrement: item.quantity } } });
          if (updated.stockQty.lessThan(0)) {
            throw new BadRequestException(`Only ${Number(updated.stockQty.add(item.quantity))} "${name}" left in stock — this purchase can't be undone`);
          }
        }
        await recordMovement(tx, {
          storeId, skuId: item.skuId, type: StockMovementType.PURCHASE_CANCEL, quantity: item.quantity.neg(),
          unitCost: item.unitCost, reference: po.supplierBillNo ? `Bill ${po.supplierBillNo}` : 'Purchase',
          purchaseOrderId: po.id, supplierId: po.supplierId, note: 'Purchase entry cancelled', userId,
        });
      }
      return tx.purchaseOrder.update({ where: { id: po.id }, data: { status: 'CANCELLED' }, include: this.purchaseInclude });
    });
  }

  // ── Manual stock correction ────────────────────────────────────────────

  async adjustStock(storeId: string, userId: string, dto: StockAdjustDto) {
    const sku = await this.prisma.sKU.findFirst({ where: { id: dto.skuId, storeId }, include: { product: true } });
    if (!sku) throw new NotFoundException('Item not found');
    if (sku.product.type === ProductType.SERVICE) throw new BadRequestException('A service item has no stock');
    const out = dto.direction === 'OUT';
    const type = out ? StockMovementType.ADJUST_OUT : StockMovementType.ADJUST_IN;
    const reason = REASON_LABEL[dto.reason] ?? dto.reason;

    return this.prisma.$transaction(async (tx) => {
      let qty: number;
      let note = dto.note?.trim() || null;
      if (sku.isSerialized) {
        if (out) {
          const ids = dto.serialUnitIds ?? [];
          if (!ids.length) throw new BadRequestException('Choose the units to remove');
          const units = await tx.serialInventory.findMany({ where: { id: { in: ids }, skuId: sku.id, status: StockStatus.IN_STOCK } });
          if (units.length !== ids.length) throw new BadRequestException('Some of those units are not in stock');
          await tx.serialInventory.updateMany({ where: { id: { in: ids } }, data: { status: StockStatus.DEFECTIVE_RMA } });
          qty = units.length;
          const nums = units.map((u) => u.serialNumber).filter(Boolean);
          if (nums.length) note = [note, `S/N ${nums.join(', ')}`].filter(Boolean).join(' · ');
        } else {
          const nums = (dto.serialNumbers ?? []).map((s) => s.trim());
          qty = nums.length || (dto.quantity ?? 0);
          if (!qty || !Number.isInteger(qty)) throw new BadRequestException('Enter the serial numbers (or a whole quantity) to add');
          const given = nums.filter(Boolean);
          if (given.length) {
            const clash = await tx.serialInventory.findFirst({ where: { serialNumber: { in: given } } });
            if (clash) throw new ConflictException(`Serial number "${clash.serialNumber}" already exists`);
          }
          await tx.serialInventory.createMany({
            data: Array.from({ length: qty }, (_, k) => ({ skuId: sku.id, storeId, serialNumber: nums[k] || null, purchasedAt: new Date() })),
          });
        }
      } else {
        qty = dto.quantity ?? 0;
        if (!qty) throw new BadRequestException('Enter the quantity');
        if (!unitAllowsDecimal(sku.unit) && !Number.isInteger(qty)) {
          throw new BadRequestException(`"${sku.product.name}" is stocked in whole ${sku.unit} — enter a whole number`);
        }
        const updated = await tx.sKU.update({ where: { id: sku.id }, data: { stockQty: out ? { decrement: qty } : { increment: qty } } });
        if (updated.stockQty.lessThan(0)) {
          throw new BadRequestException(`Only ${Number(updated.stockQty.add(qty))} ${sku.unit} in stock`);
        }
      }
      await recordMovement(tx, { storeId, skuId: sku.id, type, quantity: out ? -qty : qty, reason, note, userId });
      return { skuId: sku.id, quantity: out ? -qty : qty, reason };
    });
  }

  // ── A product's stock history ──────────────────────────────────────────

  async productHistory(storeId: string, productId: string, q: { from?: string; to?: string; skuId?: string }) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, storeId },
      include: {
        category: true,
        skus: { include: { _count: { select: { serialInventory: { where: { status: StockStatus.IN_STOCK } } } } } },
      },
    });
    if (!product) throw new NotFoundException('Product not found');
    const skuIds = q.skuId ? product.skus.filter((s) => s.id === q.skuId).map((s) => s.id) : product.skus.map((s) => s.id);
    const from = q.from ? dayStart(q.from) : null;
    const to = q.to ? dayEnd(q.to) : null;
    const range = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };

    const lastBalance = (skuId: string, where: object) => this.prisma.stockMovement.findFirst({
      where: { skuId, ...where },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { balanceAfter: true },
    });
    const [movements, before, after, purchaseItems] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where: { skuId: { in: skuIds }, ...(from || to ? { createdAt: range } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 2000,
        include: {
          createdBy: { select: { name: true } },
          supplier: { select: { id: true, name: true } },
          sku: { select: { variantName: true, unit: true } },
        },
      }),
      // Stock at the start and end of the window, summed over the variants.
      from ? Promise.all(skuIds.map((id) => lastBalance(id, { createdAt: { lt: from } }))) : Promise.resolve([]),
      Promise.all(skuIds.map((id) => lastBalance(id, to ? { createdAt: { lte: to } } : {}))),
      this.prisma.purchaseOrderItem.findMany({
        where: { skuId: { in: skuIds }, purchaseOrder: { storeId, status: 'RECEIVED', ...(from || to ? { purchaseDate: range } : {}) } },
        include: {
          purchaseOrder: { select: { id: true, purchaseDate: true, supplierBillNo: true, supplier: { select: { id: true, name: true } } } },
          sku: { select: { variantName: true, unit: true } },
        },
        orderBy: { purchaseOrder: { purchaseDate: 'desc' } },
      }),
    ]);

    // Invoice bill numbers / visit links are shown from the stored reference.
    const inQty = movements.filter((m) => m.quantity.greaterThan(0)).reduce((s, m) => s + Number(m.quantity), 0);
    const outQty = movements.filter((m) => m.quantity.lessThan(0)).reduce((s, m) => s - Number(m.quantity), 0);
    const opening = from ? before.reduce((s, b) => s + Number(b?.balanceAfter ?? 0), 0) : null;
    const closing = after.reduce((s, b) => s + Number(b?.balanceAfter ?? 0), 0);

    const bySupplier = new Map<string, { supplierId: string | null; name: string; quantity: number; amount: number; purchases: number; lastDate: Date }>();
    for (const it of purchaseItems) {
      const key = it.purchaseOrder.supplier?.id ?? 'none';
      const e = bySupplier.get(key) ?? { supplierId: it.purchaseOrder.supplier?.id ?? null, name: it.purchaseOrder.supplier?.name ?? 'No supplier', quantity: 0, amount: 0, purchases: 0, lastDate: it.purchaseOrder.purchaseDate };
      e.quantity += Number(it.quantity);
      e.amount += Number(it.quantity) * Number(it.unitCost);
      e.purchases += 1;
      if (it.purchaseOrder.purchaseDate > e.lastDate) e.lastDate = it.purchaseOrder.purchaseDate;
      bySupplier.set(key, e);
    }

    return {
      product: {
        id: product.id, name: product.name, brand: product.brand, partNumber: product.partNumber, category: product.category.name,
        skus: product.skus.map((s) => ({
          id: s.id, variantName: s.variantName, unit: s.unit, isSerialized: s.isSerialized,
          stock: s.isSerialized ? s._count.serialInventory : Number(s.stockQty),
          costPrice: Number(s.costPrice), sellingPrice: Number(s.sellingPrice),
        })),
      },
      summary: { opening, closing, in: inQty, out: outQty, movements: movements.length },
      movements: movements.map((m) => ({
        id: m.id, date: m.createdAt, type: m.type, quantity: Number(m.quantity), balanceAfter: Number(m.balanceAfter),
        unitCost: m.unitCost == null ? null : Number(m.unitCost), reference: m.reference, reason: m.reason, note: m.note,
        invoiceId: m.invoiceId, serviceJobId: m.serviceJobId, purchaseOrderId: m.purchaseOrderId,
        supplier: m.supplier, by: m.createdBy?.name ?? null, variant: m.sku.variantName, unit: m.sku.unit,
      })),
      purchases: purchaseItems.map((it) => ({
        purchaseId: it.purchaseOrder.id, date: it.purchaseOrder.purchaseDate, supplier: it.purchaseOrder.supplier,
        supplierBillNo: it.purchaseOrder.supplierBillNo, variant: it.sku.variantName, unit: it.sku.unit,
        quantity: Number(it.quantity), unitCost: Number(it.unitCost), amount: round2(Number(it.quantity) * Number(it.unitCost)),
      })),
      suppliers: [...bySupplier.values()].map((s) => ({ ...s, amount: round2(s.amount) })).sort((a, b) => b.amount - a.amount),
    };
  }

  // Serial units in stock for one variant (to pick which to remove).
  inStockUnits(storeId: string, skuId: string) {
    return this.prisma.serialInventory.findMany({
      where: { storeId, skuId, status: StockStatus.IN_STOCK },
      select: { id: true, serialNumber: true, batchNumber: true, purchasedAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async userNames(ids: Array<string | null>) {
    const unique = [...new Set(ids.filter(Boolean))] as string[];
    if (!unique.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }
}
