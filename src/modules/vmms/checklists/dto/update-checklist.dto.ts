import {
  IsString,
  IsArray,
  ValidateNested,
  IsOptional,
  MaxLength,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateChecklistItemDto } from './create-checklist.dto';

export class UpdateChecklistDto {
  @IsString()
  @IsOptional()
  @MaxLength(100)
  @Matches(/^[\p{L}\p{M}\p{N} #,/._()&+’'-]+$/u)
  type?: string;

  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CreateChecklistItemDto)
  items?: CreateChecklistItemDto[];
}
