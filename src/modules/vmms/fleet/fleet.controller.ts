import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import { MaintenanceStatus, VehicleStatus } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../../../shared/prisma.service';
import { ServiceRoute } from '../../../auth/verify/guards';

function isOverdueInProgress(progress: unknown) {
  return Boolean(
    progress &&
    typeof progress === 'object' &&
    !Array.isArray(progress) &&
    (progress as Record<string, unknown>).overdueFromStatus ===
      MaintenanceStatus.IN_PROGRESS,
  );
}

function dateOnly(value: Date | null) {
  return value?.toISOString().slice(0, 10) ?? null;
}

@Controller('fleet')
export class FleetController {
  constructor(private readonly prisma: PrismaService) {}

  private async maintenanceDetails(
    vehicles: Array<{ plateNumber: string; status: VehicleStatus }>,
  ) {
    const maintenanceVehicles = vehicles.filter(
      (vehicle) => vehicle.status === VehicleStatus.UNDER_MAINTENANCE,
    );
    if (!maintenanceVehicles.length) return new Map();

    const schedules = await this.prisma.maintenanceSchedule.findMany({
      where: {
        vehicleId: {
          in: maintenanceVehicles.map((vehicle) => vehicle.plateNumber),
        },
        deletedAt: null,
        status: {
          in: [
            MaintenanceStatus.IN_PROGRESS,
            MaintenanceStatus.DONE,
            MaintenanceStatus.OVERDUE,
          ],
        },
      },
      select: {
        vehicleId: true,
        status: true,
        workOrderProgress: true,
        workOrderNumber: true,
        title: true,
        startedAt: true,
        updatedAt: true,
        targetDueDate: true,
        expectedReturnDate: true,
      },
    });
    const details = new Map<
      string,
      {
        latestDate: string | null;
        missingDate: boolean;
        statusReason: string | null;
        statusSince: string | null;
        statusRemarks: string | null;
        latestWorkOrderAt: number;
      }
    >();
    for (const schedule of schedules) {
      const isActive =
        schedule.status === MaintenanceStatus.IN_PROGRESS ||
        schedule.status === MaintenanceStatus.DONE ||
        (schedule.status === MaintenanceStatus.OVERDUE &&
          isOverdueInProgress(schedule.workOrderProgress));
      if (!isActive) continue;

      const estimate = dateOnly(
        schedule.targetDueDate ?? schedule.expectedReturnDate,
      );
      const progress =
        schedule.workOrderProgress &&
        typeof schedule.workOrderProgress === 'object' &&
        !Array.isArray(schedule.workOrderProgress)
          ? (schedule.workOrderProgress as Record<string, unknown>)
          : {};
      const current = details.get(schedule.vehicleId) ?? {
        latestDate: null,
        missingDate: false,
        statusReason: null,
        statusSince: null,
        statusRemarks: null,
        latestWorkOrderAt: -1,
      };
      if (!estimate) current.missingDate = true;
      else if (!current.latestDate || estimate > current.latestDate) {
        current.latestDate = estimate;
      }
      const workOrderAt = (schedule.startedAt ?? schedule.updatedAt).getTime();
      if (workOrderAt >= current.latestWorkOrderAt) {
        current.latestWorkOrderAt = workOrderAt;
        current.statusReason = schedule.title || schedule.workOrderNumber;
        current.statusSince = schedule.startedAt?.toISOString() ?? null;
        current.statusRemarks =
          typeof progress.maintenanceRemarks === 'string'
            ? progress.maintenanceRemarks
            : null;
      }
      details.set(schedule.vehicleId, current);
    }
    const maintenanceDetails = new Map<
      string,
      {
        expectedBackAt: string | null;
        statusReason: string | null;
        statusSince: string | null;
        statusRemarks: string | null;
      }
    >();
    for (const vehicle of maintenanceVehicles) {
      const detail = details.get(vehicle.plateNumber);
      maintenanceDetails.set(vehicle.plateNumber, {
        expectedBackAt:
          detail && !detail.missingDate ? detail.latestDate : null,
        statusReason: detail?.statusReason ?? null,
        statusSince: detail?.statusSince ?? null,
        statusRemarks: detail?.statusRemarks ?? null,
      });
    }
    return maintenanceDetails;
  }

  @ServiceRoute('fleet.read', 'bms', 'vrms')
  @Get('vehicles')
  async vehicles(
    @Query('garageId', new ParseUUIDPipe({ optional: true }))
    garageId: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const rows = await this.prisma.vehicle.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(garageId ? { garageId } : {}),
      },
      orderBy: { plateNumber: 'asc' },
      select: {
        id: true,
        plateNumber: true,
        make: true,
        model: true,
        year: true,
        truckSizeCategory: true,
        dimensions: true,
        capacity: true,
        odometer: true,
        status: true,
        availabilityVersion: true,
        garageId: true,
        updatedAt: true,
      },
    });
    const maintenanceDetails = await this.maintenanceDetails(rows);
    return {
      vehicles: rows.map((vehicle) => ({
        ...vehicle,
        ...(maintenanceDetails.get(vehicle.plateNumber) ?? {
          expectedBackAt: null,
          statusReason: null,
          statusSince: null,
          statusRemarks: null,
        }),
        isAssignable: vehicle.status === 'AVAILABLE',
      })),
    };
  }

  @ServiceRoute('fleet.read', 'bms', 'vrms')
  @Get('vehicles/:id')
  async vehicle(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id, isActive: true, deletedAt: null },
      select: {
        id: true,
        plateNumber: true,
        make: true,
        model: true,
        year: true,
        truckSizeCategory: true,
        dimensions: true,
        capacity: true,
        odometer: true,
        status: true,
        availabilityVersion: true,
        garageId: true,
        updatedAt: true,
      },
    });
    if (!vehicle)
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: 'Vehicle not found.',
      });
    const maintenanceDetails = await this.maintenanceDetails([vehicle]);
    return {
      ...vehicle,
      ...(maintenanceDetails.get(vehicle.plateNumber) ?? {
        expectedBackAt: null,
        statusReason: null,
        statusSince: null,
        statusRemarks: null,
      }),
      isAssignable: vehicle.status === 'AVAILABLE',
    };
  }

  @ServiceRoute('fleet.read', 'bms', 'vrms')
  @Get('garages')
  async garages(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const garages = await this.prisma.garage.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return { garages };
  }

  @ServiceRoute('fleet.read', 'vrms')
  @Get('outsourced-providers')
  async outsourcedProviders(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    const providers = await this.prisma.outsourcedProvider.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        contactPerson: true,
        phone: true,
        address: true,
      },
    });
    return { providers };
  }
}
