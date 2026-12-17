import {
  Controller,
  ForbiddenException,
  Param,
  ParseUUIDPipe,
  Post,
  Body,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ServiceToken } from '../../../../auth/verify/token-verifier';
import { ServiceRoute } from '../../../../auth/verify/guards';
import { BmsTripEligibilityDto } from './bms-trip-eligibility.dto';
import { BmsTripEligibilityService } from './bms-trip-eligibility.service';

type ServiceRequest = Request & { service?: ServiceToken };

@Controller('fleet/vehicles')
export class BmsTripEligibilityController {
  constructor(private readonly eligibility: BmsTripEligibilityService) {}

  @Post(':vehicleId/trip-eligibility')
  @ServiceRoute('fleet.trip-eligibility.read', 'bms')
  async evaluate(
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Body() body: BmsTripEligibilityDto,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (request.service?.clientId !== 'bms') {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only the BMS service may request trip eligibility.',
      });
    }
    response.setHeader('Cache-Control', 'no-store');
    return this.eligibility.evaluate(vehicleId, body);
  }
}
