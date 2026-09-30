import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AttendanceStatus, Role, StaffExpenseStatus, StaffPaymentKind } from '@prisma/client';
import {
  ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { StaffService } from './staff.service';
import { PayRules } from './pay-rules';

const ADMIN = [Role.SUPER_ADMIN, Role.STORE_MANAGER];
const EVERYONE = [Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.INVENTORY_MANAGER, Role.SERVICE_STAFF];
const EXPENSE_CATEGORIES = ['PETROL', 'TRAVEL', 'FOOD', 'SPARES', 'OTHER'];
const thisMonth = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);

class PayProfileDto {
  @ValidateIf((o) => o.monthlySalary !== undefined && o.monthlySalary !== null) @IsNumber() @Min(0) monthlySalary?: number | null;
  @ValidateIf((o) => o.dailyAllowance !== undefined && o.dailyAllowance !== null) @IsNumber() @Min(0) dailyAllowance?: number | null;
  @ValidateIf((o) => o.hourlyRate !== undefined && o.hourlyRate !== null) @IsNumber() @Min(0) hourlyRate?: number | null;
  @ValidateIf((o) => o.perVisitRate !== undefined && o.perVisitRate !== null) @IsNumber() @Min(0) perVisitRate?: number | null;
  @ValidateIf((o) => o.serviceBillPercent !== undefined && o.serviceBillPercent !== null) @IsNumber() @Min(0) @Max(100) serviceBillPercent?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(31) workingDays?: number;
  @IsOptional() @IsDateString() startDate?: string;
}

class PayRulesDto implements Partial<PayRules> {
  @IsOptional() @IsBoolean() absentCut?: boolean;
  @IsOptional() @IsBoolean() halfDayCut?: boolean;
  @IsOptional() @IsBoolean() halfDayAllowance?: boolean;
  @IsOptional() @IsBoolean() leavePaid?: boolean;
  @IsOptional() @IsBoolean() prorateMonth?: boolean;
}

class MarkEntryDto {
  @IsString() @IsNotEmpty() userId: string;
  @ValidateIf((o) => o.status !== null) @IsEnum(AttendanceStatus) status: AttendanceStatus | null;
  // Hours worked (hourly pay); null clears.
  @ValidateIf((o) => o.hours !== undefined && o.hours !== null) @IsNumber() @Min(0) @Max(24) hours?: number | null;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

class MarkManyDto {
  @IsDateString() date: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => MarkEntryDto) entries: MarkEntryDto[];
}

class MarkSelfDto {
  @IsIn([AttendanceStatus.PRESENT, AttendanceStatus.HALF_DAY]) status: AttendanceStatus;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

class ExpenseDto {
  @IsDateString() date: string;
  @IsNumber() @Min(1) amount: number;
  @IsIn(EXPENSE_CATEGORIES) category: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class ReviewExpenseDto {
  @IsIn([StaffExpenseStatus.APPROVED, StaffExpenseStatus.REJECTED]) status: StaffExpenseStatus;
}

class PaymentDto {
  @IsDateString() date: string;
  @IsNumber() @Min(1) amount: number;
  @IsEnum(StaffPaymentKind) kind: StaffPaymentKind;
  @IsOptional() @IsIn(['CASH', 'UPI', 'BANK_TRANSFER']) mode?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

// Staff attendance, pay, expense claims and payments. Admins manage everyone;
// every staff member can see their own statement, mark today and claim expenses.
@Controller('staff')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StaffController {
  constructor(private staff: StaffService) {}

  // ── Own (any staff member) ──
  @Get('me/statement')
  @Roles(...EVERYONE)
  myStatement(@CurrentUser() user: any, @Query('month') month?: string) {
    return this.staff.statement(user.storeId, user.id, month || thisMonth());
  }

  @Post('me/attendance')
  @Roles(...EVERYONE)
  markSelf(@CurrentUser() user: any, @Body() dto: MarkSelfDto) {
    return this.staff.markSelf(user.storeId, user.id, dto.status, dto.note);
  }

  @Post('me/expenses')
  @Roles(...EVERYONE)
  claimExpense(@CurrentUser() user: any, @Body() dto: ExpenseDto) {
    const admin = ADMIN.includes(user.role);
    return this.staff.addExpense(user.storeId, user.id, user.id, dto, !admin);
  }

  @Delete('me/expenses/:id')
  @Roles(...EVERYONE)
  withdrawClaim(@CurrentUser() user: any, @Param('id') id: string) {
    return this.staff.deleteExpense(user.storeId, id, { id: user.id, admin: ADMIN.includes(user.role) });
  }

  // ── Admin ──
  @Get('pay-rules')
  @Roles(...ADMIN)
  getPayRules(@CurrentUser('storeId') storeId: string) {
    return this.staff.payRules(storeId);
  }

  @Put('pay-rules')
  @Roles(Role.SUPER_ADMIN)
  setPayRules(@CurrentUser('storeId') storeId: string, @Body() dto: PayRulesDto) {
    return this.staff.setPayRules(storeId, dto);
  }

  @Get('summary')
  @Roles(...ADMIN)
  summary(@CurrentUser('storeId') storeId: string, @Query('month') month?: string) {
    return this.staff.summary(storeId, month || thisMonth());
  }

  @Get('attendance')
  @Roles(...ADMIN)
  register(@CurrentUser('storeId') storeId: string, @Query('date') date: string) {
    return this.staff.register(storeId, date || new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10));
  }

  @Put('attendance')
  @Roles(...ADMIN)
  markMany(@CurrentUser() user: any, @Body() dto: MarkManyDto) {
    return this.staff.markMany(user.storeId, user.id, dto.date.slice(0, 10), dto.entries);
  }

  @Get('attendance/pending')
  @Roles(...ADMIN)
  pendingAttendance(@CurrentUser('storeId') storeId: string) {
    return this.staff.pendingAttendance(storeId);
  }

  @Patch('attendance/:id/confirm')
  @Roles(...ADMIN)
  confirm(@CurrentUser() user: any, @Param('id') id: string) {
    return this.staff.confirmAttendance(user.storeId, user.id, id);
  }

  @Get('expenses/pending')
  @Roles(...ADMIN)
  pendingExpenses(@CurrentUser('storeId') storeId: string) {
    return this.staff.pendingExpenses(storeId);
  }

  @Patch('expenses/:id')
  @Roles(...ADMIN)
  reviewExpense(@CurrentUser('storeId') storeId: string, @Param('id') id: string, @Body() dto: ReviewExpenseDto) {
    return this.staff.reviewExpense(storeId, id, dto.status);
  }

  @Delete('expenses/:id')
  @Roles(...ADMIN)
  deleteExpense(@CurrentUser('storeId') storeId: string, @Param('id') id: string) {
    return this.staff.deleteExpense(storeId, id);
  }

  @Delete('payments/:id')
  @Roles(...ADMIN)
  deletePayment(@CurrentUser('storeId') storeId: string, @Param('id') id: string) {
    return this.staff.deletePayment(storeId, id);
  }

  @Get(':userId/statement')
  @Roles(...ADMIN)
  statement(@CurrentUser('storeId') storeId: string, @Param('userId') userId: string, @Query('month') month?: string) {
    return this.staff.statement(storeId, userId, month || thisMonth());
  }

  @Put(':userId/pay')
  @Roles(Role.SUPER_ADMIN)
  setPay(@CurrentUser('storeId') storeId: string, @Param('userId') userId: string, @Body() dto: PayProfileDto) {
    return this.staff.setPayProfile(storeId, userId, dto);
  }

  @Post(':userId/expenses')
  @Roles(...ADMIN)
  addExpense(@CurrentUser() user: any, @Param('userId') userId: string, @Body() dto: ExpenseDto) {
    return this.staff.addExpense(user.storeId, user.id, userId, dto, false);
  }

  @Post(':userId/payments')
  @Roles(...ADMIN)
  addPayment(@CurrentUser() user: any, @Param('userId') userId: string, @Body() dto: PaymentDto) {
    return this.staff.addPayment(user.storeId, user.id, userId, dto);
  }
}
