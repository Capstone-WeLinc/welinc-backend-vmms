import { Module } from '@nestjs/common';
import SharedModule from '../../../../shared/shared.module';
import { BmsAvailabilityService } from './bms-availability.service';
import { BmsFleetChangesService } from './bms-fleet-changes.service';
import { BmsMaintenanceScheduleFeedController } from './bms-maintenance-schedule-feed.controller';
import { BmsMaintenanceScheduleFeedService } from './bms-maintenance-schedule-feed.service';

@Module({
  imports: [SharedModule],
  controllers: [BmsMaintenanceScheduleFeedController],
  providers: [
    BmsAvailabilityService,
    BmsFleetChangesService,
    BmsMaintenanceScheduleFeedService,
  ],
  exports: [
    BmsAvailabilityService,
    BmsFleetChangesService,
    BmsMaintenanceScheduleFeedService,
  ],
})
export class BmsAvailabilityModule {}
