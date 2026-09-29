import {
  IsBoolean, IsDateString, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateIf,
} from 'class-validator';

// A technician asking for a visit under one of the customer's active AMCs.
// It waits as REQUESTED until an admin approves or rejects it.
export class CreateServiceRequestDto {
  @IsString()
  @IsNotEmpty()
  warrantyId: string;

  @IsDateString()
  preferredDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ApproveServiceRequestDto {
  // Defaults to the date the technician asked for.
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  // Defaults to the technician who asked.
  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  assignedToName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectServiceRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

// Admin correction of any visit: every field optional, null clears it.
const optionalNullable = (key: string) => ValidateIf((o) => o[key] !== undefined && o[key] !== null);

export class AdminUpdateServiceJobDto {
  @IsOptional() @IsDateString() dueDate?: string;

  @optionalNullable('assignedToId') @IsString() assignedToId?: string | null;

  // Typed-in technician (not a user here); clears assignedToId when set.
  @optionalNullable('assignedToName') @IsString() @MaxLength(80) assignedToName?: string | null;

  @optionalNullable('serviceCategory') @IsString() @MaxLength(40) serviceCategory?: string | null;

  @optionalNullable('visitDate') @IsDateString() visitDate?: string | null;

  @optionalNullable('customerFeedback') @IsString() @MaxLength(1000) customerFeedback?: string | null;

  @optionalNullable('customerChargeAmount') @IsNumber() @Min(0) customerChargeAmount?: number | null;
  @optionalNullable('customerChargeNotes') @IsString() @MaxLength(300) customerChargeNotes?: string | null;

  @optionalNullable('staffExpenseAmount') @IsNumber() @Min(0) staffExpenseAmount?: number | null;
  @optionalNullable('staffExpenseNotes') @IsString() @MaxLength(300) staffExpenseNotes?: string | null;

  // Put a closed (completed/cancelled) visit back to open.
  @IsOptional() @IsBoolean() reopen?: boolean;
}

export class AdminCreateServiceJobDto {
  @IsString()
  @IsNotEmpty()
  warrantyId: string;

  @IsDateString()
  dueDate: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  // Typed-in technician, when not one of the staff users.
  @IsOptional()
  @IsString()
  @MaxLength(80)
  assignedToName?: string;

  // Extra visit outside the regular cycle (closing it won't schedule the next one).
  @IsOptional()
  @IsBoolean()
  isExtra?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  serviceCategory?: string;
}

export class CustomMonthsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  frequencyMonths?: number;
}
