import { Module } from '@nestjs/common';
import SharedModule from '../../../shared/shared.module';
import { WorkflowHistoryController } from './workflow-history.controller';

@Module({
  imports: [SharedModule],
  controllers: [WorkflowHistoryController],
})
export class WorkflowHistoryModule {}
