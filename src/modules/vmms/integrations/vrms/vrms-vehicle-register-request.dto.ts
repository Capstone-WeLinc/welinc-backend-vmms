import {
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class VrmsVehicleRegisterRequestDto {
  @IsUUID()
  eventId!: string;

  @IsUUID()
  requestId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  plateNumber!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  model!: string;

  @IsOptional()
  @IsUUID()
  vmmsGarageId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  requestedByName!: string;

  @IsDateString()
  occurredAt!: string;
}
