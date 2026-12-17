import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import type { ServiceToken } from '../../../../auth/verify/token-verifier';
import { ServiceRoute } from '../../../../auth/verify/guards';
import { RoleSystem, Roles } from '../../../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../../auth/guards/roles.guard';
import {
  BmsHandoffDecisionDto,
  BmsPostTripInspectionDto,
  BmsPreTripInspectionDto,
  BmsTripOdometerDto,
  BmsUtilizationSummaryDto,
} from './bms-operational-handoff.dto';
import { BmsOperationalHandoffsService } from './bms-operational-handoffs.service';

type ServiceRequest = Request & { service?: ServiceToken };
type UserRequest = Request & {
  user: {
    sub: string;
    email: string;
    roles?: Array<{ system: string; role: string }>;
  };
};

@Controller('integrations/bms')
export class BmsOperationalHandoffsController {
  constructor(private readonly handoffs: BmsOperationalHandoffsService) {}

  @Post('trip-odometer-readings')
  @ServiceRoute('vehicle.odometer.evidence.write', 'bms')
  async receiveTripOdometer(
    @Body() body: BmsTripOdometerDto,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertBms(request);
    response.status(202).setHeader('Cache-Control', 'no-store');
    return this.handoffs.receive(
      'TRIP_ODOMETER',
      body.eventId,
      body.vmmsVehicleId,
      body as unknown as Record<string, unknown>,
    );
  }

  @Post('utilization-summaries')
  @ServiceRoute('maintenance.utilization.write', 'bms')
  async receiveUtilization(
    @Body() body: BmsUtilizationSummaryDto,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertBms(request);
    response.status(202).setHeader('Cache-Control', 'no-store');
    return this.handoffs.receive(
      'UTILIZATION_SUMMARY',
      body.eventId,
      body.vmmsVehicleId,
      body as unknown as Record<string, unknown>,
      { id: body.summaryId, revision: body.revision },
    );
  }

  @Post('pre-trip-inspections')
  @ServiceRoute('maintenance.inspection-defect.write', 'bms')
  async receivePreTripInspection(
    @Body() body: BmsPreTripInspectionDto,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertBms(request);
    response.status(202).setHeader('Cache-Control', 'no-store');
    return this.handoffs.receive(
      'PRE_TRIP_DEFECT',
      body.eventId,
      body.vmmsVehicleId,
      body as unknown as Record<string, unknown>,
    );
  }

  @Post('post-trip-inspections')
  @ServiceRoute('maintenance.inspection-defect.write', 'bms')
  async receivePostTripInspection(
    @Body() body: BmsPostTripInspectionDto,
    @Req() request: ServiceRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.assertBms(request);
    response.status(202).setHeader('Cache-Control', 'no-store');
    return this.handoffs.receive(
      'POST_TRIP_DEFECT',
      body.eventId,
      body.vmmsVehicleId,
      body as unknown as Record<string, unknown>,
    );
  }

  private assertBms(request: ServiceRequest) {
    if (request.service?.clientId !== 'bms')
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only BMS may send operational handoffs.',
      });
  }
}

@Controller('bms-operational-handoffs')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
export class BmsOperationalHandoffsReviewController {
  constructor(private readonly handoffs: BmsOperationalHandoffsService) {}

  @Get('pending')
  @Roles(UserRole.ADMIN, UserRole.OPERATIONS)
  pending() {
    return this.handoffs.pending();
  }

  @Post(':id/decision')
  @Roles(UserRole.OPERATIONS)
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BmsHandoffDecisionDto,
    @Req() request: UserRequest,
  ) {
    return this.handoffs.decide(id, body.decision, body.reason, {
      sub: request.user.sub,
      email: request.user.email,
    });
  }
}
