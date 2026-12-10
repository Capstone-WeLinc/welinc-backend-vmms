import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../shared/prisma.service';
import { VehiclesService } from '../../vehicles/vehicles.service';
import { BmsOperationalHandoffsService } from './bms-operational-handoffs.service';

describe('BmsOperationalHandoffsService', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
    vehicle: { findFirst: jest.fn() },
    vmmsPerson: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { authUserId: 'ops-user', roles: ['OPERATIONS'], temporaryRoles: [] },
        ]),
    },
    notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    bmsOperationalHandoff: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(),
  };
  const vehicles = {
    applyOdometerEvidenceInTransaction: jest.fn(),
  };
  const service = new BmsOperationalHandoffsService(
    prisma as unknown as PrismaService,
    vehicles as unknown as VehiclesService,
  );
  const event = {
    eventId: 'ba58f5f0-1122-4c60-95c8-31b451e54367',
    vmmsVehicleId: '917bf96d-4061-4ca0-9692-3c9c6cf1a651',
    odometerKm: 5000,
    tripId: 'trip-123',
    completedAt: '2026-12-05T02:00:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(
      (callback: (arg: Prisma.TransactionClient) => unknown) =>
        callback(tx as unknown as Prisma.TransactionClient),
    );
    tx.bmsOperationalHandoff.findUnique.mockResolvedValue(null);
    tx.bmsOperationalHandoff.findFirst.mockResolvedValue(null);
    tx.vehicle.findFirst.mockResolvedValue({ id: event.vmmsVehicleId });
    tx.bmsOperationalHandoff.create.mockResolvedValue({
      id: 'handoff-1',
      status: 'PENDING',
    });
  });

  it('stores completed-trip readings as pending evidence without updating the master', async () => {
    await expect(
      service.receive(
        'TRIP_ODOMETER',
        event.eventId,
        event.vmmsVehicleId,
        event,
      ),
    ).resolves.toEqual({
      accepted: true,
      duplicate: false,
      id: 'handoff-1',
      status: 'PENDING',
    });
    expect(tx.bmsOperationalHandoff.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ handoffType: 'TRIP_ODOMETER' }),
      select: { id: true, status: true },
    });
    expect(vehicles.applyOdometerEvidenceInTransaction).not.toHaveBeenCalled();
  });

  it('returns an exact event retry as a duplicate and rejects changed content', async () => {
    const first = await service.receive(
      'TRIP_ODOMETER',
      event.eventId,
      event.vmmsVehicleId,
      event,
    );
    const hash = (
      tx.bmsOperationalHandoff.create.mock.calls[0][0].data as {
        payloadHash: string;
      }
    ).payloadHash;
    tx.bmsOperationalHandoff.findUnique.mockResolvedValue({
      id: 'handoff-1',
      eventId: event.eventId,
      handoffType: 'TRIP_ODOMETER',
      vehicleId: event.vmmsVehicleId,
      payloadHash: hash,
      status: 'PENDING',
    });
    await expect(
      service.receive(
        'TRIP_ODOMETER',
        event.eventId,
        event.vmmsVehicleId,
        event,
      ),
    ).resolves.toMatchObject({
      accepted: true,
      duplicate: true,
      id: 'handoff-1',
    });
    await expect(
      service.receive('TRIP_ODOMETER', event.eventId, event.vmmsVehicleId, {
        ...event,
        odometerKm: 5001,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(first).toMatchObject({ accepted: true, duplicate: false });
  });

  it('applies a confirmed trip reading through the canonical odometer update in the review transaction', async () => {
    tx.bmsOperationalHandoff.findFirst.mockResolvedValue({
      id: 'handoff-1',
      handoffType: 'TRIP_ODOMETER',
      vehicleId: event.vmmsVehicleId,
      payload: event,
      status: 'PENDING',
    });
    tx.bmsOperationalHandoff.updateMany.mockResolvedValue({ count: 1 });
    tx.bmsOperationalHandoff.findUnique.mockResolvedValue({
      id: 'handoff-1',
      status: 'CONFIRMED',
    });
    const actor = {
      sub: '8da72728-b06e-4475-945e-2cf3c99a996e',
      email: 'ops@example.test',
    };

    await service.decide(
      'handoff-1',
      'CONFIRMED',
      'Reviewed trip closeout.',
      actor,
    );

    expect(vehicles.applyOdometerEvidenceInTransaction).toHaveBeenCalledWith(
      tx,
      event.vmmsVehicleId,
      event.odometerKm,
      actor,
    );
    expect(tx.bmsOperationalHandoff.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'handoff-1', status: 'PENDING' },
        data: expect.objectContaining({
          status: 'CONFIRMED',
          reviewedById: actor.sub,
        }),
      }),
    );
  });
});
