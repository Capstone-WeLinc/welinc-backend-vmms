import { IsString, IsArray, IsNotEmpty, ValidateNested, IsOptional, IsBoolean } from 'class-validator';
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
}

export class CreateChecklistDto {
  @IsString()
  @IsNotEmpty()
  type: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChecklistItemDto)
  items: CreateChecklistItemDto[];
}
