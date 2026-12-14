import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  Matches,
  Validate,
  ValidateIf,
} from 'class-validator';
import { IsVehicleDimensionsConstraint } from './vehicle-dimensions.validator';

export class CreateVehicleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._-]+$/u)
  plateNumber!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(/^[\p{L}\p{M} .’'&+-]+$/u)
  make!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  model!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  year!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  engineType!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  truckSizeCategory!: string;

  @ValidateIf(
    (_object, value) => value !== undefined && value !== null && value !== '',
  )
  @IsString()
  @MaxLength(100)
  @Validate(IsVehicleDimensionsConstraint)
  dimensions?: string | null;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  odometer!: number;

  @IsUUID()
  garageId!: string;
}
