import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { RoleSystem, Roles } from '../../../auth/decorators/roles.decorator';
import { MaintenancePredictionsService } from './maintenance-predictions.service';

@Controller('maintenance-schedules')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
export class MaintenancePredictionsController {
  constructor(
    private readonly predictions: MaintenancePredictionsService,
  ) {}

  @Roles(UserRole.OPERATIONS)
  @Get('predictions')
  async list() {
    return this.predictions.list();
  }

  @Roles(UserRole.OPERATIONS)
  @Get('predictions/preview')
  async preview(
    @Query('vehiclePlate') vehiclePlate: string,
    @Query('dueOdometer') dueOdometerValue: string,
  ) {
    const dueOdometer = Number(dueOdometerValue);
    if (
      !vehiclePlate?.trim() ||
      !/^\d+$/.test(dueOdometerValue ?? '') ||
      !Number.isSafeInteger(dueOdometer) ||
      dueOdometer <= 0
    ) {
      throw new BadRequestException(
        'A vehicle plate and positive due odometer are required.',
      );
    }
    return this.predictions.preview(vehiclePlate.trim(), dueOdometer);
  }
}
