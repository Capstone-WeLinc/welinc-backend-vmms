import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../../../shared/prisma.service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const dateOnly = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;

@Injectable()
export class BmsMaintenanceScheduleFeedService {
  constructor(private readonly prisma: PrismaService) {}

  async list(cursor?: string, limitText?: string) {
    if (cursor && !UUID_PATTERN.test(cursor)) {
      throw new BadRequestException(
        'cursor must be a maintenance schedule UUID.',
      );
    }
    const limit = limitText === undefined ? 100 : Number(limitText);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('limit must be an integer from 1 to 100.');
    }

    const schedules = await this.prisma.maintenanceSchedule.findMany({
      where: cursor ? { id: { gt: cursor } } : undefined,
      orderBy: { id: 'asc' },
      take: limit + 1,
      select: {
        id: true,
        bmsFeedVersion: true,
        workOrderNumber: true,
        vehicleId: true,
        startDate: true,
        targetDueDate: true,
        expectedReturnDate: true,
        status: true,
        deletedAt: true,
        updatedAt: true,
      },
    });
    const hasMore = schedules.length > limit;
    const page = schedules.slice(0, limit);
    const plates = [...new Set(page.map((schedule) => schedule.vehicleId))];
    const vehicles = plates.length
      ? await this.prisma.vehicle.findMany({
          where: {
            OR: plates.map((plateNumber) => ({
              plateNumber: {
                equals: plateNumber,
                mode: 'insensitive' as const,
              },
            })),
          },
          select: { id: true, plateNumber: true },
        })
      : [];
    const vehiclesByPlate = new Map<string, typeof vehicles>();
    for (const vehicle of vehicles) {
      const key = vehicle.plateNumber.trim().toUpperCase();
      const matches = vehiclesByPlate.get(key) ?? [];
      matches.push(vehicle);
      vehiclesByPlate.set(key, matches);
    }

    const terminalStatuses = new Set(['CANCELLED', 'COMPLETED']);
    const unresolvedSchedules = page.filter((schedule) => {
      if (schedule.deletedAt || terminalStatuses.has(schedule.status))
        return false;
      return (
        vehiclesByPlate.get(schedule.vehicleId.trim().toUpperCase())?.length !==
        1
      );
    });
    if (unresolvedSchedules.length) {
      throw new ServiceUnavailableException({
        code: 'VMMS_SCHEDULE_VEHICLE_UNRESOLVED',
        message:
          'VMMS cannot publish this schedule page because an active maintenance schedule has a missing or ambiguous vehicle record.',
        scheduleIds: unresolvedSchedules.map((schedule) => schedule.id),
      });
    }

    return {
      items: page.map((schedule) => {
        const vehicle = vehiclesByPlate.get(
          schedule.vehicleId.trim().toUpperCase(),
        )?.[0];
        return {
          scheduleId: schedule.id,
          version: schedule.bmsFeedVersion,
          workOrderNumber: schedule.workOrderNumber,
          vehicleId: vehicle?.id ?? null,
          vehiclePlate: schedule.vehicleId,
          serviceDate: dateOnly(
            schedule.targetDueDate ??
              schedule.expectedReturnDate ??
              schedule.startDate,
          ),
          startDate: dateOnly(schedule.startDate),
          targetDueDate: dateOnly(schedule.targetDueDate),
          expectedReturnDate: dateOnly(schedule.expectedReturnDate),
          status: schedule.status,
          deletedAt: schedule.deletedAt?.toISOString() ?? null,
          updatedAt: schedule.updatedAt.toISOString(),
        };
      }),
      nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
