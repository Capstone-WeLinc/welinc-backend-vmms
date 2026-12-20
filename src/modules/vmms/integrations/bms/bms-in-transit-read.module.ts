import { Module } from '@nestjs/common';
import SharedModule from '../../../../shared/shared.module';
import { BmsInTransitReadService } from './bms-in-transit-read.service';

@Module({
  imports: [SharedModule],
  providers: [BmsInTransitReadService],
  exports: [BmsInTransitReadService],
})
export class BmsInTransitReadModule {}
