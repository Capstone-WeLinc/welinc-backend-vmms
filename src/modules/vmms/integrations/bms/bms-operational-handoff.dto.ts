import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
  Max,
  MaxLength,
  Matches,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class BmsTripOdometerDto {
  @IsUUID() eventId!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) tripId!: string;
  @IsUUID() vmmsVehicleId!: string;
  @IsInt() @Min(1) @Max(2147483647) odometerKm!: number;
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  completedAt!: string;
}

export class BmsUtilizationSummaryDto {
  @IsUUID() eventId!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) summaryId!: string;
  @IsInt() @Min(1) @Max(2147483647) revision!: number;
  @IsUUID() vmmsVehicleId!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) periodStart!: string;
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) periodEnd!: string;
  @IsInt() @Min(0) @Max(2147483647) completedTripCount!: number;
  @IsNumber() @Min(0) @Max(2147483647) totalDistanceKm!: number;
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  generatedAt!: string;
}

export class BmsPreTripFailedItemDto {
  @IsString() @IsNotEmpty() @MaxLength(80) itemCode!: string;
  @IsIn(['LOW', 'HIGH', 'CRITICAL']) severity!: 'LOW' | 'HIGH' | 'CRITICAL';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class BmsPreTripInspectionDto {
  @IsUUID() eventId!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) inspectionId!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) tripId!: string;
  @IsUUID() vmmsVehicleId!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) checklistVersion!: string;
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  completedAt!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BmsPreTripFailedItemDto)
  failedItems!: BmsPreTripFailedItemDto[];
}

export class BmsPostTripInspectionDto {
  @IsUUID() eventId!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) inspectionId!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) tripId!: string;
  @IsUUID() vmmsVehicleId!: string;
  @IsString() @IsNotEmpty() @MaxLength(100) checklistVersion!: string;
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
  completedAt!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BmsPreTripFailedItemDto)
  failedItems!: BmsPreTripFailedItemDto[];
}

export class BmsHandoffDecisionDto {
  @IsIn(['CONFIRMED', 'DISMISSED']) decision!: 'CONFIRMED' | 'DISMISSED';
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}
