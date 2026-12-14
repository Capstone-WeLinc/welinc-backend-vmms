import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Patch,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { RoleSystem, Roles } from '../../../auth/decorators/roles.decorator';
import {
  MaintenanceCostingService,
  type MaintenanceCostingActor,
} from './maintenance-costing.service';
import {
  AuditMaintenanceReportExportDto,
  AuditMaintenanceCostingPdfExportDto,
  UpdateMaintenanceCostingThresholdDto,
} from './maintenance-costing.dto';

@Controller('maintenance-costing')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
@Roles(UserRole.ADMIN, UserRole.OPERATIONS)
export class MaintenanceCostingController {
  constructor(private readonly costingService: MaintenanceCostingService) {}

  @Get('thresholds')
  @Roles(UserRole.ADMIN)
  getThresholdSettings() {
    return this.costingService.getThresholdSettings();
  }

  @Get()
  getDashboard(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('all') all?: string,
  ) {
    if (all !== undefined && all !== 'true' && all !== 'false') {
      throw new BadRequestException('all must be true or false.');
    }
    if (all === 'true' && (from || to)) {
      throw new BadRequestException(
        'The all-time period cannot be combined with from or to dates.',
      );
    }
    return all === 'true'
      ? this.costingService.getDashboard(from, to, undefined, true)
      : this.costingService.getDashboard(from, to);
  }

  @Get('export.xlsx')
  async exportXlsx(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('selectedTruckId') selectedTruckId: string | undefined,
    @Req() req: { user: MaintenanceCostingActor },
    @Res() response: Response,
  ) {
    if (!from || !to) {
      throw new BadRequestException('Provide both from and to dates.');
    }
    const workbook = await this.costingService.exportXlsx(
      from,
      to,
      selectedTruckId,
      req.user,
    );
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="maintenance-costing-${from}-to-${to}.xlsx"`,
    );
    response.setHeader('Cache-Control', 'no-store');
    response.send(workbook);
  }

  @Post('export/pdf')
  auditPdfExport(
    @Body() body: AuditMaintenanceCostingPdfExportDto,
    @Req() req: { user: MaintenanceCostingActor },
  ) {
    return this.costingService.auditPdfExport(
      body.from,
      body.to,
      body.selectedTruckId,
      req.user,
    );
  }

  @Post('export/report')
  auditMaintenanceReportExport(
    @Body() body: AuditMaintenanceReportExportDto,
    @Req() req: { user: MaintenanceCostingActor },
  ) {
    return this.costingService.auditMaintenanceReportExport(
      body.from,
      body.to,
      body.format,
      req.user,
    );
  }

  @Patch('threshold')
  @Roles(UserRole.ADMIN)
  updateThreshold(
    @Body() body: UpdateMaintenanceCostingThresholdDto,
    @Req() req: { user: MaintenanceCostingActor },
  ) {
    return this.costingService.updateThreshold(
      body.threshold,
      req.user,
      body.period,
    );
  }

  @Patch('thresholds/:vehicleId')
  @Roles(UserRole.ADMIN)
  setVehicleThreshold(
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
    @Body() body: UpdateMaintenanceCostingThresholdDto,
    @Req() req: { user: MaintenanceCostingActor },
  ) {
    return this.costingService.setVehicleThreshold(
      vehicleId,
      body.threshold,
      req.user,
      body.period,
    );
  }

  @Delete('thresholds/:vehicleId')
  @Roles(UserRole.ADMIN)
  clearVehicleThreshold(
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
    @Req() req: { user: MaintenanceCostingActor },
  ) {
    return this.costingService.clearVehicleThreshold(vehicleId, req.user);
  }
}
