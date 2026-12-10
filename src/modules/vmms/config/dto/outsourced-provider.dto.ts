import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class OutsourcedProviderContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  @Matches(/^[\p{L}\p{M} .’'-]*$/u, {
    message:
      'contactPerson must contain letters and common name punctuation only',
  })
  contactPerson?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^(?:\+?[0-9][0-9() .-]*)?$/, {
    message: 'phone must contain digits and common phone separators',
  })
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^[\p{L}\p{M}\p{N} #,/.:_()&+’'-]*$/u, {
    message:
      'address must contain letters, numbers, and common address punctuation',
  })
  address?: string | null;
}

export class CreateOutsourcedProviderDto extends OutsourcedProviderContactDto {
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  @Matches(/^[\p{L}\p{M}\p{N} #,/.:_()&+’'-]+$/u, {
    message: 'name must contain letters, numbers, and common name punctuation',
  })
  name!: string;
}

export class UpdateOutsourcedProviderDto extends OutsourcedProviderContactDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  @Matches(/^[\p{L}\p{M}\p{N} #,/.:_()&+’'-]+$/u, {
    message: 'name must contain letters, numbers, and common name punctuation',
  })
  name?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
