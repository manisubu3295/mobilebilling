import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { ServiceFrequency } from '@prisma/client';

// Registers an AMC/warranty directly against a customer + product, with no
// sale/invoice involved — for a pre-existing customer (bought elsewhere, or
// before this system was in use) the business wants on the service schedule.
export class CreateStandaloneWarrantyDto {
  @IsString()
  @IsNotEmpty()
  customerId: string;

  @IsString()
  @IsNotEmpty()
  productId: string;

  // Purchase/install date — defaults to today when omitted.
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  warrantyPeriodMonths?: number;

  @IsOptional()
  @IsEnum(ServiceFrequency)
  serviceFrequency?: ServiceFrequency;

  // Months between visits when serviceFrequency is CUSTOM.
  @IsOptional()
  @IsInt()
  @Min(1)
  frequencyMonths?: number;

  // First service visit. For a product installed long ago, "install date +
  // frequency" is already in the past; the form suggests the next upcoming
  // date instead. Omitted: install date + frequency, as before.
  @IsOptional()
  @IsDateString()
  nextServiceDate?: string;

  // Starting the AMC from a product tagged on the customer. The product
  // then needn't be marked "Requires service tracking".
  @IsOptional()
  @IsString()
  customerProductId?: string;
}

// A single service appointment for a product the customer already has —
// no AMC, nothing repeats after it.
export class CreateProductVisitDto {
  @IsString()
  @IsNotEmpty()
  customerProductId: string;

  @IsDateString()
  dueDate: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  assignedToName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  serviceCategory?: string;
}
