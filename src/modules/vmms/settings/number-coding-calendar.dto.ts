import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  NumberCodingExceptionScope,
  NumberCodingExceptionStatus,
} from '@prisma/client';

export class CreateNumberCodingExceptionDto {
  @IsDateString({ strict: true })
  serviceDate!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  label!: string;

  @IsEnum(NumberCodingExceptionScope)
  scope!: NumberCodingExceptionScope;

  @IsOptional()
  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  suspendFrom?: string;

  @IsOptional()
  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  suspendUntil?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(120)
  authority!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(160)
  authorityReference!: string;

  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  sourceUrl!: string;
}

export class NumberCodingExceptionListQueryDto {
  @IsOptional()
  @IsEnum(NumberCodingExceptionStatus)
  status?: NumberCodingExceptionStatus;

  @IsOptional()
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  to?: string;
}

export class PublishNumberCodingExceptionDto {
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reviewNote!: string;
}

export class RevokeNumberCodingExceptionDto {
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}
