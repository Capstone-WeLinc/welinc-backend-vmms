import {
  IsString,
  IsArray,
  IsNotEmpty,
  ValidateNested,
  IsOptional,
  IsBoolean,
  IsNumber,
  MaxLength,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateChecklistItemDto {
  @IsString()
  @IsNotEmpty()
  text: string;

  @IsString()
  @IsOptional()
  instruction?: string;

  @IsString()
  @IsOptional()
  expectedResult?: string;

  @IsBoolean()
  @IsOptional()
  requiresNote?: boolean;

  @IsBoolean()
  @IsOptional()
  requiresPhoto?: boolean;

  @IsString()
  @IsOptional()
  measurementLabel?: string;

  @IsString()
  @IsOptional()
  measurementUnit?: string;

  @IsNumber()
  @IsOptional()
  measurementMinimum?: number;

  @IsNumber()
  @IsOptional()
  measurementMaximum?: number;
}

export class CreateChecklistDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  type: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChecklistItemDto)
  items: CreateChecklistItemDto[];
}
