import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../shared/prisma.service';
import { VrmsVehicleRegisterRequestDto } from './vrms-vehicle-register-request.dto';

@Injectable()
export class VrmsVehicleRegisterRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async receive(event: VrmsVehicleRegisterRequestDto) {
    const eventId = event.eventId.toLowerCase();
    const requestId = event.requestId.toLowerCase();
    const plateNumber = event.plateNumber.trim();
    const normalizedPlate = plateNumber.toUpperCase().replace(/\s+/g, '');
    const model = event.model.trim();
    const requestedByName = event.requestedByName.trim();
    const note = event.note?.trim() || null;
    const occurredAt = new Date(event.occurredAt);
    if (!normalizedPlate || !model || !requestedByName) {
      throw new BadRequestException(
        'Plate, model and requester name are required.',
      );
    }
    if (!/(Z|\+00:00)$/i.test(event.occurredAt)) {
      throw new BadRequestException('occurredAt must be a UTC timestamp.');
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${`vehicle-register:${requestId}`}, 0))
        `;
          await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${`vehicle-register-plate:${normalizedPlate}`}, 0))
        `;
          const byRequest = await tx.vrmsVehicleRegisterRequest.findUnique({
            where: { requestId },
          });
          const byEvent = await tx.vrmsVehicleRegisterRequest.findUnique({
            where: { eventId },
          });
          const existing = byRequest ?? byEvent;
          if (existing) {
            if (
              existing.requestId === requestId &&
              existing.eventId === eventId &&
              existing.plateNumber === plateNumber &&
              existing.model === model &&
              existing.garageId ===
                (event.vmmsGarageId?.toLowerCase() ?? null) &&
              existing.note === note &&
              existing.requestedByName === requestedByName &&
              existing.occurredAt.getTime() === occurredAt.getTime()
            )
              return { accepted: true, duplicate: true };
            throw new ConflictException({
              code: 'REGISTER_REQUEST_ID_REUSED',
              message:
                'A registration request ID was reused with different content.',
            });
          }
          const pending = await tx.vrmsVehicleRegisterRequest.findFirst({
            where: { normalizedPlate, status: 'WAITING' },
            select: { requestId: true },
          });
          if (pending) {
            throw new ConflictException({
              code: 'REGISTER_REQUEST_PENDING',
              message:
                'A registration request for this plate is already waiting.',
            });
          }
          const garageId = event.vmmsGarageId?.toLowerCase() ?? null;
          if (
            garageId &&
            !(await tx.garage.findFirst({
              where: { id: garageId, isActive: true, deletedAt: null },
              select: { id: true },
            }))
          ) {
            throw new ConflictException({
              code: 'GARAGE_NOT_FOUND',
              message: 'The requested garage was not found.',
            });
          }
          await tx.vrmsVehicleRegisterRequest.create({
            data: {
              eventId,
              requestId,
              plateNumber,
              normalizedPlate,
              model,
              garageId,
              note,
              requestedByName,
              occurredAt,
            },
          });
          await tx.workflowHistoryEvent.create({
            data: {
              subjectType: 'VRMS_REGISTER_REQUEST',
              subjectId: requestId,
              eventType: 'RECEIVED',
              source: 'VRMS',
              toStatus: 'WAITING',
              details: { plateNumber, model, requestedByName },
            },
          });
          return { accepted: true, duplicate: false };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        throw new ConflictException(
          'The registration request conflicted with another update. Retry the same request.',
        );
      }
      throw error;
    }
  }

  pending() {
    return this.prisma.vrmsVehicleRegisterRequest.findMany({
      where: { status: 'WAITING' },
      orderBy: [{ createdAt: 'asc' }, { requestId: 'asc' }],
      take: 100,
      select: {
        requestId: true,
        plateNumber: true,
        model: true,
        garageId: true,
        note: true,
        requestedByName: true,
        occurredAt: true,
        createdAt: true,
        vehicleId: true,
      },
    });
  }
}
