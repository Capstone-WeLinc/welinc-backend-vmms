import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../shared/prisma.service';
import { VehiclesService, type VehicleAuditActor } from '../../vehicles/vehicles.service';

type HandoffType = 'TRIP_ODOMETER' | 'UTILIZATION_SUMMARY' | 'PRE_TRIP_DEFECT';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

@Injectable()
export class BmsOperationalHandoffsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vehicles: VehiclesService,
  ) {}

  receive(
    type: HandoffType,
    eventId: string,
    vmmsVehicleId: string,
    payload: Record<string, unknown>,
    summary?: { id: string; revision: number },
  ) {
    if (type === 'UTILIZATION_SUMMARY') {
      const start = payload.periodStart;
      const end = payload.periodEnd;
      if (
        typeof start !== 'string' ||
        typeof end !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
        Number.isNaN(Date.parse(`${start}T00:00:00Z`)) ||
        Number.isNaN(Date.parse(`${end}T00:00:00Z`)) ||
        start > end
      )
        throw new BadRequestException('Utilization period must be valid YYYY-MM-DD dates in ascending order.');
    }
    const hash = createHash('sha256').update(canonical(payload)).digest('hex');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bms-handoff:event:${eventId.toLowerCase()}`}, 0))`;
      if (summary) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bms-handoff:summary:${summary.id}`}, 0))`;
      }
      const existing = await tx.bmsOperationalHandoff.findUnique({
        where: { eventId: eventId.toLowerCase() },
      });
      if (existing) {
        if (
          existing.handoffType === type &&
          existing.vehicleId === vmmsVehicleId.toLowerCase() &&
          existing.payloadHash === hash
        )
          return { accepted: true, duplicate: true, id: existing.id, status: existing.status };
        throw new ConflictException({
          code: 'EVENT_ID_REUSED',
          message: 'This event ID was already used with a different payload.',
        });
      }

      const vehicle = await tx.vehicle.findFirst({
        where: {
          id: vmmsVehicleId,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true, plateNumber: true },
      });
      if (!vehicle) throw new NotFoundException('Active VMMS vehicle not found.');

      if (summary) {
        const latest = await tx.bmsOperationalHandoff.findFirst({
          where: { handoffType: type, summaryId: summary.id },
          orderBy: { revision: 'desc' },
        });
        if (latest && latest.revision === summary.revision) {
          if (latest.payloadHash === hash)
            return { accepted: true, duplicate: true, id: latest.id, status: latest.status };
          throw new ConflictException({
            code: 'SUMMARY_REVISION_REUSED',
            message: 'This summary revision was already used with different data.',
          });
        }
        if (latest && summary.revision < (latest.revision ?? 0))
          return { accepted: true, duplicate: true, stale: true, id: latest.id, status: latest.status };
        if (latest) {
          await tx.bmsOperationalHandoff.updateMany({
            where: {
              handoffType: type,
              summaryId: summary.id,
              status: { in: ['PENDING', 'CONFIRMED'] },
            },
            data: { status: 'SUPERSEDED' },
          });
        }
      }

      const row = await tx.bmsOperationalHandoff.create({
        data: {
          eventId: eventId.toLowerCase(),
          handoffType: type,
          vehicleId: vmmsVehicleId.toLowerCase(),
          summaryId: summary?.id,
          revision: summary?.revision,
          payload: payload as Prisma.InputJsonObject,
          payloadHash: hash,
        },
        select: { id: true, status: true },
      });
      if (type === 'TRIP_ODOMETER' || type === 'PRE_TRIP_DEFECT') {
        const recipients = await tx.vmmsPerson.findMany({
          where: {
            isActive: true,
            deleted: false,
            erased: false,
            roles: { hasSome: ['ADMIN', 'OPERATIONS'] },
          },
          select: { authUserId: true, roles: true, temporaryRoles: true },
        });
        const eligible = recipients.filter((person) =>
          person.roles.some(
            (role) =>
              ['ADMIN', 'OPERATIONS'].includes(role) &&
              !person.temporaryRoles.includes(role),
          ),
        );
        if (eligible.length) {
          const odometerKm = payload.odometerKm;
          const isOdometer = type === 'TRIP_ODOMETER';
          await tx.notification.createMany({
            data: eligible.map((person) => ({
              userId: person.authUserId,
              title: isOdometer
                ? 'BMS trip odometer evidence received'
                : 'BMS pre-trip defect report received',
              message: isOdometer
                ? `${vehicle.plateNumber} has a completed-trip odometer reading${typeof odometerKm === 'number' ? ` of ${odometerKm.toLocaleString()} km` : ''} awaiting Operations review. The vehicle master reading has not changed.`
                : `${vehicle.plateNumber} has failed pre-trip inspection evidence awaiting Operations review.`,
              type: 'info',
              category: 'INTEGRATION',
              eventCode: isOdometer
                ? 'BMS_ODOMETER_REVIEW'
                : 'BMS_DEFECT_REVIEW',
              actionType: 'BMS_HANDOFF',
              actionTargetId: row.id,
              dedupeKey: `bms-handoff:${eventId.toLowerCase()}:${person.authUserId}`,
            })),
            skipDuplicates: true,
          });
        }
      }
      return { accepted: true, duplicate: false, ...row };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async pending(type?: HandoffType) {
    const records = await this.prisma.bmsOperationalHandoff.findMany({
      where: { status: 'PENDING', ...(type ? { handoffType: type } : {}) },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: 100,
      include: { vehicle: { select: { plateNumber: true } } },
    });
    return records.map(({ vehicle, ...record }) => ({
      ...record,
      vehiclePlate: vehicle.plateNumber,
    }));
  }

  async decide(
    id: string,
    decision: 'CONFIRMED' | 'DISMISSED',
    reason: string | undefined,
    actor: VehicleAuditActor,
  ) {
    if (!reason?.trim())
      throw new BadRequestException('A review reason is required for this decision.');
    return this.prisma.$transaction(async (tx) => {
      const handoff = await tx.bmsOperationalHandoff.findFirst({
        where: { id, status: 'PENDING' },
      });
      if (!handoff)
        throw new ConflictException('This BMS handoff was already reviewed.');
      if (handoff.handoffType === 'TRIP_ODOMETER' && decision === 'CONFIRMED') {
        const payload = handoff.payload as Record<string, unknown>;
        const reading = payload.odometerKm;
        if (typeof reading !== 'number' || !Number.isSafeInteger(reading))
          throw new ConflictException('The stored odometer evidence is invalid.');
        await this.vehicles.applyOdometerEvidenceInTransaction(
          tx,
          handoff.vehicleId,
          reading,
          actor,
        );
      }
      const result = await tx.bmsOperationalHandoff.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: decision,
          decisionReason: reason?.trim() || null,
          reviewedById: actor.sub,
          reviewedAt: new Date(),
        },
      });
      if (result.count !== 1)
        throw new ConflictException('This BMS handoff was already reviewed.');
      return tx.bmsOperationalHandoff.findUnique({ where: { id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
