import { Module } from '@nestjs/common';
import { VehiclesService } from './vehicles.service';
import { VehiclesController } from './vehicles.controller';
import SharedModule from '../../../shared/shared.module';
import { BmsAvailabilityModule } from '../integrations/bms/bms-availability.module';
import { BmsInTransitReadModule } from '../integrations/bms/bms-in-transit-read.module';
import { VrmsRepairReadsModule } from '../integrations/vrms/vrms-repair-reads.module';

@Module({
  imports: [
    SharedModule,
    BmsAvailabilityModule,
    BmsInTransitReadModule,
    VrmsRepairReadsModule,
  ],
  controllers: [VehiclesController],
  providers: [VehiclesService],
  exports: [VehiclesService],
})
export class VehiclesModule {}
