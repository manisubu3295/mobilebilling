import { IsArray, IsBoolean, IsDateString, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class QuotationItemDto {
  @IsString()
  @IsNotEmpty()
  skuId: string;

  @IsNumber()
  @Min(0.001)
  quantity: number;

  // Line note under the item; left out = the product's bill note.
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreateQuotationDto {
  @IsOptional()
  @IsString()
  customerId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuotationItemDto)
  items: QuotationItemDto[];

  @IsOptional()
  @IsIn(['PERCENT', 'FLAT'])
  discountType?: 'PERCENT' | 'FLAT';

  @IsOptional()
  @IsNumber()
  @Min(0)
  discountValue?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  // Left out = the Settings default for quotations; empty prints none.
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  terms?: string;

  @IsOptional()
  @IsDateString()
  validUntil?: string;

  // Defaults to true so behavior matches invoices when the toggle isn't shown.
  @IsOptional()
  @IsBoolean()
  gstApplied?: boolean;
}
