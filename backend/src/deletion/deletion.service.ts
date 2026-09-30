import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BillSeries, InvoiceStatus, Prisma, ProductType, QuotationStatus, StockMovementType, StockStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '../prisma/prisma.service';
import { recordMovement } from '../inventory/stock-movements';

type Tx = Prisma.TransactionClient;

// What the confirmation pop-up shows before a permanent delete.
export interface DeletePreview {
  title: string;
  // Everything that will be deleted or changed along with it.
  effects: string[];
  // Things to think twice about (GST number gap, money received…).
  warnings: string[];
  // Choices the person makes in the pop-up (e.g. also delete the bills).
  options?: Array<{ key: string; label: string; hint?: string }>;
}

const money = (v: Decimal | number) => '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const dateText = (d: Date) => d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const billLabel = (i: { billNo: string | null; invoiceNumber: string }) => i.billNo ?? i.invoiceNumber;

// Permanent deletes (admin only): bills, customers, products a customer has,
// inventory products — each with everything linked to it. Stock that the
// deleted records took out goes back in, and every delete is audit-logged.
@Injectable()
export class DeletionService {
  constructor(private prisma: PrismaService) {}

  // ── Bills ─────────────────────────────────────────────────────────────────

  async billPreview(storeId: string, id: string): Promise<DeletePreview> {
    const inv = await this.loadBill(this.prisma, storeId, id);
    const effects: string[] = [];
    const warnings: string[] = [];
    const label = billLabel(inv);

    if (inv.payments.length) {
      effects.push(`${plural(inv.payments.length, 'payment')} of ${money(inv.paidAmount)} removed with the bill`);
      warnings.push(`${money(inv.paidAmount)} was received on this bill — it will no longer show in Accounts.`);
    }
    if (inv.status !== InvoiceStatus.CANCELLED) {
      for (const it of inv.items) {
        if (it.sku.product.type === ProductType.SERVICE) continue;
        const back = it.sku.isSerialized ? it.serialUnits.length : Number(it.quantity) - Number(it.returnedQty);
        if (back > 0) effects.push(`${back} × ${it.sku.product.name} goes back into stock`);
      }
    }
    const warranties = inv.items.map((i) => i.warranty).filter(Boolean) as NonNullable<(typeof inv.items)[number]['warranty']>[];
    for (const w of warranties) {
      effects.push(`AMC / warranty for ${w.product.name} deleted, with ${plural(w._count.serviceJobs, 'service visit')}`);
    }
    if (inv.serviceJobOrigin) effects.push(`The service visit of ${dateText(inv.serviceJobOrigin.dueDate)} stays, shown as not billed`);
    if (inv.quotationOrigin) effects.push(`Quotation ${inv.quotationOrigin.quotationNumber} becomes open again`);

    if (inv.billSeries === BillSeries.GST_SALES) {
      warnings.push(`GST tax invoice No. ${label} (FY ${inv.billFy}) will be missing from the GST bill series — your auditor may ask about the gap.`);
    } else if (inv.billNo) {
      const later = await this.prisma.invoice.count({ where: { storeId, billSeries: inv.billSeries, billFy: inv.billFy, createdAt: { gt: inv.createdAt } } });
      if (later) warnings.push(`Bill No. ${label} will be missing from the bill numbers (later bills keep their numbers).`);
    }
    return {
      title: `Delete ${inv.billType === 'SERVICE' ? 'service bill' : inv.gstApplied ? 'tax invoice' : 'bill'} No. ${label}${inv.customer ? ` — ${inv.customer.name}` : ''} (${money(inv.totalAmount)})`,
      effects,
      warnings,
    };
  }

  async deleteBill(storeId: string, userId: string, id: string) {
    await this.prisma.$transaction(async (tx) => this.deleteBillTx(tx, storeId, userId, id), { timeout: 60000 });
    return { deleted: true };
  }

  private loadBill(db: Tx | PrismaService, storeId: string, id: string) {
    return db.invoice.findFirst({
      where: { id, storeId },
      include: {
        customer: { select: { name: true, phone: true } },
        payments: true,
        items: {
          include: {
            sku: { select: { id: true, isSerialized: true, product: { select: { name: true, type: true } } } },
            serialUnits: { select: { id: true } },
            warranty: { select: { id: true, product: { select: { name: true } }, _count: { select: { serviceJobs: true } } } },
          },
        },
        serviceJobOrigin: { select: { id: true, dueDate: true } },
        quotationOrigin: { select: { id: true, quotationNumber: true } },
      },
    }).then((inv) => {
      if (!inv) throw new NotFoundException('Bill not found');
      return inv;
    });
  }

  private async deleteBillTx(tx: Tx, storeId: string, userId: string, id: string) {
    const inv = await this.loadBill(tx, storeId, id);
    const label = billLabel(inv);

    // Put back what this bill still has out of stock (a cancelled bill
    // already did; returned items are back already).
    if (inv.status !== InvoiceStatus.CANCELLED) {
      for (const it of inv.items) {
        if (it.sku.product.type === ProductType.SERVICE) continue;
        let back = new Decimal(0);
        if (it.sku.isSerialized) {
          if (it.serialUnits.length) {
            await tx.serialInventory.updateMany({
              where: { id: { in: it.serialUnits.map((u) => u.id) } },
              data: { status: StockStatus.IN_STOCK, soldAt: null, invoiceItemId: null },
            });
            back = new Decimal(it.serialUnits.length);
          }
        } else {
          back = it.quantity.sub(it.returnedQty);
          if (back.greaterThan(0)) await tx.sKU.update({ where: { id: it.skuId }, data: { stockQty: { increment: back } } });
        }
        if (back.greaterThan(0)) {
          await recordMovement(tx, {
            storeId, skuId: it.skuId, type: StockMovementType.BILL_DELETE, quantity: back,
            reference: label, note: 'Bill deleted', userId,
          });
        }
      }
    }

    // AMCs created by this sale go with it.
    const warrantyIds = inv.items.map((i) => i.warranty?.id).filter(Boolean) as string[];
    await this.deleteWarrantiesTx(tx, storeId, userId, warrantyIds, [inv.id]);

    if (inv.quotationOrigin) {
      await tx.quotation.update({ where: { id: inv.quotationOrigin.id }, data: { status: QuotationStatus.OPEN, convertedInvoiceId: null } });
    }
    if (inv.serviceJobOrigin) {
      await tx.serviceJob.update({ where: { id: inv.serviceJobOrigin.id }, data: { invoiceId: null } });
    }
    await tx.invoice.delete({ where: { id: inv.id } });
    await tx.auditLog.create({
      data: {
        storeId, userId, action: AuditAction.RECORD_DELETE, entityType: 'Invoice', entityId: inv.id,
        oldValues: {
          billNo: inv.billNo, invoiceNumber: inv.invoiceNumber, billType: inv.billType, billSeries: inv.billSeries, billFy: inv.billFy,
          total: Number(inv.totalAmount), paid: Number(inv.paidAmount), customer: inv.customer?.name ?? inv.customerLabel ?? null,
          date: inv.createdAt, items: inv.items.map((i) => `${i.description || i.sku.product.name} × ${Number(i.quantity)}`),
        },
      },
    });
  }

  // Deletes AMCs / warranty records with their visits. Spares logged on a
  // visit that has no bill (or whose bill is being deleted too) go back to stock.
  private async deleteWarrantiesTx(tx: Tx, storeId: string, userId: string, warrantyIds: string[], deletingInvoiceIds: string[] = []) {
    if (!warrantyIds.length) return;
    const jobs = await tx.serviceJob.findMany({
      where: { warrantyId: { in: warrantyIds } },
      include: { parts: { include: { sku: { select: { isSerialized: true } } } } },
    });
    for (const job of jobs) {
      const billKept = job.invoiceId && !deletingInvoiceIds.includes(job.invoiceId);
      if (billKept) continue;
      for (const part of job.parts) {
        if (part.sku.isSerialized) continue;
        await tx.sKU.update({ where: { id: part.skuId }, data: { stockQty: { increment: part.quantity } } });
        await recordMovement(tx, {
          storeId, skuId: part.skuId, type: StockMovementType.SERVICE_PART_BACK, quantity: part.quantity,
          serviceJobId: job.id, reference: 'Service visit', note: 'Visit deleted', userId,
        });
      }
    }
    await tx.warranty.deleteMany({ where: { id: { in: warrantyIds } } });
  }

  // ── Customers ─────────────────────────────────────────────────────────────

  async customerPreview(storeId: string, id: string): Promise<DeletePreview> {
    const c = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        invoices: { select: { id: true, totalAmount: true, paidAmount: true, billSeries: true, status: true } },
        quotations: { select: { id: true } },
        warranties: { select: { id: true, _count: { select: { serviceJobs: true } } } },
        customerProducts: { select: { id: true } },
        altPhones: { select: { id: true } },
      },
    });
    if (!c) throw new NotFoundException('Customer not found');
    const effects: string[] = [];
    const warnings: string[] = [];
    const visits = c.warranties.reduce((s, w) => s + w._count.serviceJobs, 0);
    if (c.warranties.length) effects.push(`${plural(c.warranties.length, 'AMC / warranty record')} with ${plural(visits, 'service visit')} deleted`);
    if (c.customerProducts.length) effects.push(`${plural(c.customerProducts.length, 'product')} they have deleted`);
    if (c.quotations.length) effects.push(`${plural(c.quotations.length, 'quotation')} deleted`);
    if (c.altPhones.length) effects.push(`${plural(c.altPhones.length, 'other phone number')} deleted`);
    const options: DeletePreview['options'] = [];
    if (c.invoices.length) {
      const total = c.invoices.reduce((s, i) => s + Number(i.totalAmount), 0);
      const gst = c.invoices.filter((i) => i.billSeries === BillSeries.GST_SALES).length;
      options.push({
        key: 'deleteBills',
        label: `Also delete their ${plural(c.invoices.length, 'bill')} (${money(total)})`,
        hint: 'Ticked: the bills are deleted too and their items go back to stock. Not ticked: the bills stay, marked with the customer\'s name.',
      });
      if (gst) warnings.push(`${plural(gst, 'GST tax invoice')} — deleting them leaves gaps in the GST bill numbers.`);
      const paid = c.invoices.reduce((s, i) => s + Number(i.paidAmount), 0);
      if (paid > 0) warnings.push(`${money(paid)} was received on their bills — deleted bills no longer show in Accounts.`);
    }
    return { title: `Delete customer ${c.name} (${c.phone})`, effects, warnings, options };
  }

  async deleteCustomer(storeId: string, userId: string, id: string, deleteBills: boolean) {
    const c = await this.prisma.customer.findUnique({
      where: { id },
      include: { invoices: { select: { id: true } }, warranties: { select: { id: true } } },
    });
    if (!c) throw new NotFoundException('Customer not found');
    await this.prisma.$transaction(async (tx) => {
      const invoiceIds = c.invoices.map((i) => i.id);
      if (deleteBills) {
        for (const invId of invoiceIds) {
          // A bill's AMC may already be gone with an earlier bill of the same loop.
          const still = await tx.invoice.findUnique({ where: { id: invId }, select: { id: true } });
          if (still) await this.deleteBillTx(tx, storeId, userId, invId);
        }
      } else if (invoiceIds.length) {
        await tx.invoice.updateMany({
          where: { id: { in: invoiceIds } },
          data: { customerId: null, customerLabel: `${c.name} · ${c.phone} (deleted customer)` },
        });
      }
      const remaining = await tx.warranty.findMany({ where: { customerId: id }, select: { id: true } });
      await this.deleteWarrantiesTx(tx, storeId, userId, remaining.map((w) => w.id), deleteBills ? invoiceIds : []);
      await tx.quotation.deleteMany({ where: { customerId: id } });
      await tx.customer.delete({ where: { id } }); // phones + tagged products cascade
      await tx.auditLog.create({
        data: {
          storeId, userId, action: AuditAction.RECORD_DELETE, entityType: 'Customer', entityId: id,
          oldValues: { name: c.name, phone: c.phone, cardNo: c.cardNo, bills: invoiceIds.length, billsDeleted: deleteBills },
        },
      });
    }, { timeout: 120000 });
    return { deleted: true };
  }

  // ── A product the customer has (tagged, no bill) ────────────────────────

  async customerProductPreview(storeId: string, customerId: string, id: string): Promise<DeletePreview> {
    const cp = await this.prisma.customerProduct.findFirst({
      where: { id, customerId, storeId },
      include: { product: { select: { name: true } }, warranties: { select: { id: true, serviceFrequency: true, _count: { select: { serviceJobs: true } } } } },
    });
    if (!cp) throw new NotFoundException('Tagged product not found');
    const effects: string[] = [];
    for (const w of cp.warranties) {
      effects.push(`${w.serviceFrequency ? 'AMC' : 'Service record'} with ${plural(w._count.serviceJobs, 'visit')} deleted (warranty card included)`);
    }
    return { title: `Delete ${cp.product.name} from this customer`, effects, warnings: [] };
  }

  async deleteCustomerProduct(storeId: string, userId: string, customerId: string, id: string) {
    const cp = await this.prisma.customerProduct.findFirst({
      where: { id, customerId, storeId },
      include: { product: { select: { name: true } }, warranties: { select: { id: true } } },
    });
    if (!cp) throw new NotFoundException('Tagged product not found');
    await this.prisma.$transaction(async (tx) => {
      await this.deleteWarrantiesTx(tx, storeId, userId, cp.warranties.map((w) => w.id));
      await tx.customerProduct.delete({ where: { id } });
      await tx.auditLog.create({
        data: { storeId, userId, action: AuditAction.RECORD_DELETE, entityType: 'CustomerProduct', entityId: id, oldValues: { customerId, product: cp.product.name, amcs: cp.warranties.length } },
      });
    });
    return { deleted: true };
  }

  // ── Inventory products ────────────────────────────────────────────────────

  private async productUsage(db: Tx | PrismaService, storeId: string, productId: string) {
    const product = await db.product.findFirst({ where: { id: productId, storeId }, include: { skus: { select: { id: true } } } });
    if (!product) throw new NotFoundException('Product not found');
    const skuIds = product.skus.map((s) => s.id);
    const [lines, quoteLines, warranties, owned, parts, purchaseLines, movements, units] = await Promise.all([
      db.invoiceItem.findMany({ where: { skuId: { in: skuIds } }, select: { invoiceId: true, invoice: { select: { id: true, billNo: true, invoiceNumber: true, billSeries: true, _count: { select: { items: true } } } } } }),
      db.quotationItem.findMany({ where: { skuId: { in: skuIds } }, select: { quotationId: true } }),
      db.warranty.findMany({ where: { productId }, select: { id: true } }),
      db.customerProduct.count({ where: { productId } }),
      db.serviceJobPart.count({ where: { skuId: { in: skuIds } } }),
      db.purchaseOrderItem.findMany({ where: { skuId: { in: skuIds } }, select: { purchaseOrderId: true } }),
      db.stockMovement.count({ where: { skuId: { in: skuIds } } }),
      db.serialInventory.count({ where: { skuId: { in: skuIds } } }),
    ]);
    // A bill made only of this product is deleted whole; others lose the lines.
    const byInvoice = new Map<string, { inv: (typeof lines)[number]['invoice']; mine: number }>();
    for (const l of lines) {
      const e = byInvoice.get(l.invoiceId) ?? { inv: l.invoice, mine: 0 };
      e.mine += 1;
      byInvoice.set(l.invoiceId, e);
    }
    const wholeBills = [...byInvoice.values()].filter((e) => e.mine >= e.inv._count.items).map((e) => e.inv);
    const partBills = [...byInvoice.values()].filter((e) => e.mine < e.inv._count.items).map((e) => e.inv);
    return {
      product, skuIds, wholeBills, partBills, warrantyIds: warranties.map((w) => w.id), owned, parts, movements, units,
      quotations: [...new Set(quoteLines.map((q) => q.quotationId))],
      purchases: [...new Set(purchaseLines.map((p) => p.purchaseOrderId))],
    };
  }

  async productPreview(storeId: string, productId: string): Promise<DeletePreview> {
    const u = await this.productUsage(this.prisma, storeId, productId);
    const effects: string[] = [];
    const warnings: string[] = [];
    const list = (bills: typeof u.wholeBills) => bills.slice(0, 8).map(billLabel).join(', ') + (bills.length > 8 ? '…' : '');
    if (u.wholeBills.length) effects.push(`${plural(u.wholeBills.length, 'bill')} with only this item deleted: ${list(u.wholeBills)}`);
    if (u.partBills.length) effects.push(`This item removed from ${plural(u.partBills.length, 'bill')} (totals recalculated): ${list(u.partBills)}`);
    if (u.quotations.length) effects.push(`Removed from ${plural(u.quotations.length, 'quotation')}`);
    if (u.warrantyIds.length) effects.push(`${plural(u.warrantyIds.length, 'AMC / warranty record')} for it deleted, with their visits`);
    if (u.owned) effects.push(`Removed from ${plural(u.owned, 'customer')} who have it`);
    if (u.parts) effects.push(`${plural(u.parts, 'spare entry', 'spare entries')} on service visits deleted`);
    if (u.purchases.length) effects.push(`Removed from ${plural(u.purchases.length, 'purchase entry', 'purchase entries')}`);
    if (u.movements) effects.push(`Its stock history (${plural(u.movements, 'entry', 'entries')}) deleted`);
    if (u.units) effects.push(`${plural(u.units, 'serial-numbered unit')} deleted`);
    const gst = [...u.wholeBills, ...u.partBills].filter((b) => b.billSeries === BillSeries.GST_SALES).length;
    if (gst) warnings.push(`${plural(gst, 'GST tax invoice')} change or disappear — this affects GST figures already filed.`);
    if (u.wholeBills.length + u.partBills.length) warnings.push('Sales and profit figures for those bills change.');
    if (!effects.length) effects.push('Not used anywhere yet — only the product itself is deleted');
    return { title: `Delete product ${u.product.name}`, effects, warnings };
  }

  async deleteProduct(storeId: string, userId: string, productId: string) {
    await this.prisma.$transaction(async (tx) => {
      const u = await this.productUsage(tx, storeId, productId);
      for (const b of u.wholeBills) {
        const still = await tx.invoice.findUnique({ where: { id: b.id }, select: { id: true } });
        if (still) await this.deleteBillTx(tx, storeId, userId, b.id);
      }
      for (const b of u.partBills) {
        const items = await tx.invoiceItem.findMany({ where: { invoiceId: b.id, skuId: { in: u.skuIds } }, include: { warranty: { select: { id: true } } } });
        await this.deleteWarrantiesTx(tx, storeId, userId, items.map((i) => i.warranty?.id).filter(Boolean) as string[]);
        await tx.invoiceItem.deleteMany({ where: { id: { in: items.map((i) => i.id) } } });
        await this.recomputeInvoice(tx, b.id);
      }
      for (const qid of u.quotations) {
        await tx.quotationItem.deleteMany({ where: { quotationId: qid, skuId: { in: u.skuIds } } });
        const left = await tx.quotationItem.count({ where: { quotationId: qid } });
        if (left) await this.recomputeQuotation(tx, qid);
        else await tx.quotation.delete({ where: { id: qid } });
      }
      const warranties = await tx.warranty.findMany({ where: { productId }, select: { id: true } });
      await this.deleteWarrantiesTx(tx, storeId, userId, warranties.map((w) => w.id));
      await tx.customerProduct.deleteMany({ where: { productId } });
      await tx.serviceJobPart.deleteMany({ where: { skuId: { in: u.skuIds } } });
      for (const pid of u.purchases) {
        await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: pid, skuId: { in: u.skuIds } } });
        const left = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: pid } });
        if (left.length) {
          const total = left.reduce((s, i) => s.add(i.quantity.mul(i.unitCost)), new Decimal(0));
          await tx.purchaseOrder.update({ where: { id: pid }, data: { totalAmount: total.toDecimalPlaces(2) } });
        } else {
          await tx.purchaseOrder.delete({ where: { id: pid } });
        }
      }
      await tx.product.delete({ where: { id: productId } }); // variants, serial units, stock history cascade
      await tx.auditLog.create({
        data: {
          storeId, userId, action: AuditAction.RECORD_DELETE, entityType: 'Product', entityId: productId,
          oldValues: { name: u.product.name, billsDeleted: u.wholeBills.map(billLabel), billsChanged: u.partBills.map(billLabel) },
        },
      });
    }, { timeout: 120000 });
    return { deleted: true };
  }

  // Totals after lines were removed: remaining lines keep their prices and
  // tax; a % discount is re-applied, a flat one capped at the new subtotal.
  private async recomputeInvoice(tx: Tx, invoiceId: string) {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: true } });
    const subtotal = inv.items.reduce((s, i) => s.add(i.unitPrice.mul(i.quantity)), new Decimal(0));
    const tax = inv.items.reduce((s, i) => s.add(i.taxAmount), new Decimal(0));
    let discount = new Decimal(0);
    if (inv.discountType === 'PERCENT') discount = subtotal.mul(inv.discountValue).div(100).toDecimalPlaces(2);
    else if (inv.discountType === 'FLAT') discount = Decimal.min(inv.discountValue, subtotal);
    const total = subtotal.add(tax).sub(discount);
    const keep = inv.status === InvoiceStatus.CANCELLED || inv.status === InvoiceStatus.RETURNED;
    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        subtotal, taxAmount: tax, discountAmount: discount, totalAmount: total,
        ...(keep ? {} : { status: inv.paidAmount.gte(total) ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID }),
      },
    });
  }

  private async recomputeQuotation(tx: Tx, quotationId: string) {
    const q = await tx.quotation.findUniqueOrThrow({ where: { id: quotationId }, include: { items: true } });
    const subtotal = q.items.reduce((s, i) => s.add(i.unitPrice.mul(i.quantity)), new Decimal(0));
    const tax = q.items.reduce((s, i) => s.add(i.taxAmount), new Decimal(0));
    let discount = new Decimal(0);
    if (q.discountType === 'PERCENT') discount = subtotal.mul(q.discountValue).div(100).toDecimalPlaces(2);
    else if (q.discountType === 'FLAT') discount = Decimal.min(q.discountValue, subtotal);
    await tx.quotation.update({ where: { id: quotationId }, data: { subtotal, taxAmount: tax, discountAmount: discount, totalAmount: subtotal.add(tax).sub(discount) } });
  }

  // Guard used by the controller: nothing to confirm with an empty id etc.
  assertConfirmed(confirm?: string) {
    if (confirm !== 'DELETE') throw new BadRequestException('Type DELETE to confirm');
  }
}
