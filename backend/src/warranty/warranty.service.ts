import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { ApproveWarrantyDto } from './dto/approve-warranty.dto';
import { UpdateWarrantyDto } from './dto/update-warranty.dto';
import { UpdateServiceJobDto } from './dto/update-service-job.dto';
import { BillServiceJobDto } from './dto/bill-service-job.dto';
import { AddServiceJobPartDto } from './dto/add-service-job-part.dto';
import { CreateProductVisitDto, CreateStandaloneWarrantyDto } from './dto/create-standalone-warranty.dto';
import {
  AdminCreateServiceJobDto, AdminUpdateServiceJobDto, ApproveServiceRequestDto, CreateServiceRequestDto, RejectServiceRequestDto,
} from './dto/service-admin.dto';
import { UpdateWarrantyCardDto } from './dto/warranty-card.dto';
import { Role, ServiceFrequency, ServiceJobStatus, WarrantyStatus, AuditAction, InvoiceStatus, ProductType, NotificationType, BillType, BillSeries, StockMovementType } from '@prisma/client';
import { assignBillNo, nextInvoiceNumber } from '../billing/bill-numbers';
import { resolveTerms } from '../billing/bill-terms';
import { assertServiceType } from '../service-types/service-types';
import { recordMovement } from '../inventory/stock-movements';
import { assignMissingCardNumbers } from '../customers/card-numbers';
import { Prisma, PrismaClient } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

const ADMIN_ROLES: Role[] = [Role.SUPER_ADMIN, Role.STORE_MANAGER];

export function frequencyMonths(frequency: ServiceFrequency, customMonths?: number | null): number {
  if (frequency === ServiceFrequency.CUSTOM) return customMonths && customMonths > 0 ? customMonths : 3;
  return frequency === ServiceFrequency.MONTHLY ? 1 :
    frequency === ServiceFrequency.QUARTERLY ? 3 :
    frequency === ServiceFrequency.HALF_YEARLY ? 6 : 12;
}

function addFrequency(date: Date, frequency: ServiceFrequency, customMonths?: number | null): Date {
  const next = new Date(date);
  next.setMonth(next.getMonth() + frequencyMonths(frequency, customMonths));
  return next;
}

// A visit goes to a staff technician (a user) or a typed-in name (temporary
// technician, not a user) — never both. Empty = not assigned.
function assignment(assignedToId?: string | null, assignedToName?: string | null) {
  const name = assignedToName?.trim();
  if (assignedToId) return { assignedToId, assignedToName: null, assignedAt: new Date(), status: ServiceJobStatus.ASSIGNED };
  if (name) return { assignedToId: null, assignedToName: name, assignedAt: new Date(), status: ServiceJobStatus.ASSIGNED };
  return null;
}

const OPEN_JOB_STATUSES = [ServiceJobStatus.SCHEDULED, ServiceJobStatus.ASSIGNED, ServiceJobStatus.IN_PROGRESS];

const round2 = (n: number) => Math.round(n * 100) / 100;
// Due dates are calendar days: a visit is on time / not yet overdue until the
// end of its due day.
const endOfDay = (d: Date) => new Date(d.getTime() + 24 * 60 * 60 * 1000 - 1);

// Everything the report drill-downs show about one visit.
const SERVICE_REPORT_JOB_SELECT = {
  id: true, assignedToId: true, assignedToName: true, status: true, dueDate: true, visitDate: true, closedAt: true,
  isExtra: true, serviceCategory: true, requestNote: true, customerFeedback: true, staffExpenseAmount: true,
  warranty: {
    select: {
      id: true, serviceFrequency: true, frequencyMonths: true,
      customer: { select: { id: true, name: true, phone: true, countryCode: true, cardNo: true, address: true, city: true, landmark: true, altPhones: { select: { phone: true, countryCode: true, label: true }, orderBy: { sortOrder: 'asc' as const } } } },
      product: { select: { name: true } },
    },
  },
  parts: { select: { quantity: true, sku: { select: { product: { select: { name: true } } } } } },
  invoice: { select: { id: true, billNo: true, invoiceNumber: true, totalAmount: true, paidAmount: true } },
} as const;

type ReportJobRow = Prisma.ServiceJobGetPayload<{ select: typeof SERVICE_REPORT_JOB_SELECT }>;

function reportJob(j: ReportJobRow) {
  return {
    id: j.id,
    assignedToId: j.assignedToId,
    assignedToName: j.assignedToName,
    status: j.status,
    dueDate: j.dueDate,
    visitDate: j.visitDate,
    closedAt: j.closedAt,
    isExtra: j.isExtra,
    serviceCategory: j.serviceCategory,
    requestNote: j.requestNote,
    feedback: j.customerFeedback,
    expense: Number(j.staffExpenseAmount ?? 0),
    warrantyId: j.warranty.id,
    product: j.warranty.product.name,
    serviceFrequency: j.warranty.serviceFrequency,
    frequencyMonths: j.warranty.frequencyMonths,
    customer: j.warranty.customer,
    parts: j.parts.map((p) => `${p.sku.product.name} x ${Number(p.quantity)}`),
    bill: j.invoice
      ? {
          id: j.invoice.id,
          billNo: j.invoice.billNo ?? j.invoice.invoiceNumber,
          total: round2(Number(j.invoice.totalAmount)),
          due: round2(Math.max(0, Number(j.invoice.totalAmount) - Number(j.invoice.paidAmount))),
        }
      : null,
  };
}

const warrantyInclude = {
  customer: { select: { id: true, name: true, phone: true, countryCode: true, address: true, cardNo: true, altPhones: { select: { phone: true, countryCode: true, label: true }, orderBy: { sortOrder: 'asc' as const } } } },
  // Always present — the reliable source for "what product is this AMC for",
  // whether or not the warranty came from an actual sale in this system.
  product: { select: { id: true, name: true, brand: true } },
  // Only set when the warranty originated from a real sale here. Kept purely
  // for its serial number (which specific unit) — a standalone/imported AMC
  // has none.
  invoiceItem: {
    include: {
      serialUnits: { select: { serialNumber: true }, take: 1 },
    },
  },
  approvedBy: { select: { id: true, name: true } },
};

const serviceJobInclude = {
  warranty: { include: warrantyInclude },
  assignedTo: { select: { id: true, name: true } },
  remindedBy: { select: { id: true, name: true } },
  requestedBy: { select: { id: true, name: true } },
  invoice: { select: { id: true, invoiceNumber: true, billNo: true, totalAmount: true } },
  parts: {
    include: { sku: { include: { product: { select: { name: true } } } } },
    orderBy: { createdAt: 'asc' as const },
  },
};


@Injectable()
export class WarrantyService {
  constructor(
    private prisma: PrismaService,
    private billingService: BillingService,
  ) {}

  // withJobs: the merged Service screen shows every AMC with its visits.
  listWarranties(storeId: string, status?: WarrantyStatus, withJobs = false) {
    return this.prisma.warranty.findMany({
      where: { storeId, ...(status ? { status } : {}) },
      include: {
        ...warrantyInclude,
        ...(withJobs
          ? {
              // Only what the Service screen and its visit editor read —
              // with every visit of every AMC, trimming ids / timestamps
              // matters for response size and time.
              serviceJobs: {
                orderBy: { dueDate: 'desc' as const },
                select: {
                  id: true, status: true, dueDate: true, visitDate: true, closedAt: true,
                  isExtra: true, serviceCategory: true, customerFeedback: true,
                  customerChargeAmount: true, customerChargeNotes: true,
                  staffExpenseAmount: true, staffExpenseNotes: true,
                  requestNote: true, reviewNote: true, remindedAt: true, invoiceId: true, assignedToName: true,
                  assignedTo: { select: { id: true, name: true } },
                  requestedBy: { select: { id: true, name: true } },
                  invoice: { select: { id: true, billNo: true, invoiceNumber: true, totalAmount: true } },
                  parts: { select: { id: true, quantity: true, sku: { select: { product: { select: { name: true } } } } } },
                },
              },
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approveWarranty(id: string, storeId: string, dto: ApproveWarrantyDto, approverId: string) {
    const warranty = await this.prisma.warranty.findFirst({ where: { id, storeId } });
    if (!warranty) throw new NotFoundException('Warranty claim not found');
    if (warranty.status !== WarrantyStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only a pending warranty claim can be approved');
    }

    const firstDueDate = addFrequency(warranty.startDate, dto.serviceFrequency, dto.frequencyMonths);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.warranty.update({
        where: { id },
        data: {
          status: WarrantyStatus.ACTIVE,
          warrantyPeriodMonths: dto.warrantyPeriodMonths,
          serviceFrequency: dto.serviceFrequency,
          frequencyMonths: dto.serviceFrequency === ServiceFrequency.CUSTOM ? dto.frequencyMonths ?? 3 : null,
          approvedById: approverId,
          approvedAt: new Date(),
          nextServiceDueAt: firstDueDate,
        },
      });
      await tx.serviceJob.create({
        data: { warrantyId: id, storeId, dueDate: firstDueDate },
      });
      return updated;
    });
  }

  async cancelWarranty(id: string, storeId: string) {
    const warranty = await this.prisma.warranty.findFirst({ where: { id, storeId } });
    if (!warranty) throw new NotFoundException('Warranty claim not found');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.warranty.update({ where: { id }, data: { status: WarrantyStatus.CANCELLED } });
      // Cancelling an active AMC also stops any visit still scheduled under
      // it — an already-billed job (has an invoiceId) is left alone, same
      // rule cancelServiceJob itself enforces.
      await tx.serviceJob.updateMany({
        where: { warrantyId: id, status: { notIn: [ServiceJobStatus.COMPLETED, ServiceJobStatus.CANCELLED] }, invoiceId: null },
        data: { status: ServiceJobStatus.CANCELLED },
      });
      return updated;
    });
  }

  // Admin edit of an AMC: product, dates, period, frequency (incl. custom
  // every-N-months), AMC period, notes. With recalcNextDue the next open
  // regular visit moves to match the new schedule (counted from the last
  // completed regular visit, or from the start date if none yet).
  async updateWarranty(id: string, storeId: string, dto: UpdateWarrantyDto) {
    const warranty = await this.prisma.warranty.findFirst({ where: { id, storeId } });
    if (!warranty) throw new NotFoundException('Warranty not found');

    if (dto.productId && dto.productId !== warranty.productId) {
      const product = await this.prisma.product.findFirst({ where: { id: dto.productId, storeId } });
      if (!product) throw new NotFoundException('Product not found');
    }
    const serviceFrequency = dto.serviceFrequency ?? warranty.serviceFrequency;
    const customMonths = serviceFrequency === ServiceFrequency.CUSTOM
      ? dto.frequencyMonths ?? warranty.frequencyMonths ?? 3
      : null;
    const date = (v?: string | null) => (v === undefined ? undefined : v ? new Date(v) : null);
    const startDate = dto.startDate ? new Date(dto.startDate) : warranty.startDate;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.warranty.update({
        where: { id },
        data: {
          ...(dto.productId ? { productId: dto.productId } : {}),
          ...(dto.startDate ? { startDate } : {}),
          ...(dto.warrantyPeriodMonths !== undefined ? { warrantyPeriodMonths: dto.warrantyPeriodMonths } : {}),
          ...(dto.serviceFrequency !== undefined ? { serviceFrequency } : {}),
          frequencyMonths: customMonths,
          amcFrom: date(dto.amcFrom),
          amcTo: date(dto.amcTo),
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        },
        include: warrantyInclude,
      });

      if (dto.recalcNextDue && serviceFrequency) {
        const lastDone = await tx.serviceJob.findFirst({
          where: { warrantyId: id, status: ServiceJobStatus.COMPLETED, isExtra: false },
          orderBy: { closedAt: 'desc' },
        });
        const nextDue = addFrequency(lastDone?.closedAt ?? startDate, serviceFrequency, customMonths);
        const open = await tx.serviceJob.findFirst({
          where: { warrantyId: id, status: { in: OPEN_JOB_STATUSES }, isExtra: false },
          orderBy: { dueDate: 'asc' },
        });
        if (open) await tx.serviceJob.update({ where: { id: open.id }, data: { dueDate: nextDue } });
        await tx.warranty.update({ where: { id }, data: { nextServiceDueAt: nextDue } });
      }
      return updated;
    });
  }

  // Undoes a mistaken cancel. A warranty that had already been approved
  // (approvedAt set) goes straight back to ACTIVE, picking up its recurring
  // visits again; one that was cancelled while still PENDING_APPROVAL (a
  // rejected claim) goes back into the approval queue instead, since it was
  // never actually active.
  // Everything the printed warranty card needs: full customer, product, store
  // (name, address, phones, card terms) and the card's own fields.
  async getWarrantyCard(id: string, storeId: string) {
    const warranty = await this.prisma.warranty.findFirst({
      where: { id, storeId },
      include: {
        customer: true,
        product: { select: { id: true, name: true, brand: true } },
        store: true,
        invoiceItem: { include: { serialUnits: { select: { serialNumber: true }, take: 1 } } },
      },
    });
    if (!warranty) throw new NotFoundException('Warranty not found');
    return warranty;
  }

  async updateWarrantyCard(id: string, storeId: string, dto: UpdateWarrantyCardDto) {
    const warranty = await this.prisma.warranty.findFirst({ where: { id, storeId } });
    if (!warranty) throw new NotFoundException('Warranty not found');

    const text = (v?: string) => (v === undefined ? undefined : v.trim() || null);
    const date = (v?: string | null) => (v === undefined ? undefined : v ? new Date(v) : null);

    const cardNo = text(dto.cardNo);
    if (cardNo) {
      const clash = await this.prisma.customer.findFirst({
        where: { cardNo, id: { not: warranty.customerId } },
        select: { name: true },
      });
      if (clash) throw new BadRequestException(`Card no ${cardNo} is already given to ${clash.name}`);
    }

    await this.prisma.$transaction([
      this.prisma.customer.update({
        where: { id: warranty.customerId },
        data: { cardNo, address: text(dto.address), city: text(dto.city), landmark: text(dto.landmark) },
      }),
      this.prisma.warranty.update({
        where: { id },
        data: {
          cardDate: date(dto.cardDate),
          tds: text(dto.tds),
          hardness: text(dto.hardness),
          iron: text(dto.iron),
          otherImpurities: text(dto.otherImpurities),
          brand: text(dto.brand),
          model: text(dto.model),
          pump: text(dto.pump),
          membrane: text(dto.membrane),
          power: text(dto.power),
          vessel: text(dto.vessel),
          valve: text(dto.valve),
          media: text(dto.media),
          soldBy: text(dto.soldBy),
          installedBy: text(dto.installedBy),
          amcFrom: date(dto.amcFrom),
          amcTo: date(dto.amcTo),
        },
      }),
    ]);
    return this.getWarrantyCard(id, storeId);
  }

  async reactivateWarranty(id: string, storeId: string) {
    const warranty = await this.prisma.warranty.findFirst({ where: { id, storeId } });
    if (!warranty) throw new NotFoundException('Warranty not found');
    if (warranty.status !== WarrantyStatus.CANCELLED) {
      throw new BadRequestException('Only a cancelled AMC can be reactivated');
    }

    if (!warranty.approvedAt || !warranty.serviceFrequency) {
      return this.prisma.warranty.update({
        where: { id },
        data: { status: WarrantyStatus.PENDING_APPROVAL },
        include: warrantyInclude,
      });
    }

    const now = new Date();
    const nextDueDate = !warranty.nextServiceDueAt || warranty.nextServiceDueAt < now
      ? addFrequency(now, warranty.serviceFrequency, warranty.frequencyMonths)
      : warranty.nextServiceDueAt;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.warranty.update({
        where: { id },
        data: { status: WarrantyStatus.ACTIVE, nextServiceDueAt: nextDueDate },
        include: warrantyInclude,
      });

      const openJob = await tx.serviceJob.findFirst({
        where: { warrantyId: id, status: { notIn: [ServiceJobStatus.COMPLETED, ServiceJobStatus.CANCELLED] } },
      });
      if (!openJob) {
        await tx.serviceJob.create({ data: { warrantyId: id, storeId, dueDate: nextDueDate } });
      }

      return updated;
    });
  }

  // Registers an AMC directly (no sale involved) — already ACTIVE, not
  // PENDING_APPROVAL, since there's no claim to review here; the admin is
  // deliberately adding it. Mirrors approveWarranty's ACTIVE + first-job
  // creation, just without an originating invoice item.
  async createStandaloneWarranty(storeId: string, userId: string, dto: CreateStandaloneWarrantyDto) {
    const customer = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
    if (!customer) throw new NotFoundException('Customer not found');

    const product = await this.prisma.product.findFirst({ where: { id: dto.productId, storeId } });
    if (!product) throw new NotFoundException('Product not found');

    // From a product tagged on the customer: any product may go on an AMC,
    // and a visit-only record already made for it becomes the AMC.
    let visitOnlyId: string | null = null;
    if (dto.customerProductId) {
      const owned = await this._customerProduct(storeId, dto.customerProductId);
      if (owned.customerId !== dto.customerId || owned.productId !== dto.productId) {
        throw new BadRequestException('That product is not tagged on this customer');
      }
      const existing = await this.prisma.warranty.findFirst({
        where: { customerProductId: owned.id, status: WarrantyStatus.ACTIVE },
      });
      if (existing?.serviceFrequency) throw new BadRequestException('This product already has an active AMC');
      visitOnlyId = existing?.id ?? null;
    } else if (!product.requiresService) {
      throw new BadRequestException(`"${product.name}" isn't set up for service tracking — enable "Requires service tracking" on it from Inventory first`);
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : new Date();
    const serviceFrequency = dto.serviceFrequency ?? ServiceFrequency.QUARTERLY;
    const warrantyPeriodMonths = dto.warrantyPeriodMonths ?? 12;
    const customMonths = serviceFrequency === ServiceFrequency.CUSTOM ? dto.frequencyMonths ?? 3 : null;
    const firstDueDate = dto.nextServiceDate ? new Date(dto.nextServiceDate) : addFrequency(startDate, serviceFrequency, customMonths);

    return this.prisma.$transaction(async (tx) => {
      if (visitOnlyId) {
        const warranty = await tx.warranty.update({
          where: { id: visitOnlyId },
          data: { warrantyPeriodMonths, serviceFrequency, frequencyMonths: customMonths, startDate, nextServiceDueAt: firstDueDate },
          include: warrantyInclude,
        });
        await tx.serviceJob.create({ data: { warrantyId: warranty.id, storeId, dueDate: firstDueDate } });
        return warranty;
      }
      const warranty = await tx.warranty.create({
        data: {
          storeId,
          customerId: dto.customerId,
          productId: dto.productId,
          customerProductId: dto.customerProductId ?? null,
          status: WarrantyStatus.ACTIVE,
          warrantyPeriodMonths,
          serviceFrequency,
          frequencyMonths: customMonths,
          approvedById: userId,
          approvedAt: new Date(),
          startDate,
          nextServiceDueAt: firstDueDate,
        },
        include: warrantyInclude,
      });
      await tx.serviceJob.create({ data: { warrantyId: warranty.id, storeId, dueDate: firstDueDate } });
      return warranty;
    });
  }

  private async _customerProduct(storeId: string, id: string) {
    const owned = await this.prisma.customerProduct.findFirst({ where: { id, storeId } });
    if (!owned) throw new NotFoundException('Tagged product not found');
    return owned;
  }

  // One service appointment for a tagged product. Visits hang off a warranty
  // record, so the product gets a visit-only one (no frequency, no warranty
  // period) the first time — or reuses its AMC if it has one. The visit is an
  // extra, so closing it never books a follow-up.
  async createProductVisit(storeId: string, userId: string, dto: CreateProductVisitDto) {
    const owned = await this._customerProduct(storeId, dto.customerProductId);
    if (dto.assignedToId) await this._assertTechnician(storeId, dto.assignedToId);
    await assertServiceType(this.prisma, storeId, dto.serviceCategory);

    const job = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.warranty.findFirst({
        where: { customerProductId: owned.id, status: WarrantyStatus.ACTIVE },
        select: { id: true },
      });
      const warrantyId = existing?.id ?? (await tx.warranty.create({
        data: {
          storeId,
          customerId: owned.customerId,
          productId: owned.productId,
          customerProductId: owned.id,
          status: WarrantyStatus.ACTIVE,
          approvedById: userId,
          approvedAt: new Date(),
          startDate: owned.purchaseDate,
        },
        select: { id: true },
      })).id;
      return tx.serviceJob.create({
        data: {
          warrantyId,
          storeId,
          dueDate: new Date(dto.dueDate),
          isExtra: true,
          serviceCategory: dto.serviceCategory || null,
          ...(assignment(dto.assignedToId, dto.assignedToName) ?? {}),
        },
        include: serviceJobInclude,
      });
    });
    if (dto.assignedToId) await this._notifyAssigned(this.prisma, job);
    return job;
  }

  // Bulk version of createStandaloneWarranty for onboarding an existing
  // customer base in one go — finds-or-creates each customer by phone
  // (most rows are customers who've never been in this system before), but
  // requires the product to already exist in the catalog with service
  // tracking enabled, so it never silently invents a product record.
  async importWarranties(
    rows: Array<{
      customerName: string;
      phone: string;
      email?: string;
      address?: string;
      productName: string;
      startDate?: string;
      warrantyPeriodMonths?: number;
      serviceFrequency?: string;
    }>,
    userId: string,
    storeId: string,
  ) {
    const created: string[] = [];
    const errors: { row: number; reason: string }[] = [];

    const products = await this.prisma.product.findMany({ where: { storeId, requiresService: true } });
    const productByName = new Map(products.map((p) => [p.name.trim().toLowerCase(), p]));

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        if (!row.customerName?.trim()) throw new Error('Customer Name is required');
        if (!row.phone?.trim()) throw new Error('Phone is required');
        if (!row.productName?.trim()) throw new Error('Product Name is required');

        const product = productByName.get(row.productName.trim().toLowerCase());
        if (!product) {
          throw new Error(`Product "${row.productName}" not found — add it in Inventory first with "Requires service tracking" enabled`);
        }

        const frequency = (row.serviceFrequency?.trim().toUpperCase() || 'QUARTERLY') as ServiceFrequency;
        if (!Object.values(ServiceFrequency).includes(frequency)) {
          throw new Error(`Invalid Service Frequency "${row.serviceFrequency}" — use MONTHLY, QUARTERLY, HALF_YEARLY, or YEARLY`);
        }

        const startDate = row.startDate ? new Date(row.startDate) : new Date();
        if (isNaN(startDate.getTime())) throw new Error(`Invalid Purchase Date "${row.startDate}"`);

        const warrantyPeriodMonths = Number(row.warrantyPeriodMonths) || 12;
        const firstDueDate = addFrequency(startDate, frequency);

        await this.prisma.$transaction(async (tx) => {
          let customer = await tx.customer.findUnique({ where: { phone: row.phone.trim() } });
          if (!customer) {
            customer = await tx.customer.create({
              data: {
                name: row.customerName.trim(),
                phone: row.phone.trim(),
                email: row.email?.trim() || null,
                address: row.address?.trim() || null,
              },
            });
          }

          const warranty = await tx.warranty.create({
            data: {
              storeId,
              customerId: customer.id,
              productId: product.id,
              status: WarrantyStatus.ACTIVE,
              warrantyPeriodMonths,
              serviceFrequency: frequency,
              approvedById: userId,
              approvedAt: new Date(),
              startDate,
              nextServiceDueAt: firstDueDate,
            },
          });
          await tx.serviceJob.create({ data: { warrantyId: warranty.id, storeId, dueDate: firstDueDate } });
        });

        created.push(row.customerName);
      } catch (err: any) {
        errors.push({ row: i + 2, reason: err.message });
      }
    }

    // Imported customers get card numbers like any other new customer.
    if (created.length > 0) await assignMissingCardNumbers(this.prisma as unknown as PrismaClient, storeId);
    return { created: created.length, errors };
  }

  listServiceJobs(storeId: string, opts: { status?: ServiceJobStatus; assignedToId?: string } = {}) {
    return this.prisma.serviceJob.findMany({
      where: { storeId, ...(opts.status ? { status: opts.status } : {}), ...(opts.assignedToId ? { assignedToId: opts.assignedToId } : {}) },
      include: serviceJobInclude,
      orderBy: { dueDate: 'asc' },
    });
  }

  // Every open visit, plus finished ones in the history window the screen is
  // showing (by visit / close date). Without a window: everything, as before.
  myServiceJobs(storeId: string, userId: string, history?: { from?: string; to?: string }) {
    const from = history?.from ? new Date(history.from + 'T00:00:00+05:30') : null;
    const to = history?.to ? new Date(history.to + 'T23:59:59+05:30') : null;
    const windowed = from || to;
    const range = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    return this.prisma.serviceJob.findMany({
      where: {
        storeId,
        assignedToId: userId,
        ...(windowed
          ? {
              OR: [
                { status: { notIn: [ServiceJobStatus.COMPLETED, ServiceJobStatus.CANCELLED] } },
                { status: { in: [ServiceJobStatus.COMPLETED, ServiceJobStatus.CANCELLED] }, closedAt: range },
                { status: { in: [ServiceJobStatus.COMPLETED, ServiceJobStatus.CANCELLED] }, closedAt: null, dueDate: range },
              ],
            }
          : {}),
      },
      include: serviceJobInclude,
      orderBy: { dueDate: 'asc' },
    });
  }

  async createServiceJob(storeId: string, dto: AdminCreateServiceJobDto) {
    const warranty = await this.prisma.warranty.findFirst({
      where: { id: dto.warrantyId, storeId, status: WarrantyStatus.ACTIVE },
    });
    if (!warranty) throw new NotFoundException('Active warranty not found');
    if (dto.assignedToId) await this._assertTechnician(storeId, dto.assignedToId);
    await assertServiceType(this.prisma, storeId, dto.serviceCategory);

    const job = await this.prisma.serviceJob.create({
      data: {
        warrantyId: dto.warrantyId,
        storeId,
        dueDate: new Date(dto.dueDate),
        isExtra: dto.isExtra ?? true,
        serviceCategory: dto.serviceCategory || null,
        ...(assignment(dto.assignedToId, dto.assignedToName) ?? {}),
      },
      include: serviceJobInclude,
    });
    if (dto.assignedToId) await this._notifyAssigned(this.prisma, job);
    return job;
  }

  private async _assertTechnician(storeId: string, userId: string) {
    const staff = await this.prisma.user.findFirst({ where: { id: userId, storeId, role: Role.SERVICE_STAFF, isActive: true } });
    if (!staff) throw new NotFoundException('Active service staff member not found');
    return staff;
  }

  // Tells a technician a visit is now theirs (shown in their bell / list).
  private async _notifyAssigned(tx: any, job: { id: string; storeId: string; assignedToId: string | null; dueDate: Date; warranty: { customer: { name: string }; product: { name: string } } }) {
    if (!job.assignedToId) return;
    await tx.notification.create({
      data: {
        storeId: job.storeId,
        type: NotificationType.JOB_ASSIGNED,
        serviceJobId: job.id,
        recipientUserId: job.assignedToId,
        title: `New visit — ${job.warranty.product.name}`,
        body: `${job.warranty.customer.name} · due ${job.dueDate.toLocaleDateString('en-IN', { dateStyle: 'medium' })}`,
      },
    });
  }

  // ─── Technician service requests ──────────────────────────────────────

  // A technician asks for a visit under one of the customer's active AMCs;
  // it waits as REQUESTED for an admin to approve (→ assigned) or reject.
  async createServiceRequest(storeId: string, userId: string, dto: CreateServiceRequestDto) {
    const warranty = await this.prisma.warranty.findFirst({
      where: { id: dto.warrantyId, storeId, status: WarrantyStatus.ACTIVE },
      include: { customer: { select: { name: true } }, product: { select: { name: true } } },
    });
    if (!warranty) throw new NotFoundException('Active AMC not found for this customer');
    const requester = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } });

    return this.prisma.$transaction(async (tx) => {
      const job = await tx.serviceJob.create({
        data: {
          warrantyId: warranty.id,
          storeId,
          dueDate: new Date(dto.preferredDate),
          status: ServiceJobStatus.REQUESTED,
          isExtra: true,
          requestedById: userId,
          requestNote: dto.note?.trim() || null,
        },
        include: serviceJobInclude,
      });
      await tx.notification.create({
        data: {
          storeId,
          type: NotificationType.SERVICE_REQUESTED,
          serviceJobId: job.id,
          title: `Service request — ${warranty.product.name}`,
          body: `${requester?.name ?? 'A technician'} asked for a visit to ${warranty.customer.name} on ${job.dueDate.toLocaleDateString('en-IN', { dateStyle: 'medium' })}${job.requestNote ? ` · "${job.requestNote}"` : ''}`,
        },
      });
      return job;
    });
  }

  customerActiveWarranties(storeId: string, customerId: string) {
    return this.prisma.warranty.findMany({
      where: { storeId, customerId, status: WarrantyStatus.ACTIVE },
      include: {
        product: { select: { id: true, name: true } },
        serviceJobs: {
          where: { status: { in: [...OPEN_JOB_STATUSES, ServiceJobStatus.REQUESTED] } },
          select: { id: true, dueDate: true, status: true, assignedTo: { select: { name: true } } },
          orderBy: { dueDate: 'asc' },
        },
      },
      orderBy: { startDate: 'desc' },
    });
  }

  myServiceRequests(storeId: string, userId: string) {
    return this.prisma.serviceJob.findMany({
      where: { storeId, requestedById: userId },
      include: serviceJobInclude,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async approveServiceRequest(jobId: string, storeId: string, dto: ApproveServiceRequestDto) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service request not found');
    if (job.status !== ServiceJobStatus.REQUESTED) throw new BadRequestException('This request has already been handled');
    const typed = !dto.assignedToId && dto.assignedToName?.trim() ? dto.assignedToName.trim() : null;
    const assignee = typed ? null : dto.assignedToId ?? job.requestedById;
    if (!assignee && !typed) throw new BadRequestException('Choose a technician for this visit');
    if (assignee) await this._assertTechnician(storeId, assignee);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.serviceJob.update({
        where: { id: jobId },
        data: {
          ...assignment(assignee, typed)!,
          ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
          reviewNote: dto.note?.trim() || null,
        },
        include: serviceJobInclude,
      });
      if (job.requestedById) {
        await tx.notification.create({
          data: {
            storeId,
            type: NotificationType.REQUEST_DECIDED,
            serviceJobId: jobId,
            recipientUserId: job.requestedById,
            title: `Request approved — ${updated.warranty.product.name}`,
            body: `${updated.warranty.customer.name} · visit on ${updated.dueDate.toLocaleDateString('en-IN', { dateStyle: 'medium' })}${assignee !== job.requestedById ? ` · assigned to ${updated.assignedTo?.name ?? updated.assignedToName}` : ''}${updated.reviewNote ? ` · "${updated.reviewNote}"` : ''}`,
          },
        });
      }
      if (assignee !== job.requestedById) await this._notifyAssigned(tx, updated);
      await this._resolveRequestNotice(tx, jobId);
      return updated;
    });
  }

  async rejectServiceRequest(jobId: string, storeId: string, dto: RejectServiceRequestDto) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service request not found');
    if (job.status !== ServiceJobStatus.REQUESTED) throw new BadRequestException('This request has already been handled');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.serviceJob.update({
        where: { id: jobId },
        data: { status: ServiceJobStatus.CANCELLED, reviewNote: dto.reason.trim() },
        include: serviceJobInclude,
      });
      if (job.requestedById) {
        await tx.notification.create({
          data: {
            storeId,
            type: NotificationType.REQUEST_DECIDED,
            serviceJobId: jobId,
            recipientUserId: job.requestedById,
            title: `Request not approved — ${updated.warranty.product.name}`,
            body: `${updated.warranty.customer.name} · ${dto.reason.trim()}`,
          },
        });
      }
      await this._resolveRequestNotice(tx, jobId);
      return updated;
    });
  }

  // The admin's "service requested" alert is done once the request is decided.
  private async _resolveRequestNotice(tx: any, jobId: string) {
    await tx.notification.updateMany({
      where: { serviceJobId: jobId, type: NotificationType.SERVICE_REQUESTED, recipientUserId: null, status: { not: 'RESOLVED' } },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
  }

  // ─── Admin corrections ─────────────────────────────────────────────────

  async adminUpdateServiceJob(jobId: string, storeId: string, dto: AdminUpdateServiceJobDto) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service job not found');
    if (dto.assignedToId) await this._assertTechnician(storeId, dto.assignedToId);
    await assertServiceType(this.prisma, storeId, dto.serviceCategory);

    // A typed name replaces the staff technician (and the other way round).
    const typedName = dto.assignedToName?.trim() || null;
    const assigneeChange = dto.assignedToId !== undefined || dto.assignedToName !== undefined
      ? { assignedToId: dto.assignedToId || null, assignedToName: dto.assignedToId ? null : typedName }
      : null;
    const hasAssignee = assigneeChange ? !!(assigneeChange.assignedToId || assigneeChange.assignedToName) : !!(job.assignedToId || job.assignedToName);

    const closed = job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED;
    let status = job.status;
    if (dto.reopen && closed) status = hasAssignee ? ServiceJobStatus.ASSIGNED : ServiceJobStatus.SCHEDULED;
    if (assigneeChange && (status === ServiceJobStatus.SCHEDULED || status === ServiceJobStatus.ASSIGNED)) {
      status = hasAssignee ? ServiceJobStatus.ASSIGNED : ServiceJobStatus.SCHEDULED;
    }
    const newAssignee = dto.assignedToId !== undefined && dto.assignedToId !== job.assignedToId ? dto.assignedToId : undefined;
    const d = (v?: string | null) => (v === undefined ? undefined : v ? new Date(v) : null);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.serviceJob.update({
        where: { id: jobId },
        data: {
          status,
          ...(dto.reopen && closed ? { closedAt: null } : {}),
          ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
          ...(assigneeChange ? { ...assigneeChange, assignedAt: hasAssignee ? new Date() : null } : {}),
          ...(dto.serviceCategory !== undefined ? { serviceCategory: dto.serviceCategory || null } : {}),
          ...(dto.visitDate !== undefined ? { visitDate: d(dto.visitDate) } : {}),
          ...(dto.customerFeedback !== undefined ? { customerFeedback: dto.customerFeedback } : {}),
          ...(dto.customerChargeAmount !== undefined ? { customerChargeAmount: dto.customerChargeAmount } : {}),
          ...(dto.customerChargeNotes !== undefined ? { customerChargeNotes: dto.customerChargeNotes } : {}),
          ...(dto.staffExpenseAmount !== undefined ? { staffExpenseAmount: dto.staffExpenseAmount } : {}),
          ...(dto.staffExpenseNotes !== undefined ? { staffExpenseNotes: dto.staffExpenseNotes } : {}),
        },
        include: serviceJobInclude,
      });
      if (newAssignee) await this._notifyAssigned(tx, updated);
      return updated;
    });
  }

  // Removes a visit created by mistake. Billed visits can't be deleted (cancel
  // the bill instead); spares logged on it go back into stock.
  async deleteServiceJob(jobId: string, storeId: string) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId }, include: { parts: { include: { sku: true } } } });
    if (!job) throw new NotFoundException('Service job not found');
    if (job.invoiceId) throw new BadRequestException('This visit is billed — cancel the bill first');

    await this.prisma.$transaction(async (tx) => {
      for (const part of job.parts) {
        if (!part.sku.isSerialized) {
          await tx.sKU.update({ where: { id: part.skuId }, data: { stockQty: { increment: part.quantity } } });
          await recordMovement(tx, {
            storeId, skuId: part.skuId, type: StockMovementType.SERVICE_PART_BACK, quantity: part.quantity,
            serviceJobId: jobId, reference: 'Service visit', note: 'Visit deleted',
          });
        }
      }
      await tx.serviceJob.delete({ where: { id: jobId } });
      const next = await tx.serviceJob.findFirst({
        where: { warrantyId: job.warrantyId, status: { in: OPEN_JOB_STATUSES }, isExtra: false },
        orderBy: { dueDate: 'asc' },
      });
      await tx.warranty.update({ where: { id: job.warrantyId }, data: { nextServiceDueAt: next?.dueDate ?? null } });
    });
    return { deleted: true };
  }

  async rescheduleServiceJob(jobId: string, storeId: string, dueDate: string) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service job not found');
    if (job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED) {
      throw new BadRequestException('Cannot reschedule a job that is already closed');
    }

    return this.prisma.serviceJob.update({
      where: { id: jobId },
      data: { dueDate: new Date(dueDate) },
      include: serviceJobInclude,
    });
  }

  async cancelServiceJob(jobId: string, storeId: string) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service job not found');
    if (job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED) {
      throw new BadRequestException('This job is already closed');
    }
    if (job.invoiceId) {
      throw new BadRequestException('This job has already been billed — cancel the invoice instead');
    }

    return this.prisma.serviceJob.update({
      where: { id: jobId },
      data: { status: ServiceJobStatus.CANCELLED },
      include: serviceJobInclude,
    });
  }

  // Next Service screen: record that the customer was called / messaged
  // about this visit (or undo it), so two people don't call the same customer.
  async setReminded(jobId: string, storeId: string, userId: string, role: Role, reminded: boolean) {
    await this._assertJobAccess(jobId, storeId, userId, role);
    return this.prisma.serviceJob.update({
      where: { id: jobId },
      data: reminded ? { remindedAt: new Date(), remindedById: userId } : { remindedAt: null, remindedById: null },
      include: serviceJobInclude,
    });
  }

  async getServiceJob(jobId: string, storeId: string, userId: string, role: Role) {
    await this._assertJobAccess(jobId, storeId, userId, role);
    return this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId }, include: serviceJobInclude });
  }

  async billServiceJob(jobId: string, storeId: string, userId: string, dto: BillServiceJobDto, role?: Role) {
    if (role) await this._assertJobAccess(jobId, storeId, userId, role);
    const job = await this.prisma.serviceJob.findFirst({
      where: { id: jobId, storeId },
      include: { warranty: true, parts: { include: { sku: { include: { product: { select: { hsnCode: true } } } } } } },
    });
    if (!job) throw new NotFoundException('Service job not found');
    if (job.invoiceId) throw new BadRequestException('This job has already been billed');
    await assertServiceType(this.prisma, storeId, dto.serviceCategory);

    const laborTotal = job.customerChargeAmount ?? new Decimal(0);
    const extraLines = dto.extraLines ?? [];
    if (laborTotal.lessThanOrEqualTo(0) && job.parts.length === 0 && extraLines.length === 0) {
      throw new BadRequestException('Nothing to bill — log parts used, set a charge amount or add a line first');
    }
    // A zero payment is allowed (customer pays later) — the bill then shows a balance due.
    const paidTotal = dto.payments.reduce((s, p) => s + p.amount, 0);

    // One line per part used — price/tax were already snapshotted when the
    // technician logged it, so this always reflects what was actually
    // charged even if the SKU's price has since changed. Plus one line for
    // the flat visit/labor charge, if any (customerChargeAmount is treated
    // as tax-inclusive, same as before parts existed).
    type LineItem = {
      skuId: string; quantity: Decimal; unitPrice: Decimal; taxRate: Decimal;
      taxAmount: Decimal; lineTotal: Decimal; hsnCode: string | null; description?: string | null;
      costPrice: Decimal;
    };
    const lineItems: LineItem[] = job.parts.map((p) => {
      const lineSubtotal = p.unitPrice.mul(p.quantity);
      const taxAmount = lineSubtotal.mul(p.taxRate).div(100);
      return {
        skuId: p.skuId,
        quantity: p.quantity,
        unitPrice: p.unitPrice,
        taxRate: p.taxRate,
        taxAmount,
        lineTotal: lineSubtotal.add(taxAmount),
        hsnCode: p.sku.product.hsnCode ?? null,
        costPrice: p.sku.costPrice,
      };
    });

    if (laborTotal.greaterThan(0)) {
      const chargeSku = await this.billingService.getOrCreateServiceChargeSku(storeId);
      const divisor = new Decimal(1).add(chargeSku.taxRate.div(100));
      const unitPrice = laborTotal.div(divisor);
      const taxAmount = laborTotal.sub(unitPrice);
      lineItems.push({
        skuId: chargeSku.id,
        quantity: new Decimal(1),
        unitPrice,
        taxRate: chargeSku.taxRate,
        taxAmount,
        lineTotal: laborTotal,
        hsnCode: null,
        description: job.customerChargeNotes?.trim() || 'Service charges',
        costPrice: new Decimal(0),
      });
    }

    if (extraLines.length > 0) {
      const chargeSku = await this.billingService.getOrCreateServiceChargeSku(storeId);
      for (const l of extraLines) {
        const unitPrice = new Decimal(l.unitPrice);
        const quantity = new Decimal(l.quantity);
        const taxRate = l.taxRate !== undefined ? new Decimal(l.taxRate) : chargeSku.taxRate;
        const taxAmount = unitPrice.mul(quantity).mul(taxRate).div(100).toDecimalPlaces(2);
        lineItems.push({
          skuId: chargeSku.id,
          quantity,
          unitPrice,
          taxRate,
          taxAmount,
          lineTotal: unitPrice.mul(quantity).add(taxAmount),
          hsnCode: null,
          description: l.description.trim(),
          costPrice: new Decimal(0),
        });
      }
    }

    // GST switched off on the Service Bill page → bill every line without tax.
    if (dto.gstApplied === false) {
      for (const item of lineItems) {
        item.lineTotal = item.lineTotal.sub(item.taxAmount);
        item.taxAmount = new Decimal(0);
      }
    }

    const subtotal = lineItems.reduce((s, i) => s.add(i.unitPrice.mul(i.quantity)), new Decimal(0));
    const taxTotal = lineItems.reduce((s, i) => s.add(i.taxAmount), new Decimal(0));
    const total = lineItems.reduce((s, i) => s.add(i.lineTotal), new Decimal(0));
    const paidDecimal = new Decimal(paidTotal);

    const invoice = await this.prisma.$transaction(async (tx) => {
      const invoiceNumber = await nextInvoiceNumber(tx, storeId);
      // System-generated service bill — same SERVICE series as bills entered
      // from the Service Bill screen.
      const bill = await assignBillNo(tx, storeId, BillSeries.SERVICE, new Date(), dto.billNo);
      const terms = await resolveTerms(tx, storeId, BillSeries.SERVICE, dto.terms);

      const newInvoice = await tx.invoice.create({
        data: {
          invoiceNumber,
          billType: BillType.SERVICE,
          ...bill,
          serviceCategory: dto.serviceCategory || job.serviceCategory || 'WARRANTY',
          technicianId: job.assignedToId,
          technicianName: job.assignedToId ? null : job.assignedToName,
          tdsRaw: dto.tdsRaw?.trim() || null,
          tdsTreated: dto.tdsTreated?.trim() || null,
          storeId,
          customerId: job.warranty.customerId,
          createdById: userId,
          status: paidDecimal.gte(total) ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID,
          subtotal,
          gstApplied: dto.gstApplied ?? taxTotal.greaterThan(0),
          taxAmount: taxTotal,
          totalAmount: total,
          paidAmount: paidDecimal,
          notes: `Service visit charge (job ${jobId})`,
          terms,
        },
      });

      for (const item of lineItems) {
        await tx.invoiceItem.create({
          data: {
            invoiceId: newInvoice.id,
            skuId: item.skuId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
            taxAmount: item.taxAmount,
            lineTotal: item.lineTotal,
            hsnCode: item.hsnCode,
            description: item.description ?? null,
            costPrice: item.costPrice,
          },
        });
      }

      if (dto.payments.length > 0) await tx.payment.createMany({
        data: dto.payments.map((p) => ({
          invoiceId: newInvoice.id,
          mode: p.mode,
          amount: new Decimal(p.amount),
          reference: p.reference || null,
        })),
      });

      await tx.serviceJob.update({ where: { id: jobId }, data: { invoiceId: newInvoice.id } });

      await tx.auditLog.create({
        data: {
          storeId,
          userId,
          action: AuditAction.INVOICE_CREATE,
          entityType: 'Invoice',
          entityId: newInvoice.id,
          newValues: { invoiceNumber, billNo: bill.billNo, totalAmount: total.toString(), fromServiceJob: jobId },
        },
      });

      return newInvoice;
    });

    return this.billingService.getInvoice(invoice.id, storeId);
  }

  async addServiceJobPart(jobId: string, storeId: string, userId: string, dto: AddServiceJobPartDto) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service job not found');
    if (job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED) {
      throw new BadRequestException('Cannot add parts to a job that is already closed');
    }

    const sku = await this.prisma.sKU.findFirst({ where: { id: dto.skuId, storeId }, include: { product: true } });
    if (!sku) throw new NotFoundException('Part not found');
    if (sku.isSerialized) {
      throw new BadRequestException("Serial-tracked items can't be logged as service parts yet — adjust stock from Inventory instead");
    }
    if (sku.product.type === ProductType.SERVICE) {
      throw new BadRequestException('This is a service/fee item, not a spare part — bill it directly instead');
    }

    return this.prisma.$transaction(async (tx) => {
      // Decrements stockQty with the same race-condition guard checkout uses.
      await this.billingService.allocateStockForItem(tx, storeId, sku, dto.quantity);

      const part = await tx.serviceJobPart.create({
        data: {
          serviceJobId: jobId,
          storeId,
          skuId: sku.id,
          quantity: dto.quantity,
          unitPrice: sku.sellingPrice,
          taxRate: sku.taxRate,
        },
        include: { sku: { include: { product: { select: { name: true } } } } },
      });

      await tx.auditLog.create({
        data: {
          storeId,
          userId,
          action: AuditAction.STOCK_OUT,
          entityType: 'SKU',
          entityId: sku.id,
          newValues: { usedInServiceJob: jobId, quantity: dto.quantity },
        },
      });
      await recordMovement(tx, {
        storeId, skuId: sku.id, type: StockMovementType.SERVICE_PART, quantity: -dto.quantity,
        serviceJobId: jobId, reference: 'Service visit', userId,
      });

      return part;
    });
  }

  async removeServiceJobPart(jobId: string, partId: string, storeId: string, userId: string) {
    const part = await this.prisma.serviceJobPart.findFirst({ where: { id: partId, serviceJobId: jobId, storeId } });
    if (!part) throw new NotFoundException('Part not found on this job');

    await this.prisma.$transaction(async (tx) => {
      await tx.sKU.update({ where: { id: part.skuId }, data: { stockQty: { increment: part.quantity } } });
      await tx.serviceJobPart.delete({ where: { id: partId } });
      await tx.auditLog.create({
        data: {
          storeId,
          userId,
          action: AuditAction.STOCK_IN,
          entityType: 'SKU',
          entityId: part.skuId,
          newValues: { removedFromServiceJob: jobId, quantity: Number(part.quantity) },
        },
      });
      await recordMovement(tx, {
        storeId, skuId: part.skuId, type: StockMovementType.SERVICE_PART_BACK, quantity: part.quantity,
        serviceJobId: jobId, reference: 'Service visit', note: 'Taken off the visit', userId,
      });
    });

    return { removed: true };
  }

  async assignServiceJob(jobId: string, storeId: string, assignedToId?: string, assignedToName?: string) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service job not found');
    if (job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED) {
      throw new BadRequestException('Cannot assign a job that is already closed');
    }
    if (job.status === ServiceJobStatus.REQUESTED) {
      throw new BadRequestException('Approve this service request first');
    }
    if (assignedToId) await this._assertTechnician(storeId, assignedToId);
    const data = assignment(assignedToId, assignedToName);
    if (!data) throw new BadRequestException('Choose a technician or type a name');

    const updated = await this.prisma.serviceJob.update({
      where: { id: jobId },
      data: { ...data, status: job.status === ServiceJobStatus.IN_PROGRESS ? job.status : ServiceJobStatus.ASSIGNED },
      include: serviceJobInclude,
    });
    if (assignedToId && assignedToId !== job.assignedToId) await this._notifyAssigned(this.prisma, updated);
    return updated;
  }

  private async _assertJobAccess(jobId: string, storeId: string, userId: string, role: Role) {
    const job = await this.prisma.serviceJob.findFirst({ where: { id: jobId, storeId } });
    if (!job) throw new NotFoundException('Service job not found');
    const isAdmin = ADMIN_ROLES.includes(role);
    if (!isAdmin && job.assignedToId !== userId) {
      throw new ForbiddenException('This service job is not assigned to you');
    }
    return job;
  }

  async updateServiceJob(jobId: string, storeId: string, userId: string, role: Role, dto: UpdateServiceJobDto) {
    const job = await this._assertJobAccess(jobId, storeId, userId, role);
    if (job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED) {
      throw new BadRequestException('This job is already closed');
    }

    const nextStatus =
      dto.visitDate && (job.status === ServiceJobStatus.SCHEDULED || job.status === ServiceJobStatus.ASSIGNED)
        ? ServiceJobStatus.IN_PROGRESS
        : job.status;

    return this.prisma.serviceJob.update({
      where: { id: jobId },
      data: {
        status: nextStatus,
        ...(dto.visitDate !== undefined ? { visitDate: new Date(dto.visitDate) } : {}),
        ...(dto.customerFeedback !== undefined ? { customerFeedback: dto.customerFeedback } : {}),
        ...(dto.staffExpenseAmount !== undefined ? { staffExpenseAmount: dto.staffExpenseAmount } : {}),
        ...(dto.staffExpenseNotes !== undefined ? { staffExpenseNotes: dto.staffExpenseNotes } : {}),
        ...(dto.customerChargeAmount !== undefined ? { customerChargeAmount: dto.customerChargeAmount } : {}),
        ...(dto.customerChargeNotes !== undefined ? { customerChargeNotes: dto.customerChargeNotes } : {}),
      },
      include: serviceJobInclude,
    });
  }

  async closeServiceJob(jobId: string, storeId: string, userId: string, role: Role, dto: UpdateServiceJobDto) {
    const job = await this._assertJobAccess(jobId, storeId, userId, role);
    if (job.status === ServiceJobStatus.COMPLETED || job.status === ServiceJobStatus.CANCELLED) {
      throw new BadRequestException('This job is already closed');
    }

    const warranty = await this.prisma.warranty.findUnique({ where: { id: job.warrantyId } });
    // Extra visits (technician requests, one-off call-outs) don't move the
    // regular AMC cycle, and an AMC that already has an open regular visit
    // doesn't get a second one.
    const hasOpenRegular = await this.prisma.serviceJob.count({
      where: { warrantyId: job.warrantyId, id: { not: jobId }, isExtra: false, status: { in: OPEN_JOB_STATUSES } },
    });
    const scheduleNext = !job.isExtra && !hasOpenRegular && warranty?.status === WarrantyStatus.ACTIVE;
    if (scheduleNext && !warranty?.serviceFrequency) {
      throw new BadRequestException('Warranty has no service frequency set — cannot schedule the next visit');
    }

    const closedAt = new Date();
    const nextDueDate = scheduleNext ? addFrequency(closedAt, warranty!.serviceFrequency!, warranty!.frequencyMonths) : null;

    return this.prisma.$transaction(async (tx) => {
      const closed = await tx.serviceJob.update({
        where: { id: jobId },
        data: {
          status: ServiceJobStatus.COMPLETED,
          closedAt,
          ...(dto.visitDate !== undefined ? { visitDate: new Date(dto.visitDate) } : {}),
          ...(dto.customerFeedback !== undefined ? { customerFeedback: dto.customerFeedback } : {}),
          ...(dto.staffExpenseAmount !== undefined ? { staffExpenseAmount: dto.staffExpenseAmount } : {}),
          ...(dto.staffExpenseNotes !== undefined ? { staffExpenseNotes: dto.staffExpenseNotes } : {}),
          ...(dto.customerChargeAmount !== undefined ? { customerChargeAmount: dto.customerChargeAmount } : {}),
          ...(dto.customerChargeNotes !== undefined ? { customerChargeNotes: dto.customerChargeNotes } : {}),
        },
        include: serviceJobInclude,
      });

      // AMC-style: the service cycle keeps recurring indefinitely on the chosen
      // frequency, independent of warrantyPeriodMonths (that field only decides
      // whether a given visit falls inside the free warranty window or is billable).
      const nextJob = nextDueDate
        ? await tx.serviceJob.create({
            // The same technician keeps the customer unless an admin changes it.
            data: {
              warrantyId: job.warrantyId, storeId, dueDate: nextDueDate,
              ...(assignment(job.assignedToId, job.assignedToName) ?? {}),
            },
            include: serviceJobInclude,
          })
        : null;
      if (nextDueDate) await tx.warranty.update({ where: { id: job.warrantyId }, data: { nextServiceDueAt: nextDueDate } });

      // Flag the completion for an admin to look at — mirrors what a
      // technician would otherwise have had to call in and report by hand.
      const customerName = closed.warranty.customer.name;
      const productName = closed.warranty.product.name;
      await tx.notification.create({
        data: {
          storeId,
          type: NotificationType.SERVICE_JOB_COMPLETED,
          serviceJobId: closed.id,
          title: `Service completed — ${productName}`,
          body: closed.customerFeedback
            ? `${customerName}: ${closed.customerFeedback}`
            : `${customerName} — visit closed, no feedback noted.`,
        },
      });

      return { closed, nextJob };
    });
  }

  async serviceExpenseReport(storeId: string, from: Date, to: Date) {
    const jobs = await this.prisma.serviceJob.findMany({
      where: { storeId, visitDate: { gte: from, lte: to } },
      include: {
        assignedTo: { select: { id: true, name: true } },
        warranty: { include: { customer: { select: { id: true, name: true } } } },
      },
      orderBy: { visitDate: 'asc' },
    });

    const byStaff = new Map<string, { staffId: string; staffName: string; expense: number; charge: number; jobCount: number }>();
    const byCustomer = new Map<string, { customerId: string; customerName: string; expense: number; charge: number; jobCount: number }>();
    const byMonth = new Map<string, { month: string; expense: number; charge: number }>();
    let totalExpense = 0;
    let totalCharge = 0;

    for (const job of jobs) {
      const expense = Number(job.staffExpenseAmount ?? 0);
      const charge = Number(job.customerChargeAmount ?? 0);
      totalExpense += expense;
      totalCharge += charge;

      const staffKey = job.assignedTo?.id ?? (job.assignedToName ? `temp:${job.assignedToName}` : 'unassigned');
      const staffName = job.assignedTo?.name ?? (job.assignedToName ? `${job.assignedToName} (temp)` : 'Unassigned');
      const staffEntry = byStaff.get(staffKey) ?? { staffId: staffKey, staffName, expense: 0, charge: 0, jobCount: 0 };
      staffEntry.expense += expense;
      staffEntry.charge += charge;
      staffEntry.jobCount += 1;
      byStaff.set(staffKey, staffEntry);

      const customerKey = job.warranty.customer.id;
      const customerEntry = byCustomer.get(customerKey) ?? { customerId: customerKey, customerName: job.warranty.customer.name, expense: 0, charge: 0, jobCount: 0 };
      customerEntry.expense += expense;
      customerEntry.charge += charge;
      customerEntry.jobCount += 1;
      byCustomer.set(customerKey, customerEntry);

      const month = job.visitDate!.toISOString().slice(0, 7);
      const monthEntry = byMonth.get(month) ?? { month, expense: 0, charge: 0 };
      monthEntry.expense += expense;
      monthEntry.charge += charge;
      byMonth.set(month, monthEntry);
    }

    return {
      totals: { expense: totalExpense, charge: totalCharge, net: totalCharge - totalExpense, jobCount: jobs.length },
      byStaff: Array.from(byStaff.values()).sort((a, b) => b.expense - a.expense),
      byCustomer: Array.from(byCustomer.values()).sort((a, b) => b.charge - a.charge),
      byMonth: Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month)),
    };
  }

  // Per-technician performance for a period: visits assigned (due in the
  // period), completed and on time, still overdue, service bills raised and
  // billed amount, expenses, requests — and a score out of 100:
  // 40 × on-time % + 30 × completion % + 30 × min(billed ÷ team average, 1).
  // Per-technician work for a period, with every work item behind each
  // number so the report can drill down from "10 visits" to the customers and
  // what each visit needs. A visit belongs to the period when it was due in it
  // or closed in it; open visits that are already overdue are always listed.
  async staffReport(storeId: string, from: Date, to: Date) {
    const now = new Date();
    const staff = await this.prisma.user.findMany({
      where: { storeId, role: Role.SERVICE_STAFF },
      select: { id: true, name: true, phone: true, isActive: true },
      orderBy: { name: 'asc' },
    });
    const [jobs, bills, requests] = await Promise.all([
      this.prisma.serviceJob.findMany({
        where: {
          storeId,
          status: { notIn: [ServiceJobStatus.REQUESTED, ServiceJobStatus.CANCELLED] },
          AND: [
            { OR: [{ assignedToId: { not: null } }, { assignedToName: { not: null } }] },
            {
              OR: [
                { dueDate: { gte: from, lte: to } },
                { status: ServiceJobStatus.COMPLETED, closedAt: { gte: from, lte: to } },
                { status: { in: OPEN_JOB_STATUSES }, dueDate: { lt: now } },
              ],
            },
          ],
        },
        orderBy: { dueDate: 'asc' },
        select: SERVICE_REPORT_JOB_SELECT,
      }),
      this.prisma.invoice.findMany({
        where: {
          storeId, billType: 'SERVICE', createdAt: { gte: from, lte: to }, status: { not: 'CANCELLED' },
          OR: [{ technicianId: { not: null } }, { technicianName: { not: null } }],
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, billNo: true, invoiceNumber: true, createdAt: true, totalAmount: true, paidAmount: true, technicianId: true, technicianName: true,
          customer: { select: { id: true, name: true, phone: true, cardNo: true } },
        },
      }),
      this.prisma.serviceJob.findMany({
        where: { storeId, requestedById: { not: null }, createdAt: { gte: from, lte: to } },
        select: { requestedById: true },
      }),
    ]);

    const items = jobs.map((j) => {
      const dueInPeriod = j.dueDate >= from && j.dueDate <= to;
      const done = j.status === ServiceJobStatus.COMPLETED && !!j.closedAt && j.closedAt >= from && j.closedAt <= to;
      const open = (OPEN_JOB_STATUSES as ServiceJobStatus[]).includes(j.status);
      return {
        ...reportJob(j),
        flags: {
          inPeriod: dueInPeriod || done,
          todo: open && dueInPeriod,
          done,
          onTime: done && j.closedAt! <= endOfDay(j.dueDate),
          overdue: open && endOfDay(j.dueDate) < now,
        },
      };
    });

    // Staff users, then typed-in (temporary) technicians found on visits / bills.
    const tempNames = new Set<string>();
    for (const j of items) if (!j.assignedToId && j.assignedToName) tempNames.add(j.assignedToName);
    for (const b of bills) if (!b.technicianId && b.technicianName) tempNames.add(b.technicianName);
    const people = [
      ...staff.map((u) => ({ ...u, temp: false })),
      ...[...tempNames].sort().map((n) => ({ id: `temp:${n}`, name: n, phone: null as string | null, isActive: true, temp: true })),
    ];
    const isMine = (p: { id: string; name: string; temp: boolean }, id: string | null, name: string | null) =>
      p.temp ? !id && name === p.name : id === p.id;

    const rows = people.map((u) => {
      const mine = items.filter((j) => isMine(u, j.assignedToId, j.assignedToName));
      const myBills = bills.filter((b) => isMine(u, b.technicianId, b.technicianName));
      const done = mine.filter((j) => j.flags.done);
      return {
        staffId: u.id,
        name: u.name,
        phone: u.phone,
        isActive: u.isActive,
        temp: u.temp,
        assigned: mine.filter((j) => j.flags.inPeriod).length,
        todo: mine.filter((j) => j.flags.todo).length,
        completed: done.length,
        onTime: done.filter((j) => j.flags.onTime).length,
        overdueOpen: mine.filter((j) => j.flags.overdue).length,
        billsCount: myBills.length,
        billed: round2(myBills.reduce((s, b) => s + Number(b.totalAmount), 0)),
        expenses: round2(done.reduce((s, j) => s + j.expense, 0)),
        requests: requests.filter((r) => r.requestedById === u.id).length,
        jobs: mine,
        bills: myBills.map((b) => ({
          id: b.id, billNo: b.billNo ?? b.invoiceNumber, date: b.createdAt, customer: b.customer,
          total: round2(Number(b.totalAmount)), due: round2(Math.max(0, Number(b.totalAmount) - Number(b.paidAmount))),
        })),
      };
    });

    const active = rows.filter((r) => r.assigned || r.completed || r.billsCount);
    const teamAvgBilled = active.length ? active.reduce((s, r) => s + r.billed, 0) / active.length : 0;
    const scored = rows.map((r) => {
      const onTimePct = r.completed ? r.onTime / r.completed : 0;
      const completionPct = r.assigned ? Math.min(r.completed / r.assigned, 1) : r.completed ? 1 : 0;
      // Nobody billed anything in the period -> billing doesn't count against anyone.
      const billingRatio = teamAvgBilled > 0 ? Math.min(r.billed / teamAvgBilled, 1) : 1;
      const hasWork = r.assigned > 0 || r.completed > 0;
      const score = hasWork ? Math.round(40 * onTimePct + 30 * completionPct + 30 * billingRatio) : null;
      return { ...r, onTimePct: Math.round(onTimePct * 100), completionPct: Math.round(completionPct * 100), billingPct: Math.round(billingRatio * 100), score };
    });
    return { from, to, teamAvgBilled: round2(teamAvgBilled), staff: scored.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)) };
  }

  // Customer-level service view: one row per customer with an AMC or service
  // bill - their AMCs, next visit and who is on it, overdue visits, visits in
  // the period, technicians involved and money still due.
  async customerServiceReport(storeId: string, from: Date, to: Date, opts: { search?: string; technicianId?: string } = {}) {
    const now = new Date();
    const search = opts.search?.trim();
    const customers = await this.prisma.customer.findMany({
      where: {
        AND: [
          { OR: [{ warranties: { some: { storeId } } }, { invoices: { some: { storeId, billType: 'SERVICE' } } }] },
          ...(search
            ? [{ OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { phone: { contains: search } },
                { altPhones: { some: { phone: { contains: search } } } },
                { cardNo: { contains: search } },
              ] }]
            : []),
        ],
      },
      select: { id: true, name: true, phone: true, countryCode: true, cardNo: true, address: true, city: true, altPhones: { select: { phone: true, countryCode: true, label: true }, orderBy: { sortOrder: 'asc' as const } } },
      orderBy: { name: 'asc' },
      take: 500,
    });
    const ids = customers.map((c) => c.id);
    const [warranties, invoices] = await Promise.all([
      this.prisma.warranty.findMany({
        where: { storeId, customerId: { in: ids } },
        select: {
          id: true, customerId: true, status: true, product: { select: { name: true } },
          serviceJobs: {
            where: { status: { notIn: [ServiceJobStatus.REQUESTED, ServiceJobStatus.CANCELLED] } },
            select: { id: true, status: true, dueDate: true, closedAt: true, assignedToName: true, assignedTo: { select: { id: true, name: true } } },
          },
        },
      }),
      this.prisma.invoice.findMany({
        where: { storeId, customerId: { in: ids }, status: { not: 'CANCELLED' } },
        select: { customerId: true, totalAmount: true, paidAmount: true },
      }),
    ]);

    const rows = customers.map((c) => {
      const amcs = warranties.filter((w) => w.customerId === c.id);
      const jobs = amcs.flatMap((w) => w.serviceJobs.map((j) => ({ ...j, product: w.product.name })));
      const open = jobs.filter((j) => (OPEN_JOB_STATUSES as ServiceJobStatus[]).includes(j.status)).sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
      const done = jobs.filter((j) => j.status === ServiceJobStatus.COMPLETED && j.closedAt);
      const inPeriod = done.filter((j) => j.closedAt! >= from && j.closedAt! <= to);
      const techs = new Map<string, string>();
      for (const j of [...open, ...inPeriod]) {
        if (j.assignedTo) techs.set(j.assignedTo.id, j.assignedTo.name);
        else if (j.assignedToName) techs.set(`temp:${j.assignedToName}`, `${j.assignedToName} (temp)`);
      }
      const bills = invoices.filter((i) => i.customerId === c.id);
      const next = open[0];
      return {
        customer: c,
        amcs: amcs.map((w) => ({ id: w.id, product: w.product.name, status: w.status })),
        activeAmcs: amcs.filter((w) => w.status === WarrantyStatus.ACTIVE).length,
        nextVisit: next
          ? { id: next.id, dueDate: next.dueDate, status: next.status, product: next.product, technician: next.assignedTo?.name ?? (next.assignedToName ? `${next.assignedToName} (temp)` : null), overdue: endOfDay(next.dueDate) < now }
          : null,
        openVisits: open.length,
        overdueVisits: open.filter((j) => endOfDay(j.dueDate) < now).length,
        unassignedVisits: open.filter((j) => !j.assignedTo && !j.assignedToName).length,
        visitsInPeriod: inPeriod.length,
        lastVisit: done.reduce<Date | null>((m, j) => (!m || j.closedAt! > m ? j.closedAt! : m), null),
        technicians: Array.from(techs, ([id, name]) => ({ id, name })),
        totalBusiness: round2(bills.reduce((s, i) => s + Number(i.totalAmount), 0)),
        outstanding: round2(bills.reduce((s, i) => s + Math.max(0, Number(i.totalAmount) - Number(i.paidAmount)), 0)),
      };
    });

    const filtered = opts.technicianId ? rows.filter((r) => r.technicians.some((t) => t.id === opts.technicianId)) : rows;
    filtered.sort((a, b) =>
      b.overdueVisits - a.overdueVisits
      || (a.nextVisit?.dueDate.getTime() ?? Infinity) - (b.nextVisit?.dueDate.getTime() ?? Infinity)
      || a.customer.name.localeCompare(b.customer.name));
    return {
      from, to,
      totals: {
        customers: filtered.length,
        overdue: filtered.filter((r) => r.overdueVisits > 0).length,
        unassigned: filtered.filter((r) => r.unassignedVisits > 0).length,
        withDue: filtered.filter((r) => r.outstanding > 0).length,
        outstanding: round2(filtered.reduce((s, r) => s + r.outstanding, 0)),
      },
      customers: filtered,
    };
  }

  async nearingDue(storeId: string, role: Role, userId: string, daysAhead?: number, range?: { from?: string; until?: string }, summaryOnly = false) {
    // No explicit window requested — fall back to the store's own configured
    // "Next Service" lookahead instead of a hardcoded number, so the bell
    // badge, the notifications page, and the Next Service screen all agree
    // on what "due soon" means by default.
    let effectiveDays = daysAhead;
    if (effectiveDays === undefined) {
      const store = await this.prisma.store.findUnique({ where: { id: storeId }, select: { nextServiceLookaheadDays: true } });
      effectiveDays = store?.nextServiceLookaheadDays ?? 30;
    }

    const horizon = new Date();
    horizon.setDate(horizon.getDate() + effectiveDays);
    // "Until date" / custom range from the Next Service screen. Without a
    // "from", overdue visits are always included.
    if (range?.until) horizon.setTime(new Date(range.until + 'T23:59:59+05:30').getTime());
    const fromDate = range?.from ? new Date(range.from + 'T00:00:00+05:30') : null;

    const isStaff = role === Role.SERVICE_STAFF;
    const where = {
      storeId,
      status: { in: [ServiceJobStatus.SCHEDULED, ServiceJobStatus.ASSIGNED, ServiceJobStatus.IN_PROGRESS] },
      dueDate: { lte: horizon, ...(fromDate ? { gte: fromDate } : {}) },
      ...(isStaff ? { assignedToId: userId } : {}),
    };
    const now = new Date();

    // Counts only — for the bell (polled every minute), the dashboard and
    // the notifications summary, which never show the visits themselves.
    if (summaryOnly) {
      const [overdueCount, upcomingCount, unassignedCount] = await Promise.all([
        this.prisma.serviceJob.count({ where: { ...where, dueDate: { ...where.dueDate, lt: now } } }),
        this.prisma.serviceJob.count({ where: { ...where, dueDate: { ...where.dueDate, gte: fromDate && fromDate > now ? fromDate : now } } }),
        // A technician only sees their own visits, so none are unassigned.
        isStaff ? Promise.resolve(0) : this.prisma.serviceJob.count({ where: { ...where, assignedToId: null, assignedToName: null } }),
      ]);
      return { items: [], overdueCount, upcomingCount, unassignedCount, daysAhead: effectiveDays };
    }

    const jobs = await this.prisma.serviceJob.findMany({
      where,
      include: serviceJobInclude,
      orderBy: { dueDate: 'asc' },
    });

    const items = jobs.map((j) => ({ ...j, overdue: j.dueDate < now }));
    return {
      items,
      overdueCount: items.filter((i) => i.overdue).length,
      upcomingCount: items.filter((i) => !i.overdue).length,
      daysAhead: effectiveDays,
    };
  }
}
