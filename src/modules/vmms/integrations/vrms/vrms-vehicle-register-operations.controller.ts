import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import type { Response } from 'express';
import { RoleSystem, Roles } from '../../../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../auth/guards/roles.guard';
import { VrmsVehicleRegisterRequestsService } from './vrms-vehicle-register-requests.service';

@Controller('integrations/vrms/vehicle-register-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
@Roles(UserRole.OPERATIONS)
export class VrmsVehicleRegisterOperationsController {
  constructor(private readonly requests: VrmsVehicleRegisterRequestsService) {}

  @Get('pending')
  pending(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.requests.pending();
  }
}
