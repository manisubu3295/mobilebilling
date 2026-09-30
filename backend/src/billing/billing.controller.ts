import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { BillingService } from './billing.service';
import { CreateInvoiceDto, EditInvoiceDto, PaymentDto, UpdateBillNoDto } from './dto/create-invoice.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import { billToken } from './bill-link';

@Controller('billing')
@UseGuards(JwtAuthGuard, RolesGuard)
@SkipThrottle()
export class BillingController {
  constructor(private billingService: BillingService) {}

  @Post('invoices')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  createInvoice(
    @Body() dto: CreateInvoiceDto,
    @CurrentUser() user: any,
    @Req() req: Request,
  ) {
    return this.billingService.createInvoice(dto, user.id, user.storeId, user.role, req.ip);
  }

  @Get('invoices')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  listInvoices(
    @CurrentUser() user: any,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
  ) {
    return this.billingService.listInvoices(user.storeId, +page, +limit, search, from, to, status, type, this._staffScope(user));
  }

  @Get('invoices/export')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  listInvoicesForExport(
    @CurrentUser('storeId') storeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('type') type?: string,
  ) {
    return this.billingService.listInvoicesForExport(storeId, from, to, type);
  }

  // Token for the public bill link sent on WhatsApp (/b/<token>).
  @Get('invoices/:id/share')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  async share(@Param('id') id: string, @CurrentUser() user: any) {
    await this.billingService.getInvoice(id, user.storeId, this._staffScope(user));
    // The bill as printed too, so the WhatsApp message can list it in full.
    return { token: billToken(user.accountId, id), bill: await this.billingService.printableBill(id) };
  }

  // Before saving a typed bill number: is it the next one in the series?
  @Get('bill-numbers/check')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  checkBillNo(@CurrentUser('storeId') storeId: string, @Query('series') series: string, @Query('billNo') billNo: string) {
    return this.billingService.checkBillNo(storeId, series, billNo);
  }

  @Get('bill-numbers/gaps')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  billNoGaps(@CurrentUser('storeId') storeId: string, @Query('series') series: string) {
    return this.billingService.billNoGaps(storeId, series);
  }

  // Typed-in technician names used before, for suggestions.
  @Get('technician-names')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  technicianNames(@CurrentUser('storeId') storeId: string) {
    return this.billingService.technicianNames(storeId);
  }

  // Correct a saved bill's details (customer, notes, terms, technician…).
  @Patch('invoices/:id')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  editInvoice(@Param('id') id: string, @Body() dto: EditInvoiceDto, @CurrentUser() user: any) {
    return this.billingService.editInvoice(id, user.storeId, user.id, dto);
  }

  @Patch('invoices/:id/bill-no')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  updateBillNo(@Param('id') id: string, @Body() dto: UpdateBillNoDto, @CurrentUser() user: any) {
    return this.billingService.updateBillNo(id, user.storeId, user.id, dto.billNo);
  }

  @Get('invoices/:id')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  getInvoice(@Param('id') id: string, @CurrentUser() user: any) {
    return this.billingService.getInvoice(id, user.storeId, this._staffScope(user));
  }

  // Technicians only ever see service bills they raised or were the technician on.
  private _staffScope(user: any): string | undefined {
    return user.role === Role.SERVICE_STAFF ? user.id : undefined;
  }

  @Patch('invoices/:id/cancel')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  cancelInvoice(@Param('id') id: string, @CurrentUser() user: any) {
    return this.billingService.cancelInvoice(id, user.id, user.storeId);
  }

  @Post('invoices/:id/payments')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK)
  addPayment(
    @Param('id') id: string,
    @Body() dto: PaymentDto,
    @CurrentUser() user: any,
  ) {
    return this.billingService.addPayment(id, user.storeId, user.id, dto);
  }

  @Patch('invoices/:id/return-items')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  returnItems(
    @Param('id') id: string,
    @Body() body: { returns: Array<{ itemId: string; qty: number }> },
    @CurrentUser() user: any,
  ) {
    return this.billingService.returnInvoiceItems(id, body.returns, user.id, user.storeId);
  }

  // Unified part lookup: tries barcode → part number → serial number
  @Get('lookup/search')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  lookupPart(@Query('q') query: string, @CurrentUser('storeId') storeId: string, @Query('browse') browse?: string) {
    return this.billingService.lookupPart(query, storeId, browse === '1');
  }

  @Get('collections')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  getCollections(
    @CurrentUser('storeId') storeId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    const fromDate = from ? new Date(from) : new Date(new Date().toLocaleDateString('en-CA') + 'T00:00:00+05:30');
    const toDate   = to   ? new Date(to)   : new Date(new Date().toLocaleDateString('en-CA') + 'T23:59:59+05:30');
    return this.billingService.getCollectionsSummary(storeId, fromDate, toDate);
  }
}
