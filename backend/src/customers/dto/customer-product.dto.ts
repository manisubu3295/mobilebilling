import { IsDateString, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';

// A product the customer already has, bought before this system or
// elsewhere — recorded without a bill.
export class CreateCustomerProductDto {
  @IsString()
  @IsNotEmpty()
  productId: string;

  // Defaults to today.
  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.001)
  quantity?: number;

  // null clears it on edit.
  @ValidateIf((o) => o.pricePaid !== null && o.pricePaid !== undefined)
  @IsNumber()
  @Min(0)
  pricePaid?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  serialNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class UpdateCustomerProductDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  productId?: string;

  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.001)
  quantity?: number;

  @ValidateIf((o) => o.pricePaid !== null && o.pricePaid !== undefined)
  @IsNumber()
  @Min(0)
  pricePaid?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  serialNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
