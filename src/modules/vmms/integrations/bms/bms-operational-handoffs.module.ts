import { Module } from '@nestjs/common';
import SharedModule from '../../../../shared/shared.module';
import { VehiclesModule } from '../../vehicles/vehicles.module';
import {
  BmsOperationalHandoffsController,
  BmsOperationalHandoffsReviewController,
} from './bms-operational-handoffs.controller';
import { BmsOperationalHandoffsService } from './bms-operational-handoffs.service';

@Module({
  imports: [SharedModule, VehiclesModule],
  controllers: [
    BmsOperationalHandoffsController,
    BmsOperationalHandoffsReviewController,
  ],
  providers: [BmsOperationalHandoffsService],
})
export class BmsOperationalHandoffsModule {}
