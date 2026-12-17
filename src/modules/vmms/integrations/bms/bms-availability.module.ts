import { Module } from '@nestjs/common';
import SharedModule from '../../../../shared/shared.module';
import { BmsAvailabilityService } from './bms-availability.service';
import { BmsFleetChangesService } from './bms-fleet-changes.service';
import { BmsMaintenanceScheduleFeedController } from './bms-maintenance-schedule-feed.controller';
import { BmsMaintenanceScheduleFeedService } from './bms-maintenance-schedule-feed.service';
import { BmsTripEligibilityController } from './bms-trip-eligibility.controller';
import { BmsTripEligibilityService } from './bms-trip-eligibility.service';

@Module({
  imports: [SharedModule],
  controllers: [
    BmsMaintenanceScheduleFeedController,
    BmsTripEligibilityController,
  ],
  providers: [
    BmsAvailabilityService,
    BmsFleetChangesService,
    BmsMaintenanceScheduleFeedService,
    BmsTripEligibilityService,
  ],
  exports: [
    BmsAvailabilityService,
    BmsFleetChangesService,
    BmsMaintenanceScheduleFeedService,
    BmsTripEligibilityService,
  ],
})
export class BmsAvailabilityModule {}
