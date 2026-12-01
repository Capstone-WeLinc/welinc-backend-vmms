import {
  Body,
  Controller,
  ForbiddenException,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ServiceToken } from '../../../../auth/verify/token-verifier';
import { ServiceRoute } from '../../../../auth/verify/guards';
import { VrmsVehicleRegisterRequestDto } from './vrms-vehicle-register-request.dto';
import { VrmsVehicleRegisterRequestsService } from './vrms-vehicle-register-requests.service';

type ServiceRequest = Request & { service?: ServiceToken };

@Controller('integrations/vrms')
@ServiceRoute('vehicle.register.write', 'vrms')
export class VrmsVehicleRegisterRequestsController {
  constructor(private readonly requests: VrmsVehicleRegisterRequestsService) {}

  @Post('vehicle-register-requests')
  receive(
    @Body() event: VrmsVehicleRegisterRequestDto,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    if (request.service?.clientId !== 'vrms')
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'Only the VRMS service may send vehicle registration requests.',
      });
    return this.requests.receive(event);
  }
}
