import { Module } from '@nestjs/common';
import SharedModule from '../../../../shared/shared.module';
import { BmsAvailabilityService } from './bms-availability.service';
import { BmsFleetChangesService } from './bms-fleet-changes.service';
import { BmsMaintenanceHoldsService } from './bms-maintenance-holds.service';
import { BmsMaintenanceHoldsController } from './bms-maintenance-holds.controller';

@Module({
  imports: [SharedModule],
  controllers: [BmsMaintenanceHoldsController],
  providers: [
    BmsAvailabilityService,
    BmsFleetChangesService,
    BmsMaintenanceHoldsService,
  ],
  exports: [
    BmsAvailabilityService,
    BmsFleetChangesService,
    BmsMaintenanceHoldsService,
  ],
})
export class BmsAvailabilityModule {}
