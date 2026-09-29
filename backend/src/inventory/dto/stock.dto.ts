import {
  ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SupplierDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(20) gstin?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class UpdateSupplierDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(20) gstin?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PurchaseItemDto {
  @IsString() @IsNotEmpty() skuId: string;

  @IsNumber() @Min(0.001) quantity: number;

  // Cost per unit, before GST.
  @IsNumber() @Min(0) unitCost: number;

  // Serial-tracked items: one per unit (blank = unit without a number).
  @IsOptional() @IsArray() @IsString({ each: true }) serialNumbers?: string[];
}

export class CreatePurchaseDto {
  // Left out for a purchase without a registered supplier (local market etc.).
  @IsOptional() @IsString() supplierId?: string;

  @IsOptional() @IsString() @MaxLength(40) supplierBillNo?: string;

  // Defaults to today.
  @IsOptional() @IsDateString() purchaseDate?: string;

  @IsOptional() @IsString() @MaxLength(500) notes?: string;

  // Also set each item's cost price to this purchase's cost (default yes).
  @IsOptional() @IsBoolean() updateCostPrice?: boolean;

  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => PurchaseItemDto)
  items: PurchaseItemDto[];
}

export const ADJUST_REASONS = ['DAMAGED', 'LOST', 'EXPIRED', 'RETURNED_TO_SUPPLIER', 'COUNT_CORRECTION', 'FOUND', 'OTHER'] as const;

// Remove (damaged / lost …) or add back stock by hand, with a reason.
export class StockAdjustDto {
  @IsString() @IsNotEmpty() skuId: string;

  @IsIn(['IN', 'OUT']) direction: 'IN' | 'OUT';

  // Counted items.
  @IsOptional() @IsNumber() @Min(0.001) quantity?: number;

  // Serial-tracked items taken out: which units.
  @IsOptional() @IsArray() @IsString({ each: true }) serialUnitIds?: string[];

  // Serial-tracked items put in: their numbers (blank = unit without a number).
  @IsOptional() @IsArray() @IsString({ each: true }) serialNumbers?: string[];

  @IsIn(ADJUST_REASONS as unknown as string[]) reason: string;

  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
