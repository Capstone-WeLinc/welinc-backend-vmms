import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ServiceToken } from '../../../../auth/verify/token-verifier';
import { ServiceRoute } from '../../../../auth/verify/guards';
import { BmsMaintenanceScheduleFeedService } from './bms-maintenance-schedule-feed.service';

type ServiceRequest = Request & { service?: ServiceToken };

@Controller('integrations/bms')
@ServiceRoute('maintenance.schedule.read', 'bms')
export class BmsMaintenanceScheduleFeedController {
  constructor(private readonly feed: BmsMaintenanceScheduleFeedService) {}

  @Get('maintenance-schedules')
  async list(
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.service?.clientId !== 'bms') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only the BMS service may read maintenance schedules.',
      });
    }
    return this.feed.list(cursor, limit);
  }
}
