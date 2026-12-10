import { IsString, Matches, MaxLength } from 'class-validator';

export class CreateMaintenanceScheduleExtensionDto {
  @IsString()
  @Matches(/\S/, { message: 'A request reason is required.' })
  @MaxLength(2000)
  reason!: string;
}
