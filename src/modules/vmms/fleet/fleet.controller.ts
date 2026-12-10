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

  private async expectedBackDates(
    vehicles: Array<{ plateNumber: string; status: VehicleStatus }>,
  ) {
    const maintenanceVehicles = vehicles.filter(
      (vehicle) => vehicle.status === VehicleStatus.UNDER_MAINTENANCE,
    );
    if (!maintenanceVehicles.length) return new Map<string, string | null>();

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
        targetDueDate: true,
        expectedReturnDate: true,
      },
    });
    const estimates = new Map<
      string,
      { latestDate: string | null; missingDate: boolean }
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
      const current = estimates.get(schedule.vehicleId) ?? {
        latestDate: null,
        missingDate: false,
      };
      if (!estimate) current.missingDate = true;
      else if (!current.latestDate || estimate > current.latestDate) {
        current.latestDate = estimate;
      }
      estimates.set(schedule.vehicleId, current);
    }
    const expectedBackDates = new Map<string, string | null>();
    for (const vehicle of maintenanceVehicles) {
      const estimate = estimates.get(vehicle.plateNumber);
      expectedBackDates.set(
        vehicle.plateNumber,
        estimate && !estimate.missingDate ? estimate.latestDate : null,
      );
    }
    return expectedBackDates;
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
        capacity: true,
        odometer: true,
        status: true,
        availabilityVersion: true,
        garageId: true,
        updatedAt: true,
      },
    });
    const expectedBackDates = await this.expectedBackDates(rows);
    return {
      vehicles: rows.map((vehicle) => ({
        ...vehicle,
        expectedBackAt: expectedBackDates.get(vehicle.plateNumber) ?? null,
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
    const expectedBackDates = await this.expectedBackDates([vehicle]);
    return {
      ...vehicle,
      expectedBackAt: expectedBackDates.get(vehicle.plateNumber) ?? null,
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
