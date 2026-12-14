import { VehicleStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateIf,
  Validate,
  Matches,
} from 'class-validator';
import { IsVehicleDimensionsConstraint } from './vehicle-dimensions.validator';

export class UpdateVehicleDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._-]+$/u)
  plateNumber?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(/^[\p{L}\p{M} .’'&+-]+$/u)
  make?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  model?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  year?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  engineType?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  truckSizeCategory?: string;

  @ValidateIf(
    (_object, value) => value !== undefined && value !== null && value !== '',
  )
  @IsString()
  @MaxLength(100)
  @Validate(IsVehicleDimensionsConstraint)
  dimensions?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  garageId?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(VehicleStatus)
  status?: VehicleStatus;

  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  capacity?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
