import { IsBoolean, IsInt, Matches, Max, Min } from 'class-validator';

export class BmsTripEligibilityDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  serviceDate!: string;

  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  dispatchTime!: string;

  @IsInt()
  @Min(1)
  @Max(1440)
  estimatedDrivingMinutes!: number;

  @IsBoolean()
  routeIncludesMakati!: boolean;
}
