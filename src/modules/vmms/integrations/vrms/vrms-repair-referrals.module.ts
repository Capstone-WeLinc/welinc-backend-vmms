import { Module } from '@nestjs/common';
import SharedModule from '../../../../shared/shared.module';
import { VrmsRepairReferralPhotosController } from './vrms-repair-referral-photos.controller';
import { VrmsRepairReferralPhotosService } from './vrms-repair-referral-photos.service';
import { VrmsRepairReferralsController } from './vrms-repair-referrals.controller';
import { VrmsRepairReferralsService } from './vrms-repair-referrals.service';

@Module({
  imports: [SharedModule],
  controllers: [
    VrmsRepairReferralsController,
    VrmsRepairReferralPhotosController,
  ],
  providers: [VrmsRepairReferralsService, VrmsRepairReferralPhotosService],
  exports: [VrmsRepairReferralsService],
})
export class VrmsRepairReferralsModule {}
