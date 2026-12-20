import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../shared/prisma.service';
import {
  VehiclesService,
  type VehicleAuditActor,
} from '../../vehicles/vehicles.service';

type HandoffType =
  | 'TRIP_ODOMETER'
  | 'UTILIZATION_SUMMARY'
  | 'PRE_TRIP_DEFECT'
  | 'POST_TRIP_DEFECT';

const PRE_TRIP_SEVERITY_BY_VERSION: Record<
  string,
  Record<string, 'HIGH' | 'CRITICAL'>
> = {
  'bms-pretrip-v1': {
    TIRES_VISIBLE_CONDITION: 'CRITICAL',
    WHEELS_VISIBLE_CONDITION: 'CRITICAL',
    BRAKE_OPERATION_WARNING: 'CRITICAL',
    STEERING_OPERATION_WARNING: 'CRITICAL',
    VISIBLE_FLUID_LEAKS: 'CRITICAL',
    FUEL_EXHAUST_WARNING: 'CRITICAL',
    ENGINE_WARNING_OPERATION: 'HIGH',
    COOLING_SYSTEM_WARNING: 'HIGH',
    LIGHTS_HORN_ELECTRICAL: 'HIGH',
    VISIBILITY_MIRRORS_WIPERS: 'HIGH',
    CAB_RESTRAINTS_LOAD: 'HIGH',
    SAFETY_EQUIPMENT_PRESENT: 'HIGH',
  },
};

const POST_TRIP_SEVERITY_BY_VERSION: Record<
  string,
  Record<string, 'HIGH' | 'CRITICAL'>
> = {
  // Reuse only the pre-trip item codes whose meaning and severity remain identical.
  'bms-posttrip-v1': PRE_TRIP_SEVERITY_BY_VERSION['bms-pretrip-v1'],
};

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

function contentHash(payload: Record<string, unknown>): string {
  const content = { ...payload };
  delete content.eventId;
  return createHash('sha256').update(canonical(content)).digest('hex');
}

function isUtcInstant(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  )
    return false;
  const parsed = new Date(value);
  const expected = value.includes('.')
    ? value.replace(
        /\.(\d{1,3})Z$/,
        (_, fraction: string) => `.${fraction.padEnd(3, '0')}Z`,
      )
    : value.replace(/Z$/, '.000Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === expected;
}

function validDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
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
    if (
      type === 'TRIP_ODOMETER' &&
      (!isUtcInstant(payload.completedAt) ||
        typeof payload.tripId !== 'string' ||
        !payload.tripId.trim())
    ) {
      throw new BadRequestException(
        'Trip odometer evidence requires a trip ID and UTC completion timestamp.',
      );
    }
    if (type === 'PRE_TRIP_DEFECT' || type === 'POST_TRIP_DEFECT') {
      const version = payload.checklistVersion;
      const severityByVersion =
        type === 'PRE_TRIP_DEFECT'
          ? PRE_TRIP_SEVERITY_BY_VERSION
          : POST_TRIP_SEVERITY_BY_VERSION;
      const allowedCodes =
        typeof version === 'string' ? severityByVersion[version] : undefined;
      const failedItems = payload.failedItems;
      if (
        !isUtcInstant(payload.completedAt) ||
        typeof payload.inspectionId !== 'string' ||
        !payload.inspectionId.trim() ||
        typeof payload.tripId !== 'string' ||
        !payload.tripId.trim() ||
        !allowedCodes ||
        !Array.isArray(failedItems) ||
        failedItems.length < 1 ||
        failedItems.length > 100
      )
        throw new BadRequestException(
          'Inspection evidence has an invalid inspection, checklist version, or completion timestamp.',
        );
      const seenCodes = new Set<string>();
      for (const item of failedItems) {
        if (!item || typeof item !== 'object' || Array.isArray(item))
          throw new BadRequestException('Each failed item must be an object.');
        const candidate = item as Record<string, unknown>;
        const expectedSeverity =
          typeof candidate.itemCode === 'string'
            ? allowedCodes[candidate.itemCode]
            : undefined;
        if (
          !expectedSeverity ||
          candidate.severity !== expectedSeverity ||
          seenCodes.has(candidate.itemCode as string) ||
          (candidate.note !== undefined &&
            (typeof candidate.note !== 'string' || candidate.note.length > 500))
        )
          throw new BadRequestException(
            'Inspection evidence contains an unknown, duplicate, or incorrectly classified failed item.',
          );
        seenCodes.add(candidate.itemCode as string);
      }
    }
    if (type === 'UTILIZATION_SUMMARY') {
      const start = payload.periodStart;
      const end = payload.periodEnd;
      if (
        typeof start !== 'string' ||
        typeof end !== 'string' ||
        !validDateOnly(start) ||
        !validDateOnly(end) ||
        !isUtcInstant(payload.generatedAt) ||
        start > end
      )
        throw new BadRequestException(
          'Utilization period must be valid YYYY-MM-DD dates in ascending order.',
        );
    }
    const hash = createHash('sha256').update(canonical(payload)).digest('hex');
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bms-handoff:event:${eventId.toLowerCase()}`}, 0))`;
        const isInspectionDefect =
          type === 'PRE_TRIP_DEFECT' || type === 'POST_TRIP_DEFECT';
        const sourceRecordId =
          type === 'TRIP_ODOMETER'
            ? String(payload.tripId)
            : isInspectionDefect
              ? String(payload.inspectionId)
              : undefined;
        if (sourceRecordId) {
          const sourceType = isInspectionDefect
            ? 'INSPECTION_DEFECT'
            : 'TRIP_ODOMETER';
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bms-handoff:source:${sourceType}:${sourceRecordId}`}, 0))`;
        }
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
            return {
              accepted: true,
              duplicate: true,
              id: existing.id,
              status: existing.status,
            };
          throw new ConflictException({
            code: 'EVENT_ID_REUSED',
            message: 'This event ID was already used with a different payload.',
          });
        }

        if (sourceRecordId) {
          const sourceRows = await tx.$queryRaw<
            Array<{
              id: string;
              vehicle_id: string;
              payload: Record<string, unknown>;
              status: string;
            }>
          >`
          SELECT id, vehicle_id, payload, status
          FROM bms_operational_handoffs
          WHERE handoff_type ${isInspectionDefect ? Prisma.raw("IN ('PRE_TRIP_DEFECT', 'POST_TRIP_DEFECT')") : Prisma.raw("= 'TRIP_ODOMETER'")}
            AND payload->>${type === 'TRIP_ODOMETER' ? 'tripId' : 'inspectionId'} = ${sourceRecordId}
          ORDER BY received_at ASC
          LIMIT 1
        `;
          const priorSource = sourceRows[0];
          if (priorSource) {
            if (
              priorSource.vehicle_id === vmmsVehicleId &&
              contentHash(priorSource.payload) === contentHash(payload)
            ) {
              return {
                accepted: true,
                duplicate: true,
                id: priorSource.id,
                status: priorSource.status,
              };
            }
            throw new ConflictException({
              code: 'SOURCE_RECORD_REUSED',
              message:
                'This BMS trip or inspection was already received with different content.',
            });
          }
        }

        const vehicle = await tx.vehicle.findFirst({
          where: {
            id: vmmsVehicleId,
            isActive: true,
            deletedAt: null,
          },
          select: { id: true, plateNumber: true },
        });
        if (!vehicle)
          throw new NotFoundException('Active VMMS vehicle not found.');

        if (summary) {
          const latest = await tx.bmsOperationalHandoff.findFirst({
            where: { handoffType: type, summaryId: summary.id },
            orderBy: { revision: 'desc' },
          });
          if (latest && latest.revision === summary.revision) {
            if (latest.payloadHash === hash)
              return {
                accepted: true,
                duplicate: true,
                id: latest.id,
                status: latest.status,
              };
            throw new ConflictException({
              code: 'SUMMARY_REVISION_REUSED',
              message:
                'This summary revision was already used with different data.',
            });
          }
          if (latest && summary.revision < (latest.revision ?? 0))
            return {
              accepted: true,
              duplicate: true,
              stale: true,
              id: latest.id,
              status: latest.status,
            };
          if (latest) {
            const superseded = await tx.bmsOperationalHandoff.findMany({
              where: {
                handoffType: type,
                summaryId: summary.id,
                status: { in: ['PENDING', 'CONFIRMED'] },
              },
              select: { id: true, status: true, revision: true },
            });
            await tx.bmsOperationalHandoff.updateMany({
              where: {
                handoffType: type,
                summaryId: summary.id,
                status: { in: ['PENDING', 'CONFIRMED'] },
              },
              data: { status: 'SUPERSEDED' },
            });
            if (superseded.length) {
              await tx.workflowHistoryEvent.createMany({
                data: superseded.map((item) => ({
                  subjectType: 'BMS_HANDOFF',
                  subjectId: item.id,
                  eventType: 'SUPERSEDED',
                  source: 'BMS',
                  fromStatus: item.status,
                  toStatus: 'SUPERSEDED',
                  details: {
                    revision: item.revision,
                    supersededByRevision: summary.revision,
                  },
                })),
              });
            }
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
        await tx.workflowHistoryEvent.create({
          data: {
            subjectType: 'BMS_HANDOFF',
            subjectId: row.id,
            eventType: 'RECEIVED',
            source: 'BMS',
            toStatus: 'PENDING',
            details: {
              handoffType: type,
              vehiclePlate: vehicle.plateNumber,
              eventId: eventId.toLowerCase(),
              payload: payload as Prisma.InputJsonObject,
            },
          },
        });
        if (
          type === 'TRIP_ODOMETER' ||
          type === 'PRE_TRIP_DEFECT' ||
          type === 'POST_TRIP_DEFECT'
        ) {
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
            const isPostTrip = type === 'POST_TRIP_DEFECT';
            await tx.notification.createMany({
              data: eligible.map((person) => ({
                userId: person.authUserId,
                title: isOdometer
                  ? 'BMS trip odometer evidence received'
                  : isPostTrip
                    ? 'BMS post-trip defect report received'
                    : 'BMS pre-trip defect report received',
                message: isOdometer
                  ? `${vehicle.plateNumber} has a completed-trip odometer reading${typeof odometerKm === 'number' ? ` of ${odometerKm.toLocaleString()} km` : ''} awaiting Operations review. The vehicle master reading has not changed.`
                  : `${vehicle.plateNumber} has failed ${isPostTrip ? 'post-trip' : 'pre-trip'} inspection evidence awaiting Operations review.`,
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
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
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
      throw new BadRequestException(
        'A review reason is required for this decision.',
      );
    return this.prisma.$transaction(
      async (tx) => {
        const handoff = await tx.bmsOperationalHandoff.findFirst({
          where: { id, status: 'PENDING' },
        });
        if (!handoff)
          throw new ConflictException('This BMS handoff was already reviewed.');
        if (
          handoff.handoffType === 'TRIP_ODOMETER' &&
          decision === 'CONFIRMED'
        ) {
          const payload = handoff.payload as Record<string, unknown>;
          const reading = payload.odometerKm;
          if (typeof reading !== 'number' || !Number.isSafeInteger(reading))
            throw new ConflictException(
              'The stored odometer evidence is invalid.',
            );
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
        await tx.workflowHistoryEvent.create({
          data: {
            subjectType: 'BMS_HANDOFF',
            subjectId: handoff.id,
            eventType: decision,
            actorId: actor.sub,
            actorEmail: actor.email,
            actorRole: 'OPERATIONS',
            reason: reason.trim(),
            fromStatus: 'PENDING',
            toStatus: decision,
            details: { handoffType: handoff.handoffType },
          },
        });
        return tx.bmsOperationalHandoff.findUnique({ where: { id } });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
