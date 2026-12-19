import { Injectable, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AltPhoneDto, CreateCustomerDto } from './dto/create-customer.dto';
import { CreateCustomerProductDto, UpdateCustomerProductDto } from './dto/customer-product.dto';
import { PrismaClient } from '@prisma/client';
import { assignMissingCardNumbers, nextCardNo } from './card-numbers';

// Holds one-off visits for a tagged product — not an AMC (no service cycle).
// Staff technician's name, or a typed-in one marked (temp).
const techOf = (j: { assignedTo?: { name: string } | null; assignedToName?: string | null }) =>
  j.assignedTo?.name ?? (j.assignedToName ? `${j.assignedToName} (temp)` : null);

const isVisitOnly = (w: { customerProductId: string | null; serviceFrequency: unknown }) =>
  !!w.customerProductId && !w.serviceFrequency;

// Bills that count as the customer having bought the items on them.
const BOUGHT_ON = { billType: 'SALES' as const, status: { in: ['PAID' as const, 'PARTIALLY_PAID' as const] } };

const ALT_PHONES ={ orderBy: { sortOrder: 'asc' as const }, select: { id: true, phone: true, countryCode: true, label: true } };

// Empty string from a form means "no card number", not a duplicate "" value.
// Customers page order: numeric card numbers ascending (1, 2, … 10), then
// other card numbers, then customers with none; ties by name.
type Sortable = { name: string; cardNo: string | null };
const byName = (a: Sortable, b: Sortable) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
function byCardNo(a: Sortable, b: Sortable): number {
  const rank = (c: string | null) => (c == null || c === '' ? 2 : /^\d+$/.test(c) ? 0 : 1);
  const ra = rank(a.cardNo), rb = rank(b.cardNo);
  if (ra !== rb) return ra - rb;
  if (ra === 0) {
    const d = Number(a.cardNo) - Number(b.cardNo);
    if (d !== 0) return d;
  } else if (ra === 1) {
    const d = a.cardNo!.localeCompare(b.cardNo!, undefined, { numeric: true, sensitivity: 'base' });
    if (d !== 0) return d;
  }
  return byName(a, b);
}

function normalizeCardNo<T extends { cardNo?: string | null }>(dto: T): T {
  if (dto.cardNo === undefined) return dto;
  return { ...dto, cardNo: dto.cardNo?.trim() || null };
}

// Country calling code: digits only, 1-4 of them; India when not given.
export function cleanCountryCode(v: unknown): string {
  if (v === undefined || v === null || v === '') return '91';
  const s = String(v).trim();
  if (!/^\+?[0-9]{1,4}$/.test(s)) throw new BadRequestException('Country code must be 1 to 4 digits');
  return s.replace('+', '');
}

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateCustomerDto, storeId: string) {
    const { altPhones, ...rest } = dto;
    const alts = this.cleanAltPhones(altPhones, dto.phone);
    // A number belongs to one customer only — compared on digits, so the
    // same number typed differently (spaces, +91…) can't make a second
    // record for a customer who is already here (active or not).
    for (const p of [dto.phone, ...alts.map((a) => a.phone)]) {
      const owner = await this.findByPhone(p);
      if (owner) throw new ConflictException(`${p.trim()} is already the number of ${owner.name}${owner.isActive ? '' : ' (inactive)'}`);
    }

    const data = {
      ...normalizeCardNo(rest),
      countryCode: cleanCountryCode(dto.countryCode),
      phone: dto.phone.trim(),
      ...(alts.length ? { altPhones: { create: alts } } : {}),
    };
    if (data.cardNo) {
      await this.assertCardNoFree(data.cardNo);
      return this.prisma.customer.create({ data, include: { altPhones: ALT_PHONES } });
    }
    // Every customer gets a card number: take the next free one. Two customers
    // saved at the same moment can pick the same number — the unique index
    // rejects the second, which then simply retries with the next number.
    for (let attempt = 0; ; attempt++) {
      const { cardNo } = await this.nextCardNo(storeId);
      try {
        return await this.prisma.customer.create({ data: { ...data, cardNo }, include: { altPhones: ALT_PHONES } });
      } catch (e: any) {
        if (e?.code !== 'P2002' || attempt >= 4 || !String(e?.meta?.target ?? '').includes('card_no')) throw e;
      }
    }
  }

  // Alternate numbers: trimmed, blanks and repeats (and the main number) dropped.
  private cleanAltPhones(list: AltPhoneDto[] | undefined, mainPhone?: string) {
    const seen = new Set<string>(mainPhone ? [mainPhone.trim()] : []);
    const out: Array<{ phone: string; countryCode: string; label: string | null; sortOrder: number }> = [];
    for (const a of list ?? []) {
      const phone = typeof a?.phone === 'string' ? a.phone.trim() : '';
      if (!phone || seen.has(phone)) continue;
      // Checked here too: the edit endpoint's body isn't a validated DTO.
      if (!/^[0-9+\-\s]{7,15}$/.test(phone)) throw new BadRequestException(`Invalid alternate phone number "${phone}"`);
      seen.add(phone);
      out.push({ phone, countryCode: cleanCountryCode(a.countryCode), label: typeof a.label === 'string' ? a.label.trim().slice(0, 30) || null : null, sortOrder: out.length });
    }
    return out;
  }

  // The customer who already has this number (main or alternate, active or
  // not), compared on digits only — "98765 43210", "+91 9876543210" and
  // "9876543210" are the same number. Null when nobody has it.
  async findByPhone(phone: string) {
    const digits = String(phone ?? '').replace(/\D/g, '');
    if (digits.length < 7) return null;
    const key = digits.slice(-10);
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM customers WHERE right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = ${key}
      UNION
      SELECT customer_id AS id FROM customer_phones WHERE right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = ${key}
      LIMIT 1`;
    if (!rows.length) return null;
    return this.prisma.customer.findUnique({
      where: { id: rows[0].id },
      select: { id: true, name: true, phone: true, countryCode: true, cardNo: true, isActive: true, address: true, city: true },
    });
  }

  // A number — main or alternate — belongs to one customer only.
  private async assertPhonesFree(phones: string[], exceptCustomerId?: string) {
    if (!phones.length) return;
    const not = exceptCustomerId ? { id: { not: exceptCustomerId } } : {};
    const main = await this.prisma.customer.findFirst({ where: { phone: { in: phones }, ...not }, select: { name: true, phone: true } });
    if (main) throw new ConflictException(`${main.phone} is already the number of ${main.name}`);
    const alt = await this.prisma.customerPhone.findFirst({
      where: { phone: { in: phones }, ...(exceptCustomerId ? { customerId: { not: exceptCustomerId } } : {}) },
      select: { phone: true, customer: { select: { name: true } } },
    });
    if (alt) throw new ConflictException(`${alt.phone} is already a number of ${alt.customer.name}`);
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

  // withProducts: the customer list also shows (and searches) what each
  // customer bought — kept off for the billing customer search.
  // list: the Customers page — every match, a page at a time, sorted by card
  // number (or name); returns { items, total }. Without it (billing customer
  // search) only the first 20 by name come back, as a plain array.
  async findAll(
    search?: string,
    includeInactive?: boolean,
    withProducts?: boolean,
    list?: { sort: 'card' | 'name'; offset: number; limit: number },
  ) {
    const where: any = {};
    if (!includeInactive) where.isActive = true;
    if (search) {
      const productName = { name: { contains: search, mode: 'insensitive' } };
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
        { altPhones: { some: { phone: { contains: search } } } },
        { email: { contains: search, mode: 'insensitive' } },
        { cardNo: { equals: search.trim() } },
        ...(withProducts
          ? [
              { customerProducts: { some: { product: productName } } },
              { invoices: { some: { ...BOUGHT_ON, items: { some: { sku: { product: { ...productName, type: 'PHYSICAL' } } } } } } },
            ]
          : []),
      ];
    }
    if (list) {
      const all = await this.prisma.customer.findMany({ where, select: { id: true, name: true, cardNo: true } });
      all.sort(list.sort === 'name' ? byName : byCardNo);
      const pageIds = all.slice(list.offset, list.offset + list.limit).map((c) => c.id);
      const rows = await this.prisma.customer.findMany({ where: { id: { in: pageIds } }, include: { altPhones: ALT_PHONES } });
      const pos = new Map(pageIds.map((id, i) => [id, i]));
      rows.sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
      return { items: withProducts ? await this.withBoughtProducts(rows) : rows, total: all.length };
    }
    const customers = await this.prisma.customer.findMany({ where, orderBy: { name: 'asc' }, take: 20, include: { altPhones: ALT_PHONES } });
    return withProducts ? this.withBoughtProducts(customers) : customers;
  }

  // Adds `products`: what each customer bought (billed or tagged), newest first.
  private async withBoughtProducts<T extends { id: string }>(customers: T[]): Promise<Array<T & { products: string[] }>> {
    if (!customers.length) return [];
    const ids = customers.map((c) => c.id);
    const [billed, tagged] = await Promise.all([
      this.prisma.invoiceItem.findMany({
        where: { invoice: { customerId: { in: ids }, ...BOUGHT_ON }, sku: { product: { type: 'PHYSICAL' } } },
        select: {
          quantity: true,
          returnedQty: true,
          invoice: { select: { customerId: true, createdAt: true } },
          sku: { select: { product: { select: { name: true } } } },
        },
      }),
      this.prisma.customerProduct.findMany({
        where: { customerId: { in: ids } },
        select: { customerId: true, purchaseDate: true, product: { select: { name: true } } },
      }),
    ]);
    // Newest purchase first, each product once; fully returned lines dropped.
    const bought = [
      ...billed
        .filter((i) => i.returnedQty.lessThan(i.quantity))
        .map((i) => ({ customerId: i.invoice.customerId!, at: i.invoice.createdAt, name: i.sku.product.name })),
      ...tagged.map((t) => ({ customerId: t.customerId, at: t.purchaseDate, name: t.product.name })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());
    const products = new Map<string, string[]>();
    for (const p of bought) {
      const list = products.get(p.customerId) ?? [];
      if (!list.includes(p.name)) list.push(p.name);
      products.set(p.customerId, list);
    }
    return customers.map((c) => ({ ...c, products: products.get(c.id) ?? [] }));
  }

  async findOne(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        altPhones: ALT_PHONES,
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
    const { altPhones, ...rest } = dto;
    const data = normalizeCardNo(rest);
    if (data.phone !== undefined) data.phone = data.phone.trim();
    if (data.countryCode !== undefined) data.countryCode = cleanCountryCode(data.countryCode);
    const mainPhone = data.phone ?? customer.phone;
    const alts = altPhones !== undefined ? this.cleanAltPhones(altPhones, mainPhone) : null;
    await this.assertPhonesFree([...(data.phone && data.phone !== customer.phone ? [data.phone] : []), ...(alts ?? []).map((a) => a.phone)], id);
    await this.assertCardNoFree(data.cardNo, id);
    return this.prisma.$transaction(async (tx) => {
      if (alts) {
        await tx.customerPhone.deleteMany({ where: { customerId: id } });
        if (alts.length) await tx.customerPhone.createMany({ data: alts.map((a) => ({ ...a, customerId: id })) });
      } else if (data.phone && data.phone !== customer.phone) {
        // The new main number may have been one of the alternates.
        await tx.customerPhone.deleteMany({ where: { customerId: id, phone: data.phone } });
      }
      return tx.customer.update({ where: { id }, data, include: { altPhones: ALT_PHONES } });
    });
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

  private async assertProduct(storeId: string, productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, storeId }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found');
  }

  // Everything about one customer for the Customer page: profile, business
  // summary (incl. profit/loss), next service visit, AMCs and a timeline.
  async history(id: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id }, include: { altPhones: ALT_PHONES } });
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
              assignedTo: { select: { id: true, name: true } },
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
        technician: i.technician?.name ?? (i.technicianName ? `${i.technicianName} (temp)` : null),
      })),
      ...quotations.map((q) => ({
        kind: 'QUOTATION', date: q.createdAt, id: q.id, title: q.quotationNumber,
        billNo: q.quotationNumber, amount: round(num(q.totalAmount)), status: q.status,
      })),
      ...jobs.filter((j) => j.status === 'COMPLETED').map((j) => ({
        kind: 'SERVICE_VISIT', date: j.closedAt ?? j.visitDate ?? j.dueDate, id: j.id,
        title: j.productName,
        feedback: j.customerFeedback, technician: techOf(j),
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
        product: nextJob.productName, technician: techOf(nextJob),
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
            ? { id: openVisits[0].id, dueDate: openVisits[0].dueDate, technician: techOf(openVisits[0]) }
            : null,
        };
      }),
      warranties: warranties.map((w) => ({
        id: w.id, product: w.product.name, productId: w.productId, status: w.status, startDate: w.startDate,
        visitOnly: isVisitOnly(w), notes: w.notes,
        warrantyPeriodMonths: w.warrantyPeriodMonths, serviceFrequency: w.serviceFrequency, frequencyMonths: w.frequencyMonths,
        amcFrom: w.amcFrom, amcTo: w.amcTo, nextServiceDueAt: w.nextServiceDueAt,
        // Every visit on this AMC, newest first, for the service drill-downs.
        visits: w.serviceJobs.map((j) => ({
          id: j.id, status: j.status, dueDate: j.dueDate, visitDate: j.visitDate, closedAt: j.closedAt,
          isExtra: j.isExtra, serviceCategory: j.serviceCategory, technician: techOf(j),
          feedback: j.customerFeedback, requestNote: j.requestNote,
          parts: j.parts.map((p) => `${p.sku.product.name} x ${num(p.quantity)}`),
          bill: j.invoice ? { id: j.invoice.id, billNo: j.invoice.billNo, total: round(num(j.invoice.totalAmount)) } : null,
          // Raw fields for the visit editor on the customer page.
          assignedTo: j.assignedTo, assignedToName: j.assignedToName, customerFeedback: j.customerFeedback,
          customerChargeAmount: j.customerChargeAmount?.toString() ?? null, customerChargeNotes: j.customerChargeNotes,
          staffExpenseAmount: j.staffExpenseAmount?.toString() ?? null, staffExpenseNotes: j.staffExpenseNotes, invoiceId: j.invoiceId,
        })),
      })),
      // What the customer bought (sales bills), line by line.
      itemsSold: sales.flatMap((inv) => inv.items.map((it) => ({
        invoiceId: inv.id, billNo: inv.billNo ?? inv.invoiceNumber, date: inv.createdAt,
        name: it.description || it.sku.product.name + (it.sku.variantName ? ` (${it.sku.variantName})` : ''),
        qty: num(it.quantity) - num(it.returnedQty),
        amount: round(num(it.lineTotal)),
        note: it.note,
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
