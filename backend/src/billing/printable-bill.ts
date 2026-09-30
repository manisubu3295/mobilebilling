import { PrismaClient } from '@prisma/client';

// A bill as printed — for the customer's public bill page and the WhatsApp
// message. Only what the printed bill shows: no internal ids, costs or staff
// details. Null when the bill doesn't exist (e.g. deleted).
export async function printableBill(db: PrismaClient, invoiceId: string) {
    const inv = await db.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        items: { include: { sku: { include: { product: true } }, serialUnits: { select: { serialNumber: true, batchNumber: true } } } },
        payments: { select: { mode: true, amount: true, reference: true } },
        customer: {
          select: {
            name: true, phone: true, countryCode: true, address: true, city: true, landmark: true, gstin: true, cardNo: true,
            altPhones: { orderBy: { sortOrder: 'asc' }, select: { phone: true, countryCode: true, label: true } },
          },
        },
        store: true,
        technician: { select: { name: true } },
      },
    });
    if (!inv) return null;
    const types = await db.serviceType.findMany({ where: { storeId: inv.storeId }, select: { key: true, name: true, sortOrder: true, isActive: true } });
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
