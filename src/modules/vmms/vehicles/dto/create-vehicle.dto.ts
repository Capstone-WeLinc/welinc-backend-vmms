import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  Matches,
} from 'class-validator';

export class CreateVehicleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._-]+$/u)
  plateNumber!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(/^[\p{L}\p{M} .’'&+\-]+$/u)
  make!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'\-]+$/u)
  model!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  year!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'\-]+$/u)
  engineType!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'\-]+$/u)
  truckSizeCategory!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  odometer!: number;

  @IsUUID()
  garageId!: string;
}
