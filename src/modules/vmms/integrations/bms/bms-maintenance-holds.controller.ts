import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../auth/guards/roles.guard';
import { RoleSystem, Roles } from '../../../../auth/decorators/roles.decorator';
import { BmsMaintenanceHoldsService } from './bms-maintenance-holds.service';

@Controller('bms-maintenance')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
export class BmsMaintenanceHoldsController {
  constructor(private readonly holds: BmsMaintenanceHoldsService) {}

  @Get('preview')
  @Roles(UserRole.ADMIN, UserRole.OPERATIONS)
  preview(
    @Query('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    return this.holds.preview(vehicleId, startDate, endDate);
  }

  @Get('issues')
  @Roles(UserRole.ADMIN, UserRole.OPERATIONS)
  issues() {
    return this.holds.listIssues();
  }

  @Post('events/:eventId/retry')
  @Roles(UserRole.ADMIN)
  retry(@Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.holds.retryEvent(eventId);
  }

  @Post('events/:eventId/confirm-conflicts')
  @Roles(UserRole.OPERATIONS, UserRole.ADMIN)
  confirmConflicts(@Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.holds.confirmRecoveredConflicts(eventId);
  }

  @Post('holds/:requestId/release')
  @Roles(UserRole.OPERATIONS, UserRole.ADMIN)
  release(@Param('requestId', ParseUUIDPipe) requestId: string) {
    return this.holds.releaseUnconfirmedHold(requestId);
  }
}
