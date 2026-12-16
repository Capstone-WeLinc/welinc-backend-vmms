import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Max,
  Min,
  MinLength,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

function multipartBoolean(value: unknown): unknown {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

export class FuelFillUpDto {
  @IsUUID() vehicleId!: string;
  @IsUUID() stationId!: string;
  @IsDateString() date!: string;
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  liters!: number;
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  pricePerLiter!: number;
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]*$/u)
  poNumber?: string;
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]*$/u)
  siNumber?: string;
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]*$/u)
  product?: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(2147483647) odometer!: number;
  @Transform(({ value }) => multipartBoolean(value))
  @IsBoolean()
  isFullTank!: boolean;
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  filledBy!: string;
}

export class VoidFuelDto {
  @IsString() @MinLength(1) reason!: string;
}
export class FuelChangeRequestDto {
  @IsString() @MinLength(1) @MaxLength(2000) reason!: string;
}
export class ReviewFuelChangeRequestDto {
  @IsIn(['APPROVE', 'REJECT']) decision!: 'APPROVE' | 'REJECT';
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
export class UpdateFuelFillUpDto extends FuelFillUpDto {
  @IsUUID() requestId!: string;
}
export class FuelAnomalyNoteDto {
  @IsOptional() @IsString() note?: string;
}
export class FuelAcknowledgmentDto {
  @IsOptional() @IsString() remark?: string;
}
export class FuelStationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  name!: string;
}
export class UpdateFuelStationDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  name?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
export class FuelReportExportFiltersDto {
  @IsOptional()
  @IsIn([
    'ALL',
    'TODAY',
    'THIS_WEEK',
    'THIS_MONTH',
    'LAST_MONTH',
    'THIS_YEAR',
    'MONTHLY',
    'BIMONTHLY',
    'SEMIANNUAL',
    'ANNUAL',
    'CUSTOM',
  ])
  periodPreset?: string;

  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  entryDate?: string;

  @IsOptional()
  @IsBoolean()
  searchApplied?: boolean;

  @IsOptional()
  @IsBoolean()
  stationFilterApplied?: boolean;

  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED'])
  status?: string;

  @IsOptional()
  @IsIn(['OPEN', 'DUE', 'ESCALATED', 'CRITICAL', 'RESOLVED'])
  severity?: string;
}

export class FuelExportDto {
  @IsIn(['csv', 'excel', 'pdf', 'print'])
  format!: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsIn(['FUEL_LOG', 'FLEET_WIDE', 'PER_VEHICLE', 'ANOMALY_LOG'])
  view?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => FuelReportExportFiltersDto)
  filters?: FuelReportExportFiltersDto;
}

export class UpdateFuelAnomalyThresholdDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(99)
  thresholdPercent!: number;
}
