import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class OutsourcedProviderContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  contactPerson?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;
}

export class CreateOutsourcedProviderDto extends OutsourcedProviderContactDto {
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name!: string;
}

export class UpdateOutsourcedProviderDto extends OutsourcedProviderContactDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
