import {
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { RoleSystem, Roles } from '../../../auth/decorators/roles.decorator';
import { PrismaService } from '../../../shared/prisma.service';

type UserRequest = Request & {
  user: { roles?: Array<{ system: string; role: string }> };
};

const reviewSubjectTypes = [
  'BMS_HANDOFF',
  'VRMS_REGISTER_REQUEST',
  'VRMS_RETIREMENT_REQUEST',
  'VRMS_ODOMETER_REVIEW',
  'SCHEDULE_EXTENSION',
  'MAINTENANCE_CANCELLATION',
  'FUEL_VOID_REQUEST',
];

@Controller('workflow-history')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
export class WorkflowHistoryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('reviews')
  @Roles(UserRole.ADMIN, UserRole.OPERATIONS)
  reviewHistory(@Query('page') pageInput?: string) {
    const pageValue = pageInput === undefined ? 0 : Number(pageInput);
    const page =
      Number.isSafeInteger(pageValue) && pageValue >= 0 ? pageValue : 0;
    return this.prisma.workflowHistoryEvent.findMany({
      where: { subjectType: { in: reviewSubjectTypes } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: page * 100,
      take: 100,
    });
  }

  @Get(':subjectType/:subjectId')
  @Roles(UserRole.ADMIN, UserRole.OPERATIONS, UserRole.CHIEF_MECHANIC)
  async subjectHistory(
    @Param('subjectType') subjectTypeInput: string,
    @Param('subjectId', ParseUUIDPipe) subjectId: string,
    @Req() request: UserRequest,
  ) {
    const subjectType = subjectTypeInput.toUpperCase();
    const vmmsRole = request.user.roles?.find(
      (role) => role.system === SystemType.VMMS,
    )?.role;
    if (
      subjectType === 'FUEL_ANOMALY'
        ? !['ADMIN', 'OPERATIONS', 'CHIEF_MECHANIC'].includes(vmmsRole ?? '')
        : !['ADMIN', 'OPERATIONS'].includes(vmmsRole ?? '')
    ) {
      throw new ForbiddenException('You cannot view this workflow history.');
    }

    const exists = await this.subjectExists(subjectType, subjectId);
    if (!exists) throw new NotFoundException('Workflow record not found.');
    return this.prisma.workflowHistoryEvent.findMany({
      where: { subjectType, subjectId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async subjectExists(subjectType: string, subjectId: string) {
    switch (subjectType) {
      case 'BMS_HANDOFF':
        return Boolean(
          await this.prisma.bmsOperationalHandoff.findUnique({
            where: { id: subjectId },
            select: { id: true },
          }),
        );
      case 'FUEL_ANOMALY':
        return Boolean(
          await this.prisma.fuelAnomaly.findUnique({
            where: { id: subjectId },
            select: { id: true },
          }),
        );
      case 'VRMS_REGISTER_REQUEST':
        return Boolean(
          await this.prisma.vrmsVehicleRegisterRequest.findUnique({
            where: { requestId: subjectId },
            select: { requestId: true },
          }),
        );
      case 'VRMS_RETIREMENT_REQUEST':
        return Boolean(
          await this.prisma.vrmsRetirementRequest.findUnique({
            where: { requestId: subjectId },
            select: { requestId: true },
          }),
        );
      case 'VRMS_ODOMETER_REVIEW':
        return Boolean(
          await this.prisma.vrmsRepairOdometerReview.findUnique({
            where: { id: subjectId },
            select: { id: true },
          }),
        );
      case 'SCHEDULE_EXTENSION':
        return Boolean(
          await this.prisma.maintenanceScheduleExtension.findUnique({
            where: { id: subjectId },
            select: { id: true },
          }),
        );
      case 'MAINTENANCE_CANCELLATION':
        return Boolean(
          await this.prisma.maintenanceScheduleCancellation.findUnique({
            where: { id: subjectId },
            select: { id: true },
          }),
        );
      case 'FUEL_VOID_REQUEST':
        return Boolean(
          await this.prisma.fuelChangeRequest.findFirst({
            where: { id: subjectId, kind: 'VOID' },
            select: { id: true },
          }),
        );
      default:
        throw new NotFoundException('Workflow record not found.');
    }
  }
}
