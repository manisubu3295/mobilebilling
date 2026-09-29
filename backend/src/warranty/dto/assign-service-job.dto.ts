import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';

// A staff technician, or a typed-in name (temporary technician) — one of the two.
export class AssignServiceJobDto {
  @ValidateIf((o) => !o.assignedToName)
  @IsString()
  @IsNotEmpty()
  assignedToId?: string;

  @ValidateIf((o) => !o.assignedToId)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  assignedToName?: string;
}
