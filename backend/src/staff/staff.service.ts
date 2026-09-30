import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendanceStatus, Role, ServiceJobStatus, StaffExpenseStatus, StaffPaymentKind } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PAY_RULE_KEYS, PayRules, readPayRules } from './pay-rules';

// Calendar days are stored as DATE; work in UTC midnights of 'YYYY-MM-DD'.
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const ym = (d: Date) => d.toISOString().slice(0, 7);
const round2 = (n: number) => Math.round(n * 100) / 100;
// Today's date in India.
const todayIst = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

function monthBounds(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Month must look like 2026-10');
  const start = day(`${month}-01`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { start, end, days: end.getUTCDate() };
}

const nextMonth = (month: string) => {
  const d = day(`${month}-01`);
  return ym(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
};

export interface PayProfileInput {
  monthlySalary?: number | null; dailyAllowance?: number | null; hourlyRate?: number | null;
  perVisitRate?: number | null; serviceBillPercent?: number | null; workingDays?: number; startDate?: string;
}

interface Ledger {
  attendance: Array<{ date: Date; status: AttendanceStatus; hours: number | null; confirmed: boolean; note: string | null; id: string }>;
  expenses: Array<{ id: string; date: Date; amount: number; category: string; note: string | null; status: StaffExpenseStatus }>;
  visitExpenses: Array<{ id: string; date: Date; amount: number; note: string | null; customer: string; product: string }>;
  payments: Array<{ id: string; date: Date; amount: number; kind: StaffPaymentKind; mode: string | null; note: string | null }>;
  // Service visits they closed, and their service bills (for service pay).
  closedVisits: Array<{ date: Date }>;
  serviceBills: Array<{ date: Date; amount: number }>;
}

type Profile = {
  monthlySalary: unknown; dailyAllowance: unknown; hourlyRate: unknown; perVisitRate: unknown; serviceBillPercent: unknown;
  workingDays: number; startDate: Date;
};
const num = (v: unknown) => (v == null ? 0 : Number(v));
const opt = (v: unknown) => (v == null ? null : Number(v));
// A moment as its calendar day in India.
const istDay = (d: Date) => day(ymd(new Date(d.getTime() + 5.5 * 3600 * 1000)));

// Staff attendance, pay (monthly salary and/or daily allowance), expenses
// and payments given, and the running balance owed to each staff member.
@Injectable()
export class StaffService {
  constructor(private prisma: PrismaService) {}

  private async staffUser(storeId: string, userId: string) {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, storeId },
      select: { id: true, name: true, role: true, phone: true, isActive: true, createdAt: true, payProfile: true },
    });
    if (!u) throw new NotFoundException('Staff member not found');
    return u;
  }

  // Everyone except the owner account.
  private staffList(storeId: string) {
    return this.prisma.user.findMany({
      where: { storeId, isActive: true, role: { not: Role.SUPER_ADMIN } },
      select: { id: true, name: true, role: true, phone: true, isActive: true, createdAt: true, payProfile: true },
      orderBy: { name: 'asc' },
    });
  }

  // ── Pay settings ────────────────────────────────────────────────────────

  async payRules(storeId: string): Promise<PayRules> {
    const s = await this.prisma.store.findUnique({ where: { id: storeId }, select: { staffPayRules: true } });
    return readPayRules(s?.staffPayRules);
  }

  async setPayRules(storeId: string, changes: Partial<PayRules>) {
    const rules = await this.payRules(storeId);
    for (const k of PAY_RULE_KEYS) if (typeof changes[k] === 'boolean') rules[k] = changes[k]!;
    await this.prisma.store.update({ where: { id: storeId }, data: { staffPayRules: rules as any } });
    return rules;
  }

  async setPayProfile(storeId: string, userId: string, dto: PayProfileInput) {
    const u = await this.staffUser(storeId, userId);
    const data = {
      ...(dto.monthlySalary !== undefined ? { monthlySalary: dto.monthlySalary && dto.monthlySalary > 0 ? dto.monthlySalary : null } : {}),
      ...(dto.dailyAllowance !== undefined ? { dailyAllowance: dto.dailyAllowance && dto.dailyAllowance > 0 ? dto.dailyAllowance : null } : {}),
      ...(dto.hourlyRate !== undefined ? { hourlyRate: dto.hourlyRate && dto.hourlyRate > 0 ? dto.hourlyRate : null } : {}),
      ...(dto.perVisitRate !== undefined ? { perVisitRate: dto.perVisitRate && dto.perVisitRate > 0 ? dto.perVisitRate : null } : {}),
      ...(dto.serviceBillPercent !== undefined ? { serviceBillPercent: dto.serviceBillPercent && dto.serviceBillPercent > 0 ? dto.serviceBillPercent : null } : {}),
      ...(dto.workingDays !== undefined ? { workingDays: dto.workingDays } : {}),
      ...(dto.startDate ? { startDate: day(dto.startDate) } : {}),
    };
    return this.prisma.staffPayProfile.upsert({
      where: { userId },
      create: { userId, startDate: dto.startDate ? day(dto.startDate) : day(`${todayIst().slice(0, 7)}-01`), ...data },
      update: data,
    }).then((p) => ({ ...p, staff: u.name }));
  }

  // ── Attendance ──────────────────────────────────────────────────────────

  // The daily register: every staff member with that day's mark.
  async register(storeId: string, date: string) {
    const [staff, marks] = await Promise.all([
      this.staffList(storeId),
      this.prisma.attendance.findMany({ where: { storeId, date: day(date) } }),
    ]);
    return {
      date,
      staff: staff.map((s) => {
        const m = marks.find((x) => x.userId === s.id);
        return {
          userId: s.id, name: s.name, role: s.role, status: m?.status ?? null, hours: opt(m?.hours), confirmed: m?.confirmed ?? null, note: m?.note ?? null, id: m?.id ?? null,
          hourly: !!s.payProfile?.hourlyRate,
        };
      }),
    };
  }

  // Admin marks (or clears, status null) several staff for one day.
  async markMany(storeId: string, adminId: string, date: string, entries: Array<{ userId: string; status: AttendanceStatus | null; hours?: number | null; note?: string }>) {
    if (date > todayIst()) throw new BadRequestException('Attendance can\'t be marked for a future date');
    const ids = new Set((await this.staffList(storeId)).map((s) => s.id));
    for (const e of entries) if (!ids.has(e.userId)) throw new NotFoundException('Staff member not found');
    await this.prisma.$transaction(async (tx) => {
      for (const e of entries) {
        const where = { userId_date: { userId: e.userId, date: day(date) } };
        if (!e.status) {
          await tx.attendance.deleteMany({ where: { userId: e.userId, date: day(date) } });
          continue;
        }
        // Hours only when given; null clears them.
        const hours = e.hours === undefined ? {} : { hours: e.hours && e.hours > 0 ? e.hours : null };
        await tx.attendance.upsert({
          where,
          create: { storeId, userId: e.userId, date: day(date), status: e.status, ...hours, note: e.note?.trim() || null, confirmed: true, markedById: adminId },
          update: { status: e.status, ...hours, note: e.note?.trim() || null, confirmed: true, markedById: adminId },
        });
      }
    });
    return this.register(storeId, date);
  }

  // A staff member marks themselves for today; an admin confirms it.
  async markSelf(storeId: string, userId: string, status: AttendanceStatus, note?: string) {
    if (status !== AttendanceStatus.PRESENT && status !== AttendanceStatus.HALF_DAY) {
      throw new BadRequestException('Mark yourself present or half day; leave and absence are marked by the office');
    }
    const date = todayIst();
    const existing = await this.prisma.attendance.findUnique({ where: { userId_date: { userId, date: day(date) } } });
    if (existing?.confirmed) throw new BadRequestException('Today is already confirmed by the office');
    return this.prisma.attendance.upsert({
      where: { userId_date: { userId, date: day(date) } },
      create: { storeId, userId, date: day(date), status, note: note?.trim() || null, confirmed: false, markedById: userId },
      update: { status, note: note?.trim() || null },
    });
  }

  async confirmAttendance(storeId: string, adminId: string, id: string) {
    const a = await this.prisma.attendance.findFirst({ where: { id, storeId } });
    if (!a) throw new NotFoundException('Attendance entry not found');
    return this.prisma.attendance.update({ where: { id }, data: { confirmed: true, markedById: adminId } });
  }

  pendingAttendance(storeId: string) {
    return this.prisma.attendance.findMany({
      where: { storeId, confirmed: false },
      include: { user: { select: { name: true } } },
      orderBy: { date: 'desc' },
    });
  }

  // ── Expenses & payments ─────────────────────────────────────────────────

  async addExpense(storeId: string, byId: string, userId: string, dto: { date: string; amount: number; category: string; note?: string }, claim: boolean) {
    await this.staffUser(storeId, userId);
    if (dto.date > todayIst()) throw new BadRequestException('The expense date can\'t be in the future');
    return this.prisma.staffExpense.create({
      data: {
        storeId, userId, date: day(dto.date), amount: dto.amount, category: dto.category, note: dto.note?.trim() || null,
        status: claim ? StaffExpenseStatus.PENDING : StaffExpenseStatus.APPROVED, createdById: byId,
      },
    });
  }

  async reviewExpense(storeId: string, id: string, status: StaffExpenseStatus) {
    const e = await this.prisma.staffExpense.findFirst({ where: { id, storeId } });
    if (!e) throw new NotFoundException('Expense not found');
    return this.prisma.staffExpense.update({ where: { id }, data: { status } });
  }

  async deleteExpense(storeId: string, id: string, requester?: { id: string; admin: boolean }) {
    const e = await this.prisma.staffExpense.findFirst({ where: { id, storeId } });
    if (!e) throw new NotFoundException('Expense not found');
    // Staff can withdraw their own claim while it is still waiting.
    if (requester && !requester.admin && (e.userId !== requester.id || e.status !== StaffExpenseStatus.PENDING)) {
      throw new ForbiddenException('Only a pending claim of your own can be withdrawn');
    }
    await this.prisma.staffExpense.delete({ where: { id } });
    return { deleted: true };
  }

  pendingExpenses(storeId: string) {
    return this.prisma.staffExpense.findMany({
      where: { storeId, status: StaffExpenseStatus.PENDING },
      include: { user: { select: { name: true } } },
      orderBy: { date: 'desc' },
    });
  }

  async addPayment(storeId: string, byId: string, userId: string, dto: { date: string; amount: number; kind: StaffPaymentKind; mode?: string; note?: string }) {
    await this.staffUser(storeId, userId);
    return this.prisma.staffPayment.create({
      data: { storeId, userId, date: day(dto.date), amount: dto.amount, kind: dto.kind, mode: dto.mode || null, note: dto.note?.trim() || null, createdById: byId },
    });
  }

  async deletePayment(storeId: string, id: string) {
    const p = await this.prisma.staffPayment.findFirst({ where: { id, storeId } });
    if (!p) throw new NotFoundException('Payment not found');
    await this.prisma.staffPayment.delete({ where: { id } });
    return { deleted: true };
  }

  // ── Statement ───────────────────────────────────────────────────────────

  private async ledger(storeId: string, userId: string, until: Date): Promise<Ledger> {
    const [attendance, expenses, jobs, payments, closed, bills] = await Promise.all([
      this.prisma.attendance.findMany({ where: { storeId, userId, date: { lte: until } }, orderBy: { date: 'asc' } }),
      this.prisma.staffExpense.findMany({ where: { storeId, userId, date: { lte: until } }, orderBy: { date: 'asc' } }),
      // Expenses the technician entered on their closed service visits.
      this.prisma.serviceJob.findMany({
        where: { storeId, assignedToId: userId, status: ServiceJobStatus.COMPLETED, staffExpenseAmount: { gt: 0 } },
        select: {
          id: true, visitDate: true, closedAt: true, staffExpenseAmount: true, staffExpenseNotes: true,
          warranty: { select: { customer: { select: { name: true } }, product: { select: { name: true } } } },
        },
      }),
      this.prisma.staffPayment.findMany({ where: { storeId, userId, date: { lte: until } }, orderBy: { date: 'asc' } }),
      this.prisma.serviceJob.findMany({
        where: { storeId, assignedToId: userId, status: ServiceJobStatus.COMPLETED },
        select: { visitDate: true, closedAt: true },
      }),
      this.prisma.invoice.findMany({
        where: { storeId, technicianId: userId, billType: 'SERVICE', status: { notIn: ['CANCELLED', 'RETURNED'] }, createdAt: { lt: new Date(until.getTime() + 864e5) } },
        select: { createdAt: true, totalAmount: true },
      }),
    ]);
    const endOfUntil = new Date(until.getTime() + 864e5 - 1);
    return {
      attendance: attendance.map((a) => ({ id: a.id, date: a.date, status: a.status, hours: opt(a.hours), confirmed: a.confirmed, note: a.note })),
      expenses: expenses.map((e) => ({ id: e.id, date: e.date, amount: Number(e.amount), category: e.category, note: e.note, status: e.status })),
      visitExpenses: jobs
        .map((j) => ({
          id: j.id, date: day(ymd(new Date((j.visitDate ?? j.closedAt!).getTime() + 5.5 * 3600 * 1000))), amount: Number(j.staffExpenseAmount),
          note: j.staffExpenseNotes, customer: j.warranty.customer.name, product: j.warranty.product.name,
        }))
        .filter((v) => v.date <= endOfUntil),
      payments: payments.map((p) => ({ id: p.id, date: p.date, amount: Number(p.amount), kind: p.kind, mode: p.mode, note: p.note })),
      closedVisits: closed.filter((j) => j.visitDate ?? j.closedAt).map((j) => ({ date: istDay((j.visitDate ?? j.closedAt)!) })).filter((v) => v.date <= until),
      serviceBills: bills.map((b) => ({ date: istDay(b.createdAt), amount: Number(b.totalAmount) })).filter((b) => b.date <= until),
    };
  }

  // One month's figures, following the shop's pay rules.
  private monthFigures(month: string, led: Ledger, profile: Profile | null, rules: PayRules) {
    const { start, end, days } = monthBounds(month);
    const inMonth = <T extends { date: Date }>(list: T[]) => list.filter((x) => x.date >= start && x.date <= end);
    const today = day(todayIst());
    const payFrom = profile ? profile.startDate : null;

    const att = inMonth(led.attendance);
    const counted = att.filter((a) => a.confirmed && (!payFrom || a.date >= payFrom));
    const count = (s: AttendanceStatus) => counted.filter((a) => a.status === s).length;
    const present = count(AttendanceStatus.PRESENT);
    const half = count(AttendanceStatus.HALF_DAY);
    const absent = count(AttendanceStatus.ABSENT);
    const leave = count(AttendanceStatus.LEAVE);

    const monthly = profile?.monthlySalary ? Number(profile.monthlySalary) : 0;
    let salaryBase = 0; let deduction = 0; let eligibleDays = 0; let perDay = 0;
    if (monthly && payFrom) {
      const from = payFrom > start ? payFrom : start;
      // Prorating off: the whole month counts once it has begun.
      const to = rules.prorateMonth ? (today < end ? today : end) : (today >= start ? end : new Date(start.getTime() - 864e5));
      eligibleDays = to >= from ? Math.round((to.getTime() - from.getTime()) / 864e5) + 1 : 0;
      salaryBase = (monthly * eligibleDays) / days;
      perDay = monthly / (profile!.workingDays || 26);
      const cutDays = (rules.absentCut ? absent : 0) + (rules.halfDayCut ? 0.5 * half : 0) + (rules.leavePaid ? 0 : leave);
      deduction = Math.min(salaryBase, perDay * cutDays);
    }
    const rate = profile?.dailyAllowance ? Number(profile.dailyAllowance) : 0;
    const allowanceDays = present + (rules.halfDayAllowance ? 0.5 * half : 0);
    const allowance = rate * allowanceDays;

    // Hourly: rate × hours typed for the days counted.
    const hourlyRate = num(profile?.hourlyRate);
    const hours = counted.reduce((s, a) => s + (a.hours ?? 0), 0);
    const hourly = hourlyRate * hours;
    // Service pay: per closed visit and/or a share of their service bills,
    // from the day pay starts.
    const fromPay = <T extends { date: Date }>(list: T[]) => inMonth(list).filter((x) => !payFrom || x.date >= payFrom);
    const visitRate = num(profile?.perVisitRate);
    const visitCount = profile ? fromPay(led.closedVisits).length : 0;
    const percent = num(profile?.serviceBillPercent);
    const billsInMonth = profile ? fromPay(led.serviceBills) : [];
    const billsTotal = billsInMonth.reduce((s, b) => s + b.amount, 0);
    const perVisit = visitRate * visitCount;
    const billShare = (billsTotal * percent) / 100;

    const expenses = inMonth(led.expenses);
    const approved = expenses.filter((e) => e.status === StaffExpenseStatus.APPROVED);
    const visits = inMonth(led.visitExpenses);
    const expenseTotal = approved.reduce((s, e) => s + e.amount, 0) + visits.reduce((s, v) => s + v.amount, 0);
    const payments = inMonth(led.payments);
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    const salary = Math.max(0, salaryBase - deduction);
    const earned = salary + allowance + hourly + perVisit + billShare + expenseTotal;

    return {
      month, days, att, expenses, visits, payments,
      counts: { present, halfDay: half, absent, leave, pending: att.filter((a) => !a.confirmed).length, unmarked: days - att.length },
      salary: { monthly, perDay: round2(perDay), eligibleDays, base: round2(salaryBase), deduction: round2(deduction), earned: round2(salary) },
      allowance: { rate, days: allowanceDays, earned: round2(allowance) },
      hourly: { rate: hourlyRate, hours: round2(hours), earned: round2(hourly) },
      perVisit: { rate: visitRate, visits: visitCount, earned: round2(perVisit) },
      billShare: { percent, bills: billsInMonth.length, billsTotal: round2(billsTotal), earned: round2(billShare) },
      expenseTotal: round2(expenseTotal), paid: round2(paid), earned: round2(earned), net: round2(earned - paid),
    };
  }

  async statement(storeId: string, userId: string, month: string, shopRules?: PayRules) {
    const rules = shopRules ?? (await this.payRules(storeId));
    const u = await this.staffUser(storeId, userId);
    const { end } = monthBounds(month);
    const led = await this.ledger(storeId, userId, end);
    const profile = u.payProfile;

    // Balance brought forward: every earlier month since pay or records began.
    const firsts = [profile?.startDate, led.attendance[0]?.date, led.expenses[0]?.date, led.payments[0]?.date,
      ...led.visitExpenses.map((v) => v.date)].filter(Boolean) as Date[];
    let opening = 0;
    if (firsts.length) {
      let m = ym(new Date(Math.min(...firsts.map((d) => d.getTime()))));
      while (m < month) {
        opening += this.monthFigures(m, led, profile, rules).net;
        m = nextMonth(m);
      }
    }
    const f = this.monthFigures(month, led, profile, rules);
    return {
      staff: { id: u.id, name: u.name, role: u.role, phone: u.phone },
      profile: profile && {
        monthlySalary: profile.monthlySalary == null ? null : Number(profile.monthlySalary),
        dailyAllowance: profile.dailyAllowance == null ? null : Number(profile.dailyAllowance),
        hourlyRate: opt(profile.hourlyRate), perVisitRate: opt(profile.perVisitRate), serviceBillPercent: opt(profile.serviceBillPercent),
        workingDays: profile.workingDays, startDate: ymd(profile.startDate),
      },
      month,
      rules,
      attendance: f.att.map((a) => ({ id: a.id, date: ymd(a.date), status: a.status, hours: a.hours, confirmed: a.confirmed, note: a.note })),
      counts: f.counts,
      salary: f.salary,
      allowance: f.allowance,
      hourly: f.hourly,
      perVisit: f.perVisit,
      billShare: f.billShare,
      expenses: [
        ...f.expenses.map((e) => ({ id: e.id, source: 'CLAIM' as const, date: ymd(e.date), amount: e.amount, category: e.category, note: e.note, status: e.status })),
        ...f.visits.map((v) => ({ id: v.id, source: 'VISIT' as const, date: ymd(v.date), amount: v.amount, category: 'VISIT', note: [v.product, v.customer, v.note].filter(Boolean).join(' · '), status: 'APPROVED' as const })),
      ].sort((a, b) => a.date.localeCompare(b.date)),
      payments: f.payments.map((p) => ({ id: p.id, date: ymd(p.date), amount: p.amount, kind: p.kind, mode: p.mode, note: p.note })),
      totals: {
        opening: round2(opening),
        salary: f.salary.earned, allowance: f.allowance.earned, hourly: f.hourly.earned,
        service: round2(f.perVisit.earned + f.billShare.earned), expenses: f.expenseTotal,
        earned: f.earned, paid: f.paid,
        closing: round2(opening + f.net),
      },
    };
  }

  // Everyone's month at a glance, with what the shop owes each of them.
  async summary(storeId: string, month: string) {
    const [staff, rules] = await Promise.all([this.staffList(storeId), this.payRules(storeId)]);
    const rows = [];
    for (const s of staff) {
      const st = await this.statement(storeId, s.id, month, rules);
      rows.push({
        userId: s.id, name: s.name, role: s.role,
        pay: st.profile ? [
          st.profile.monthlySalary ? `₹${st.profile.monthlySalary}/month` : null,
          st.profile.dailyAllowance ? `₹${st.profile.dailyAllowance}/day` : null,
          st.profile.hourlyRate ? `₹${st.profile.hourlyRate}/hour` : null,
          st.profile.perVisitRate ? `₹${st.profile.perVisitRate}/visit` : null,
          st.profile.serviceBillPercent ? `${st.profile.serviceBillPercent}% of service bills` : null,
        ].filter(Boolean).join(' + ') || null : null,
        counts: st.counts, ...st.totals,
      });
    }
    return {
      month,
      rules,
      staff: rows,
      totals: {
        earned: round2(rows.reduce((s, r) => s + r.earned, 0)),
        paid: round2(rows.reduce((s, r) => s + r.paid, 0)),
        closing: round2(rows.reduce((s, r) => s + r.closing, 0)),
      },
    };
  }
}
