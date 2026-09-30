import { Controller, Get, Patch, Body, UseGuards } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '@prisma/client';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

class UpdateStoreDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() gstNumber?: string;
  @IsOptional() @IsString() staticQrUrl?: string;
  // Printed on A4 bills and the warranty card. Base64 data URL; null clears it.
  @IsOptional() @IsString() @MaxLength(700_000) logoUrl?: string | null;
  @IsOptional() @IsInt() @Min(1) nextServiceLookaheadDays?: number;
  @IsOptional() @IsString() warrantyCardTerms?: string;
  // Default Terms & Conditions per bill type, one condition per line.
  @IsOptional() @IsString() @MaxLength(5000) termsGstSales?: string;
  @IsOptional() @IsString() @MaxLength(5000) termsSales?: string;
  @IsOptional() @IsString() @MaxLength(5000) termsService?: string;
  @IsOptional() @IsString() @MaxLength(5000) termsQuotation?: string;
  // WhatsApp: Google review link and message wording (placeholders filled in when sent).
  @IsOptional() @IsString() @MaxLength(500) reviewLink?: string;
  @IsOptional() @IsString() @MaxLength(1000) waBillMessage?: string;
  @IsOptional() @IsString() @MaxLength(1000) waReminderMessage?: string;
}

class UpdateSequencesDto {
  @IsOptional() @IsInt() @Min(1) GST_SALES?: number;
  @IsOptional() @IsInt() @Min(1) SALES?: number;
  @IsOptional() @IsInt() @Min(1) SERVICE?: number;
  @IsOptional() @IsInt() @Min(1) CARD?: number;
}

class UpdateWebsiteDto {
  @IsOptional() @IsBoolean() websiteEnabled?: boolean;
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]+$/, { message: 'siteKey may only contain lowercase letters, numbers and hyphens' })
  siteKey?: string | null;
}

@Controller('settings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SettingsController {
  constructor(private settingsService: SettingsService) {}

  @Get('store')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  getStore(@CurrentUser('storeId') storeId: string) {
    return this.settingsService.getStore(storeId);
  }

  @Patch('store')
  @Roles(Role.SUPER_ADMIN)
  updateStore(@CurrentUser('storeId') storeId: string, @Body() dto: UpdateStoreDto) {
    return this.settingsService.updateStore(storeId, dto);
  }

  // Review link + WhatsApp wording, for everyone who sends bills / reminders.
  @Get('messaging')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  messaging(@CurrentUser('storeId') storeId: string) {
    return this.settingsService.getMessaging(storeId);
  }

  // The default terms each bill screen pre-fills — needed by everyone who
  // makes bills or quotations, not just the owner.
  @Get('bill-terms')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  getBillTerms(@CurrentUser('storeId') storeId: string) {
    return this.settingsService.getBillTerms(storeId);
  }

  @Get('website')
  @Roles(Role.SUPER_ADMIN)
  getWebsite(@CurrentUser('accountId') accountId: string) {
    return this.settingsService.getWebsite(accountId);
  }

  @Patch('website')
  @Roles(Role.SUPER_ADMIN)
  updateWebsite(@CurrentUser('accountId') accountId: string, @Body() dto: UpdateWebsiteDto) {
    return this.settingsService.updateWebsite(accountId, dto);
  }

  @Get('sequences')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  getSequences(@CurrentUser('storeId') storeId: string) {
    return this.settingsService.getSequences(storeId);
  }

  @Patch('sequences')
  @Roles(Role.SUPER_ADMIN)
  updateSequences(@CurrentUser('storeId') storeId: string, @Body() dto: UpdateSequencesDto) {
    return this.settingsService.updateSequences(storeId, dto);
  }
}
