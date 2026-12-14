import { Type } from 'class-transformer';
import { MaintenanceCostThresholdPeriod } from '@prisma/client';
import {
  IsNumber,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  IsPositive,
} from 'class-validator';

export class UpdateMaintenanceCostingThresholdDto {
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @IsPositive()
  @Min(0.01)
  @Max(9999999999.99)
  threshold!: number;

  @IsOptional()
  @IsIn(['MONTHLY', 'ANNUAL'])
  period?: MaintenanceCostThresholdPeriod;
}

export class AuditMaintenanceCostingPdfExportDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;

  @IsOptional()
  @IsUUID()
  selectedTruckId?: string;
}

export class AuditMaintenanceReportExportDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;

  @IsIn(['PDF', 'CSV', 'XLS', 'XLSX'])
  format!: 'PDF' | 'CSV' | 'XLS' | 'XLSX';
}
