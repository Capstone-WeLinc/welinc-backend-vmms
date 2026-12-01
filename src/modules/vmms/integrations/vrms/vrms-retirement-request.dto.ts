import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class VrmsRetirementRequestDto {
  @IsUUID()
  eventId!: string;

  @IsUUID()
  requestId!: string;

  @IsUUID()
  vmmsVehicleId!: string;

  @IsUUID()
  repairTicketId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  repairTicketNumber!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  estimatedRepairCost?: number;

  @IsDateString()
  occurredAt!: string;
}
