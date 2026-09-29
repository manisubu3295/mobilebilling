import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { CreateCustomerProductDto, UpdateCustomerProductDto } from './dto/customer-product.dto';
import { PrismaClient } from '@prisma/client';
import { assignMissingCardNumbers, nextCardNo } from './card-numbers';

// Holds one-off visits for a tagged product — not an AMC (no service cycle).
const isVisitOnly = (w: { customerProductId: string | null; serviceFrequency: unknown }) =>
  !!w.customerProductId && !w.serviceFrequency;

// Empty string from a form means "no card number", not a duplicate "" value.
function normalizeCardNo<T extends { cardNo?: string | null }>(dto: T): T {
  if (dto.cardNo === undefined) return dto;
  return { ...dto, cardNo: dto.cardNo?.trim() || null };
}

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateCustomerDto, storeId: string) {
    const existing = await this.prisma.customer.findUnique({ where: { phone: dto.phone } });
    if (existing) throw new ConflictException('Customer with this phone already exists');

    const data = normalizeCardNo(dto);
    if (data.cardNo) {
      await this.assertCardNoFree(data.cardNo);
      return this.prisma.customer.create({ data });
    }
    // Every customer gets a card number: take the next free one. Two customers
    // saved at the same moment can pick the same number — the unique index
    // rejects the second, which then simply retries with the next number.
    for (let attempt = 0; ; attempt++) {
      const { cardNo } = await this.nextCardNo(storeId);
      try {
        return await this.prisma.customer.create({ data: { ...data, cardNo } });
      } catch (e: any) {
        if (e?.code !== 'P2002' || attempt >= 4 || !String(e?.meta?.target ?? '').includes('card_no')) throw e;
      }
    }
  }

  // Settings → "Assign card numbers" for customers who don't have one yet.
  async assignMissingCardNumbers(storeId: string) {
    return { assigned: await assignMissingCardNumbers(this.prisma as unknown as PrismaClient, storeId) };
  }

  private async assertCardNoFree(cardNo?: string | null, exceptId?: string) {
    if (!cardNo) return;
    const clash = await this.prisma.customer.findFirst({
      where: { cardNo, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    if (clash) throw new ConflictException(`Card no ${cardNo} is already given to ${clash.name}`);
  }

  // Suggested card number for a new customer / warranty card.
  async nextCardNo(storeId: string) {
    return { cardNo: await nextCardNo(this.prisma as unknown as PrismaClient, storeId) };
  }

  async findAll(search?: string, includeInactive?: boolean) {
    const where: any = {};
    if (!includeInactive) where.isActive = true;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
        { email: { contains: search, mode: 'insensitive' } },
        { cardNo: { equals: search.trim() } },
      ];
    }
    return this.prisma.customer.findMany({ where, orderBy: { name: 'asc' }, take: 20 });
  }

  async findOne(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        invoices: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: { id: true, invoiceNumber: true, totalAmount: true, status: true, createdAt: true },
        },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }

  async update(id: string, dto: Partial<CreateCustomerDto>) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('Customer not found');
    const data = normalizeCardNo(dto);
    await this.assertCardNoFree(data.cardNo, id);
    return this.prisma.customer.update({ where: { id }, data });
  }

  async toggleActive(id: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('Customer not found');
    return this.prisma.customer.update({ where: { id }, data: { isActive: !customer.isActive } });
  }

  // ── Products the customer already has (no bill here) ─────────────────────

  async addProduct(customerId: string, storeId: string, userId: string, dto: CreateCustomerProductDto) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    await this.assertProduct(storeId, dto.productId);
    return this.prisma.customerProduct.create({
      data: {
        storeId,
        customerId,
        productId: dto.productId,
        purchaseDate: dto.purchaseDate ? new Date(dto.purchaseDate) : new Date(),
        quantity: dto.quantity ?? 1,
        pricePaid: dto.pricePaid ?? null,
        serialNo: dto.serialNo?.trim() || null,
        notes: dto.notes?.trim() || null,
        createdById: userId,
      },
      include: { product: { select: { id: true, name: true, brand: true } } },
    });
  }

  async updateProduct(customerId: string, id: string, storeId: string, dto: UpdateCustomerProductDto) {
    const owned = await this.prisma.customerProduct.findFirst({
      where: { id, customerId, storeId },
      include: { _count: { select: { warranties: true } } },
    });
    if (!owned) throw new NotFoundException('Tagged product not found');
    if (dto.productId && dto.productId !== owned.productId) {
      // Its AMC / visits are for the product as recorded.
      if (owned._count.warranties > 0) throw new BadRequestException('This product already has service scheduled — the product can\'t be changed');
      await this.assertProduct(storeId, dto.productId);
    }
    return this.prisma.customerProduct.update({
      where: { id },
      data: {
        ...(dto.productId ? { productId: dto.productId } : {}),
        ...(dto.purchaseDate ? { purchaseDate: new Date(dto.purchaseDate) } : {}),
        ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
        ...(dto.pricePaid !== undefined ? { pricePaid: dto.pricePaid } : {}),
        ...(dto.serialNo !== undefined ? { serialNo: dto.serialNo.trim() || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
      },
      include: { product: { select: { id: true, name: true, brand: true } } },
    });
  }

  // Any AMC / visits already made for it stay, just no longer linked.
  async removeProduct(customerId: string, id: string, storeId: string) {
    const owned = await this.prisma.customerProduct.findFirst({ where: { id, customerId, storeId }, select: { id: true } });
    if (!owned) throw new NotFoundException('Tagged product not found');
    await this.prisma.customerProduct.delete({ where: { id } });
    return { ok: true };
  }

  private async assertProduct(storeId: string, productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, storeId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found');
  }

  // Everything about one customer for the Customer page: profile, business
  // summary (incl. profit/loss), next service visit, AMCs and a timeline.
  async history(id: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('Customer not found');

    const [invoices, quotations, warranties, owned] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { customerId: id },
        orderBy: { createdAt: 'desc' },
        include: {
          items: { include: { sku: { select: { costPrice: true, variantName: true, product: { select: { name: true } } } } } },
          technician: { select: { name: true } },
        },
      }),
      this.prisma.quotation.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.warranty.findMany({
        where: { customerId: id },
        orderBy: { startDate: 'desc' },
        include: {
          product: { select: { name: true } },
          serviceJobs: {
            orderBy: { dueDate: 'desc' },
            include: {
              assignedTo: { select: { name: true } },
              parts: { include: { sku: { select: { costPrice: true, product: { select: { name: true } } } } } },
              invoice: { select: { id: true, billNo: true, totalAmount: true } },
            },
          },
        },
      }),
      this.prisma.customerProduct.findMany({
        where: { customerId: id },
        orderBy: { purchaseDate: 'desc' },
        include: { product: { select: { id: true, name: true, brand: true } } },
      }),
    ]);

    const num = (v: unknown) => (v == null ? 0 : Number(v));
    const live = invoices.filter((i) => i.status !== 'CANCELLED');
    let revenue = 0; // bill value before GST, after discount
    let goodsCost = 0;
    let costEstimated = false;
    for (const inv of live) {
      revenue += num(inv.subtotal) - num(inv.discountAmount);
      for (const it of inv.items) {
        const qty = num(it.quantity) - num(it.returnedQty);
        if (it.costPrice == null) costEstimated = true;
        goodsCost += qty * num(it.costPrice ?? it.sku.costPrice);
      }
    }
    const jobs = warranties.flatMap((w) => w.serviceJobs.map((j) => ({ ...j, productName: w.product.name })));
    // Spares used on visits that were never billed (free warranty/AMC visits)
    // and technician expenses are costs the store carried for this customer.
    const freePartsCost = jobs
      .filter((j) => !j.invoiceId)
      .reduce((s, j) => s + j.parts.reduce((p, part) => p + num(part.quantity) * num(part.sku.costPrice), 0), 0);
    const staffExpenses = jobs.reduce((s, j) => s + num(j.staffExpenseAmount), 0);

    const sales = live.filter((i) => i.billType === 'SALES');
    const service = live.filter((i) => i.billType === 'SERVICE');
    const sum = (list: typeof live, key: 'totalAmount' | 'paidAmount') => list.reduce((s, i) => s + num(i[key]), 0);
    const round = (n: number) => Math.round(n * 100) / 100;

    const openStatuses = ['SCHEDULED', 'ASSIGNED', 'IN_PROGRESS'];
    const nextJob = jobs
      .filter((j) => openStatuses.includes(j.status))
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0] ?? null;

    const timeline = [
      ...invoices.map((i) => ({
        kind: i.billType === 'SERVICE' ? 'SERVICE_BILL' : 'SALES_BILL',
        date: i.createdAt,
        id: i.id,
        title: i.items.map((it) => it.description || it.sku.product.name).slice(0, 3).join(', ') + (i.items.length > 3 ? '…' : ''),
        billNo: i.billNo ?? i.invoiceNumber,
        gstApplied: i.gstApplied,
        amount: round(num(i.totalAmount)),
        due: round(Math.max(0, num(i.totalAmount) - num(i.paidAmount))),
        status: i.status,
        technician: i.technician?.name ?? null,
      })),
      ...quotations.map((q) => ({
        kind: 'QUOTATION', date: q.createdAt, id: q.id, title: q.quotationNumber,
        billNo: q.quotationNumber, amount: round(num(q.totalAmount)), status: q.status,
      })),
      ...jobs.filter((j) => j.status === 'COMPLETED').map((j) => ({
        kind: 'SERVICE_VISIT', date: j.closedAt ?? j.visitDate ?? j.dueDate, id: j.id,
        title: j.productName,
        feedback: j.customerFeedback, technician: j.assignedTo?.name ?? null,
        parts: j.parts.map((p) => `${p.sku.product.name} × ${num(p.quantity)}`),
        billNo: j.invoice?.billNo ?? null, billed: !!j.invoiceId,
      })),
      // A visit-only record (one-off visit for a tagged product) isn't an AMC;
      // its visits show on their own.
      ...warranties.filter((w) => !isVisitOnly(w)).map((w) => ({
        kind: 'AMC', date: w.createdAt, id: w.id, title: w.product.name, status: w.status,
      })),
      ...owned.map((p) => ({
        kind: 'OWNED_PRODUCT', date: p.purchaseDate, id: p.id,
        title: p.product.name + (num(p.quantity) !== 1 ? ` × ${num(p.quantity)}` : ''),
        ...(p.pricePaid != null ? { amount: round(num(p.pricePaid)) } : {}),
      })),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return {
      customer,
      summary: {
        totalBusiness: round(sum(live, 'totalAmount')),
        paid: round(sum(live, 'paidAmount')),
        outstanding: round(live.reduce((s, i) => s + Math.max(0, num(i.totalAmount) - num(i.paidAmount)), 0)),
        salesCount: sales.length,
        salesValue: round(sum(sales, 'totalAmount')),
        serviceCount: service.length,
        serviceValue: round(sum(service, 'totalAmount')),
        servicesDone: jobs.filter((j) => j.status === 'COMPLETED').length,
        revenueExGst: round(revenue),
        goodsCost: round(goodsCost),
        freePartsCost: round(freePartsCost),
        staffExpenses: round(staffExpenses),
        profit: round(revenue - goodsCost - freePartsCost - staffExpenses),
        costEstimated,
      },
      nextJob: nextJob && {
        id: nextJob.id, dueDate: nextJob.dueDate, status: nextJob.status,
        product: nextJob.productName, technician: nextJob.assignedTo?.name ?? null,
      },
      // Products the customer already had (tagged, no bill here) and the
      // service set up for each: its AMC, or its open one-off visits.
      ownedProducts: owned.map((p) => {
        const linked = warranties.filter((w) => w.customerProductId === p.id && w.status === 'ACTIVE');
        const amc = linked.find((w) => !isVisitOnly(w)) ?? null;
        const openVisits = linked
          .flatMap((w) => w.serviceJobs)
          .filter((j) => openStatuses.includes(j.status))
          .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
        return {
          id: p.id, productId: p.product.id, product: p.product.name, brand: p.product.brand,
          purchaseDate: p.purchaseDate, quantity: num(p.quantity),
          pricePaid: p.pricePaid == null ? null : round(num(p.pricePaid)),
          serialNo: p.serialNo, notes: p.notes,
          hasService: linked.length > 0,
          amc: amc && { id: amc.id, serviceFrequency: amc.serviceFrequency, frequencyMonths: amc.frequencyMonths },
          nextVisit: openVisits[0]
            ? { id: openVisits[0].id, dueDate: openVisits[0].dueDate, technician: openVisits[0].assignedTo?.name ?? null }
            : null,
        };
      }),
      warranties: warranties.map((w) => ({
        id: w.id, product: w.product.name, status: w.status, startDate: w.startDate,
        visitOnly: isVisitOnly(w),
        warrantyPeriodMonths: w.warrantyPeriodMonths, serviceFrequency: w.serviceFrequency, frequencyMonths: w.frequencyMonths,
        amcFrom: w.amcFrom, amcTo: w.amcTo, nextServiceDueAt: w.nextServiceDueAt,
        // Every visit on this AMC, newest first, for the service drill-downs.
        visits: w.serviceJobs.map((j) => ({
          id: j.id, status: j.status, dueDate: j.dueDate, visitDate: j.visitDate, closedAt: j.closedAt,
          isExtra: j.isExtra, serviceCategory: j.serviceCategory, technician: j.assignedTo?.name ?? null,
          feedback: j.customerFeedback, requestNote: j.requestNote,
          parts: j.parts.map((p) => `${p.sku.product.name} x ${num(p.quantity)}`),
          bill: j.invoice ? { id: j.invoice.id, billNo: j.invoice.billNo, total: round(num(j.invoice.totalAmount)) } : null,
        })),
      })),
      // What the customer bought (sales bills), line by line.
      itemsSold: sales.flatMap((inv) => inv.items.map((it) => ({
        invoiceId: inv.id, billNo: inv.billNo ?? inv.invoiceNumber, date: inv.createdAt,
        name: it.description || it.sku.product.name + (it.sku.variantName ? ` (${it.sku.variantName})` : ''),
        qty: num(it.quantity) - num(it.returnedQty),
        amount: round(num(it.lineTotal)),
      }))),
      // Bills with money still to collect, oldest first.
      dues: live
        .filter((i) => num(i.totalAmount) - num(i.paidAmount) > 0.005)
        .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
        .map((i) => ({
          invoiceId: i.id, billNo: i.billNo ?? i.invoiceNumber, billType: i.billType, date: i.createdAt,
          total: round(num(i.totalAmount)), paid: round(num(i.paidAmount)), due: round(num(i.totalAmount) - num(i.paidAmount)),
        })),
      timeline,
    };
  }
}
