import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class UpdateNotificationPreferencesDto {
  @IsOptional()
  @IsBoolean()
  odometerReminderEmail?: boolean;

  @IsOptional()
  @IsBoolean()
  odometerReminderPush?: boolean;

  @IsOptional()
  @IsBoolean()
  scheduledReportEmail?: boolean;

  @IsOptional()
  @IsBoolean()
  scheduledReportPush?: boolean;

  @IsOptional()
  @IsBoolean()
  systemAnnouncementEmail?: boolean;

  @IsOptional()
  @IsBoolean()
  systemAnnouncementPush?: boolean;

  @IsOptional()
  @IsBoolean()
  webReviewEmail?: boolean;
}

export class RegisterPushDeviceDto {
  @IsString()
  @MaxLength(255)
  expoToken!: string;

  @IsIn(['ios', 'android'])
  platform!: 'ios' | 'android';
}

export class UnregisterPushDeviceDto {
  @IsString()
  @MaxLength(255)
  expoToken!: string;
}
