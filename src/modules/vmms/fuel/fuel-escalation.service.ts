import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../shared/prisma.service';

const DAY_MS = 86400000;

@Injectable()
export class FuelEscalationService {
  private readonly logger = new Logger(FuelEscalationService.name);
  constructor(private readonly prisma: PrismaService) {}

  // Run often enough that a newly eligible critical escalation is delivered
  // promptly. The stage timestamp is claimed transactionally to prevent repeats.
  @Cron('*/1 * * * *', { timeZone: 'Asia/Manila', waitForCompletion: true })
  async evaluate() {
    try {
      const anomalies = await this.prisma.fuelAnomaly.findMany({
        where: { status: 'OPEN', fillUp: { isVoided: false } },
        include: { vehicle: { select: { plateNumber: true } } },
      });
      const now = new Date();
      for (const anomaly of anomalies) {
        const age = now.getTime() - anomaly.createdAt.getTime();
        const stages = [
          {
            days: 1,
            field: 'notifiedDay1At' as const,
            roles: ['ADMIN', 'OPERATIONS'],
            label: 'Fuel anomaly Day 1 follow-up',
          },
          {
            days: 3,
            field: 'notifiedDay3At' as const,
            roles: ['ADMIN', 'OPERATIONS'],
            label: 'Fuel anomaly Day 3 report due',
          },
          {
            days: 7,
            field: 'notifiedDay7At' as const,
            roles: ['ADMIN', 'OPERATIONS'],
            label: 'Critical fuel anomaly',
          },
        ] as const;
        for (const stage of stages) {
          if (age < stage.days * DAY_MS || anomaly[stage.field]) continue;
          const people = await this.prisma.vmmsPerson.findMany({
            where: {
              isActive: true,
              deleted: false,
              erased: false,
              roles: { hasSome: [...stage.roles] },
            },
            select: { authUserId: true, roles: true, temporaryRoles: true },
          });
          const allowedRoles: readonly string[] = stage.roles;
          const recipients = people.filter((person) =>
            person.roles.some(
              (role) =>
                allowedRoles.includes(role) &&
                !person.temporaryRoles.includes(role),
            ),
          );
          if (!recipients.length) continue;

          await this.prisma.$transaction(async (tx) => {
            // Claim this escalation stage atomically so overlapping workers
            // cannot send duplicate notifications for the same anomaly.
            const claimed = await tx.fuelAnomaly.updateMany({
              where: { id: anomaly.id, status: 'OPEN', [stage.field]: null },
              data: {
                [stage.field]: now,
                ...(stage.days === 7 ? { notifiedLastFollowupAt: now } : {}),
              },
            });
            if (!claimed.count) return;

            // Re-read at send time so Day 3 recipients get the latest note and
            // reports attached after the anomaly was first flagged.
            const current = await tx.fuelAnomaly.findUnique({
              where: { id: anomaly.id },
              include: {
                fillUp: { select: { isVoided: true } },
                attachments: { select: { name: true } },
              },
            });
            if (
              !current ||
              current.status !== 'OPEN' ||
              current.fillUp.isVoided
            )
              return;

            const note =
              current.note?.trim() || 'No resolution note has been entered.';
            const attachmentNames = current.attachments.map(
              (attachment) => attachment.name,
            );
            const reportSummary =
              stage.days >= 3
                ? ` Report attachment${attachmentNames.length === 1 ? '' : 's'}: ${attachmentNames.length ? attachmentNames.join(', ') : 'none uploaded'}. Admin and Operations can review this anomaly in Fuel Management and download available reports.`
                : '';
            const message = `${anomaly.vehicle.plateNumber} has an unresolved fuel-efficiency anomaly (Day ${stage.days}). Operations note: ${note}.${reportSummary}`;
            await tx.notification.createMany({
              data: recipients.map((person) => ({
                userId: person.authUserId,
                title: stage.label,
                message,
                type: stage.days === 7 ? 'critical' : 'warning',
                category: 'FUEL',
                eventCode: 'FUEL_ESCALATION',
                actionType: 'FUEL_MANAGEMENT',
                actionTargetId: anomaly.id,
                dedupeKey: `fuel-escalation:${anomaly.id}:day-${stage.days}:${person.authUserId}`,
              })),
              skipDuplicates: true,
            });
          });
        }

        // Keep a critical anomaly visible after its day-7 notice. Store the
        // last follow-up time so the minutely cron emits at most one per day.
        if (age < 8 * DAY_MS || !anomaly.notifiedDay7At) continue;
        const followupDueAt = new Date(now.getTime() - DAY_MS);
        const lastFollowupAt = anomaly.notifiedLastFollowupAt;
        if (!lastFollowupAt || lastFollowupAt > followupDueAt) continue;

        const people = await this.prisma.vmmsPerson.findMany({
          where: {
            isActive: true,
            deleted: false,
            erased: false,
            roles: { hasSome: ['ADMIN', 'OPERATIONS'] },
          },
          select: { authUserId: true, roles: true, temporaryRoles: true },
        });
        const recipients = people.filter((person) =>
          person.roles.some(
            (role) =>
              ['ADMIN', 'OPERATIONS'].includes(role) &&
              !person.temporaryRoles.includes(role),
          ),
        );
        if (!recipients.length) continue;

        await this.prisma.$transaction(async (tx) => {
          const claimed = await tx.fuelAnomaly.updateMany({
            where: {
              id: anomaly.id,
              status: 'OPEN',
              notifiedDay7At: { not: null },
              notifiedLastFollowupAt: lastFollowupAt,
            },
            data: { notifiedLastFollowupAt: now },
          });
          if (!claimed.count) return;

          const current = await tx.fuelAnomaly.findUnique({
            where: { id: anomaly.id },
            include: {
              fillUp: { select: { isVoided: true } },
              attachments: { select: { name: true } },
            },
          });
          if (
            !current ||
            current.status !== 'OPEN' ||
            current.fillUp.isVoided
          )
            return;

          const day = Math.floor(age / DAY_MS);
          const note =
            current.note?.trim() || 'No resolution note has been entered.';
          const attachmentNames = current.attachments.map(
            (attachment) => attachment.name,
          );
          const reportSummary = ` Report attachment${attachmentNames.length === 1 ? '' : 's'}: ${attachmentNames.length ? attachmentNames.join(', ') : 'none uploaded'}. Admin and Operations can review this anomaly in Fuel Management and download available reports.`;
          const message = `${anomaly.vehicle.plateNumber} has an unresolved fuel-efficiency anomaly (Day ${day}). Operations note: ${note}.${reportSummary}`;
          const followupDay = Math.floor(now.getTime() / DAY_MS);
          await tx.notification.createMany({
            data: recipients.map((person) => ({
              userId: person.authUserId,
              title: `Critical fuel anomaly Day ${day} follow-up`,
              message,
              type: 'critical',
              category: 'FUEL',
              eventCode: 'FUEL_ESCALATION',
              actionType: 'FUEL_MANAGEMENT',
              actionTargetId: anomaly.id,
              dedupeKey: `fuel-escalation:${anomaly.id}:daily-${followupDay}:${person.authUserId}`,
            })),
            skipDuplicates: true,
          });
        });
      }
    } catch (error) {
      this.logger.error(
        'Fuel anomaly escalation failed.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
