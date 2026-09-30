import { IsArray, IsEmail, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class AltPhoneDto {
  // A blank row from the form is simply dropped.
  @ValidateIf((o) => o.phone !== '')
  @IsString()
  @Matches(/^[0-9+\-\s]{7,15}$/, { message: 'Invalid alternate phone number' })
  phone: string;

  // Country calling code without "+", e.g. 91.
  @IsOptional()
  @Matches(/^[0-9]{1,4}$/, { message: 'Country code must be 1 to 4 digits' })
  countryCode?: string;

  // e.g. "Son", "Office"
  @IsOptional()
  @IsString()
  @MaxLength(30)
  label?: string;
}

export class CreateCustomerDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @Matches(/^[0-9+\-\s]{7,15}$/, { message: 'Invalid phone number' })
  phone: string;

  @IsOptional()
  @Matches(/^[0-9]{1,4}$/, { message: 'Country code must be 1 to 4 digits' })
  countryCode?: string;

  // @IsOptional() alone only skips validation for undefined/null — an empty
  // string (what the "New Customer" form sends when the field is left blank)
  // would still hit @IsEmail() and fail. Only validate the format when a
  // non-empty value was actually entered.
  @ValidateIf((dto) => dto.email !== undefined && dto.email !== null && dto.email !== '')
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  landmark?: string;

  @IsOptional()
  @IsString()
  gstin?: string;

  // "Customer ID" printed on the warranty card / service record.
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cardNo?: string;

  // Business-defined fields (e.g. vehicle no, RE model for a bike shop) — see the
  // attributes module for how a store defines which keys are available here.
  @IsOptional()
  @IsObject()
  customFields?: Record<string, any>;

  // Other numbers for this customer. On edit, the list replaces the saved one.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AltPhoneDto)
  altPhones?: AltPhoneDto[];
}
