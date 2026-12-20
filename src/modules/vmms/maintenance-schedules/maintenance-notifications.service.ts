import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../shared/prisma.service';
import { scheduleEvents, ScheduleEvent } from './schedule-events';
import { scheduleDue } from './schedule-due';

const DAY_MS = 86_400_000;

function manilaDay(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function calendarDaysBetween(from: string, to: string): number | null {
  const fromTime = Date.parse(`${from}T00:00:00Z`);
  const toTime = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime)) return null;
  return Math.floor((toTime - fromTime) / DAY_MS);
}

function daysOverdueFor(
  schedule: Parameters<typeof scheduleDue>[0] & {
    workOrderProgress?: unknown;
    updatedAt?: Date;
  },
  now = new Date(),
): number | null {
  const today = manilaDay(now);
  const dueDate = scheduleDue(schedule).dueDate;
  if (dueDate && dueDate < today) {
    return calendarDaysBetween(dueDate, today);
  }

  const progress =
    schedule.workOrderProgress &&
    typeof schedule.workOrderProgress === 'object' &&
    !Array.isArray(schedule.workOrderProgress)
      ? (schedule.workOrderProgress as Record<string, unknown>)
      : {};
  const overdueAt =
    typeof progress.overdueAt === 'string'
      ? new Date(progress.overdueAt)
      : schedule.updatedAt;
  if (!overdueAt || !Number.isFinite(overdueAt.getTime())) return null;
  const overdueDay = manilaDay(overdueAt);
  return Math.max(1, calendarDaysBetween(overdueDay, today) ?? 1);
}

function overdueAge(days: number | null): string {
  return days == null
    ? 'Maintenance is overdue'
    : `Maintenance is ${days} ${days === 1 ? 'day' : 'days'} overdue`;
}

@Injectable()
export class MaintenanceNotificationsService {
  private readonly logger = new Logger(MaintenanceNotificationsService.name);
  constructor(private readonly prisma: PrismaService) {}

  @Cron('*/1 * * * *', { waitForCompletion: true })
  async evaluate() {
    try {
      const schedules = await this.prisma.maintenanceSchedule.findMany({
        where: {
          deletedAt: null,
          status: { notIn: ['COMPLETED', 'CANCELLED'] },
        },
      });
      const vehicles = await this.prisma.vehicle.findMany({
        where: { deletedAt: null },
        select: { id: true, plateNumber: true, odometer: true },
      });
      const readings = new Map(
        vehicles.flatMap(
          (v) =>
            [
              [v.id, v.odometer],
              [v.plateNumber, v.odometer],
            ] as [string, number][],
        ),
      );
      const descriptions: Record<ScheduleEvent, string> = {
        CREATED: 'A maintenance work order has been assigned to you',
        DUE: 'Maintenance is due',
        OVERDUE: 'Maintenance is overdue',
        ODOMETER_BUFFER: 'Maintenance is approaching its odometer limit',
      };
      for (const schedule of schedules) {
        const recipientIds = new Set<string>();
        if (schedule.assignedMechanicId) {
          const mechanics = await this.prisma.vmmsPerson.findMany({
            where: {
              authUserId: schedule.assignedMechanicId,
              isActive: true,
              deleted: false,
              erased: false,
              roles: { has: 'MECHANIC' },
            },
            select: { authUserId: true, temporaryRoles: true },
          });
          const mechanic = mechanics.find(
            (recipient) => !recipient.temporaryRoles.includes('MECHANIC'),
          );
          if (mechanic) recipientIds.add(mechanic.authUserId);
        }
        if (schedule.chiefMechanicId) {
          const chiefs = await this.prisma.vmmsPerson.findMany({
            where: {
              authUserId: schedule.chiefMechanicId,
              isActive: true,
              deleted: false,
              erased: false,
              roles: { has: 'CHIEF_MECHANIC' },
            },
            select: { authUserId: true, temporaryRoles: true },
          });
          const chief = chiefs.find(
            (recipient) => !recipient.temporaryRoles.includes('CHIEF_MECHANIC'),
          );
          if (chief) recipientIds.add(chief.authUserId);
        }
        if (!recipientIds.size) continue;
        for (const kind of scheduleEvents(
          schedule,
          readings.get(schedule.vehicleId) ?? null,
        )) {
          const message = `${kind === 'OVERDUE' ? overdueAge(daysOverdueFor(schedule)) : descriptions[kind]}: ${schedule.title} (${schedule.vehicleId}).`;
          for (const userId of recipientIds) {
            await this.prisma.maintenanceNotification.upsert({
              where: {
                userId_scheduleId_kind: {
                  userId,
                  scheduleId: schedule.id,
                  kind,
                },
              },
              create: {
                userId,
                scheduleId: schedule.id,
                kind,
                message,
                channelsQueuedAt: null,
              },
              update: kind === 'OVERDUE' ? { message } : {},
            });
          }
        }
      }
    } catch (error) {
      this.logger.error(
        'Maintenance notification evaluation failed; check database migrations and connectivity.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  // Check threshold escalations frequently so newly urgent items do not sit
  // until the next daily report run. Stable dedupe keys make retries safe.
  @Cron('*/1 * * * *', { timeZone: 'Asia/Manila', waitForCompletion: true })
  async evaluateOverdueEscalations() {
    try {
      const evaluationTime = new Date();
      const overdue = await this.prisma.maintenanceSchedule.findMany({
        where: { deletedAt: null, status: 'OVERDUE' },
      });
      const people = await this.prisma.vmmsPerson.findMany({
        where: { isActive: true, deleted: false, erased: false },
        select: {
          authUserId: true,
          name: true,
          email: true,
          roles: true,
          temporaryRoles: true,
        },
      });
      const stages = [
        {
          days: 1,
          roles: ['CHIEF_MECHANIC'],
          title: 'Maintenance overdue follow-up',
          critical: false,
        },
        {
          days: 3,
          roles: ['ADMIN', 'OPERATIONS'],
          title: 'Maintenance overdue escalation',
          critical: false,
        },
        {
          days: 7,
          roles: ['ADMIN', 'OPERATIONS', 'CHIEF_MECHANIC', 'MECHANIC'],
          title: 'Critical maintenance escalation',
          critical: true,
        },
      ] as const;

      for (const schedule of overdue) {
        const daysOverdue = daysOverdueFor(schedule, evaluationTime);
        if (daysOverdue == null || daysOverdue < 1) continue;
        for (const stage of stages) {
          if (daysOverdue < stage.days) continue;
          // The schedule assignment is authoritative for its mechanic and chief. Use those IDs directly so a stale or missing person snapshot cannot drop the assigned recipients.
          const recipientIds = new Set<string>(
            [schedule.assignedMechanicId, schedule.chiefMechanicId].filter(
              (userId): userId is string => Boolean(userId),
            ),
          );
          if (!schedule.chiefMechanicId && schedule.chiefMechanic?.trim()) {
            const legacyChiefLabel = schedule.chiefMechanic
              .trim()
              .toLowerCase();
            const legacyChiefMatches = people.filter(
              (person) =>
                person.roles.includes('CHIEF_MECHANIC') &&
                !person.temporaryRoles.includes('CHIEF_MECHANIC') &&
                [person.name, person.email].some(
                  (value) => value?.trim().toLowerCase() === legacyChiefLabel,
                ),
            );
            if (legacyChiefMatches.length === 1) {
              recipientIds.add(legacyChiefMatches[0].authUserId);
            }
          }
          const recipients = people.filter((person) => {
            const stageRecipient = person.roles.some(
              (role) =>
                (stage.roles as readonly string[]).includes(role) &&
                !person.temporaryRoles.includes(role) &&
                (role !== 'CHIEF_MECHANIC' ||
                  person.authUserId === schedule.chiefMechanicId) &&
                (role !== 'MECHANIC' ||
                  person.authUserId === schedule.assignedMechanicId),
            );
            return stageRecipient;
          });
          for (const recipient of recipients) {
            recipientIds.add(recipient.authUserId);
          }
          if (!recipientIds.size) continue;
          const workOrder = schedule.workOrderNumber || schedule.title;
          await this.prisma.notification.createMany({
            data: [...recipientIds].map((userId) => ({
              userId,
              maintenanceScheduleId: schedule.id,
              title: stage.title,
              message: `${stage.critical ? 'Critical: ' : ''}${workOrder} is ${daysOverdue} ${daysOverdue === 1 ? 'day' : 'days'} overdue. The work-order status remains ${schedule.status}.`,
              type: stage.critical ? 'critical' : 'warning',
              category: 'MAINTENANCE',
              eventCode: 'MAINTENANCE_ESCALATION',
              actionType: 'MAINTENANCE_SCHEDULE',
              actionTargetId: schedule.id,
              dedupeKey: `maintenance-escalation:${schedule.id}:day-${stage.days}:${userId}`,
            })),
            skipDuplicates: true,
          });
        }
      }
    } catch (error) {
      this.logger.error(
        'Maintenance overdue escalation failed.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async list(userId: string) {
    return this.prisma.maintenanceNotification.findMany({
      where: {
        userId,
        schedule: {
          deletedAt: null,
          OR: [{ assignedMechanicId: userId }, { chiefMechanicId: userId }],
        },
      },
      select: {
        id: true,
        scheduleId: true,
        kind: true,
        message: true,
        createdAt: true,
        readAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async markRead(userId: string, id: string) {
    const result = await this.prisma.maintenanceNotification.updateMany({
      where: {
        id,
        userId,
        readAt: null,
        schedule: {
          deletedAt: null,
          OR: [{ assignedMechanicId: userId }, { chiefMechanicId: userId }],
        },
      },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }
}
