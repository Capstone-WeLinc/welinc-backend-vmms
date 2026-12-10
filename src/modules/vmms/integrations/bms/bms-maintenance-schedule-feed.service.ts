import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../shared/prisma.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const dateOnly = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;

@Injectable()
export class BmsMaintenanceScheduleFeedService {
  constructor(private readonly prisma: PrismaService) {}

  async list(cursor?: string, limitText?: string) {
    if (cursor && !UUID_PATTERN.test(cursor)) {
      throw new BadRequestException('cursor must be a maintenance schedule UUID.');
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
          where: { plateNumber: { in: plates } },
          select: { id: true, plateNumber: true },
        })
      : [];
    const vehicleByPlate = new Map(
      vehicles.map((vehicle) => [vehicle.plateNumber.toUpperCase(), vehicle]),
    );

    return {
      items: page.map((schedule) => {
        const vehicle = vehicleByPlate.get(schedule.vehicleId.toUpperCase());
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
      nextCursor: hasMore ? page.at(-1)?.id ?? null : null,
    };
  }
}
