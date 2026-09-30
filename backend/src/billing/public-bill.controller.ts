import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MasterPrismaService } from '../master-prisma/master-prisma.service';
import { TenantConnectionManager } from '../prisma/tenant-connection.manager';
import { readBillToken } from './bill-link';

// The bill a customer opens from WhatsApp — no login; the signed token in the
// link says which shop and which bill (see bill-link.ts).
@Controller('public/bill')
export class PublicBillController {
  constructor(private master: MasterPrismaService, private tenants: TenantConnectionManager) {}

  @Get(':token')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  async bill(@Param('token') token: string) {
    const ref = readBillToken(token);
    if (!ref) throw new NotFoundException('Bill not found');
    const account = await this.master.platformAccount.findUnique({ where: { id: ref.accountId }, select: { status: true } });
    if (!account || account.status !== 'ACTIVE') throw new NotFoundException('Bill not found');
    const db = await this.tenants.getClientForAccount(ref.accountId);
    const inv = await db.invoice.findUnique({
      where: { id: ref.invoiceId },
      include: {
        items: { include: { sku: { include: { product: true } }, serialUnits: { select: { serialNumber: true, batchNumber: true } } } },
        payments: { select: { mode: true, amount: true, reference: true } },
        customer: {
          select: {
            name: true, phone: true, address: true, city: true, landmark: true, gstin: true, cardNo: true,
            altPhones: { orderBy: { sortOrder: 'asc' }, select: { phone: true, label: true } },
          },
        },
        store: true,
        technician: { select: { name: true } },
      },
    });
    if (!inv) throw new NotFoundException('Bill not found');
    const types = await db.serviceType.findMany({ where: { storeId: inv.storeId }, select: { key: true, name: true, sortOrder: true, isActive: true } });
    // Only what the printed bill shows — no internal ids, costs or staff details.
    const { store } = inv;
    return {
      invoiceNumber: inv.invoiceNumber, billNo: inv.billNo, billType: inv.billType, status: inv.status, createdAt: inv.createdAt,
      gstApplied: inv.gstApplied, serviceCategory: inv.serviceCategory, tdsRaw: inv.tdsRaw, tdsTreated: inv.tdsTreated,
      subtotal: inv.subtotal, discountAmount: inv.discountAmount, taxAmount: inv.taxAmount, totalAmount: inv.totalAmount, paidAmount: inv.paidAmount,
      notes: inv.notes, terms: inv.terms, customerLabel: inv.customerLabel,
      technician: inv.technician, technicianName: inv.technicianName,
      customer: inv.customer,
      store: { name: store.name, address: store.address, phone: store.phone, gstNumber: store.gstNumber, logoUrl: store.logoUrl },
      reviewLink: store.reviewLink,
      payments: inv.payments,
      items: inv.items.map((it) => ({
        description: it.description, note: it.note, quantity: Number(it.quantity), unitPrice: it.unitPrice, taxRate: it.taxRate,
        taxAmount: it.taxAmount, lineTotal: it.lineTotal, serialUnits: it.serialUnits,
        sku: { variantName: it.sku.variantName, unit: it.sku.unit, product: { name: it.sku.product.name, partNumber: it.sku.product.partNumber, hsnCode: it.hsnCode ?? it.sku.product.hsnCode } },
      })),
      serviceTypes: types,
    };
  }
}
