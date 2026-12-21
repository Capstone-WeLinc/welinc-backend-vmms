import { BadRequestException } from '@nestjs/common';
import { FuelService, type FuelActor } from './fuel.service';

const operations: FuelActor = {
  sub: 'ops-id',
  email: 'ops@example.test',
  roles: [{ system: 'VMMS', role: 'OPERATIONS' }],
};
const admin: FuelActor = {
  sub: 'admin-id',
  email: 'admin@example.test',
  roles: [{ system: 'VMMS', role: 'ADMIN' }],
};

describe('FuelService', () => {
  it('creates a reasoned fuel void request and leaves the entry unchanged pending Admin review', async () => {
    const entry = {
      id: 'entry-id',
      isVoided: false,
      vehicleId: 'vehicle-id',
      entryDate: new Date('2026-11-10T00:00:00.000Z'),
      vehicle: { plateNumber: 'NDG 5821' },
    };
    const tx = {
      $queryRaw: jest.fn(),
      fuelFillUp: {
        findUnique: jest.fn().mockResolvedValue(entry),
        update: jest.fn(),
      },
      vmmsPerson: { findMany: jest.fn().mockResolvedValue([]) },
      notification: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      workflowHistoryEvent: { create: jest.fn().mockResolvedValue({}) },
      fuelChangeRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'request-id', kind: 'VOID' }),
      },
      fuelAuditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new FuelService(prisma as any);

    await expect(
      service.void('entry-id', 'Duplicate receipt', operations),
    ).resolves.toEqual({ id: 'request-id', kind: 'VOID' });

    expect(tx.fuelFillUp.findUnique).toHaveBeenCalledWith({
      where: { id: 'entry-id' },
      include: { vehicle: { select: { plateNumber: true } } },
    });
    expect(tx.fuelFillUp.update).not.toHaveBeenCalled();
    expect(tx.fuelChangeRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fillUpId: 'entry-id',
          kind: 'VOID',
          actorId: 'ops-id',
          actorRole: 'OPERATIONS',
          reason: 'Duplicate receipt',
        }),
      }),
    );
    expect(tx.fuelAuditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'VOID_REQUESTED',
          reason: 'Duplicate receipt',
          actorId: 'ops-id',
        }),
      }),
    );
  });

  it('requires a reason before voiding', async () => {
    const prisma = { fuelFillUp: { findUnique: jest.fn() } };
    const service = new FuelService(prisma as any);
    await expect(
      service.void('entry-id', '  ', operations),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.fuelFillUp.findUnique).not.toHaveBeenCalled();
  });

  it('blocks Operations from resolving a Critical anomaly until acknowledged', async () => {
    const anomaly = {
      id: 'anomaly-id',
      status: 'OPEN',
      createdAt: new Date(Date.now() - 8 * 86400000),
      acknowledgedAt: null,
      fillUpId: 'entry-id',
    };
    const prisma = {
      fuelAnomaly: {
        findUnique: jest.fn().mockResolvedValue(anomaly),
        update: jest.fn(),
      },
    };
    const service = new FuelService(prisma as any);
    await expect(
      service.updateAnomaly('anomaly-id', {}, operations),
    ).rejects.toThrow('require Chief Mechanic or Admin acknowledgment');
    expect(prisma.fuelAnomaly.update).not.toHaveBeenCalled();
  });

  it('lets Admin update the persisted threshold and writes its audit record', async () => {
    const tx = {
      fuelAnomalySetting: {
        findUnique: jest.fn().mockResolvedValue({ thresholdPercent: 20 }),
        upsert: jest.fn().mockResolvedValue({
          thresholdPercent: 15,
          updatedAt: new Date(),
          updatedByEmail: admin.email,
        }),
      },
      fuelAnomalyThresholdAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const service = new FuelService(prisma as any);
    await expect(
      service.updateAnomalyThreshold(15, admin),
    ).resolves.toMatchObject({
      thresholdPercent: 15,
      updatedByEmail: admin.email,
    });
    expect(tx.fuelAnomalySetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          thresholdPercent: 15,
          updatedById: admin.sub,
        }),
      }),
    );
    expect(tx.fuelAnomalyThresholdAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: admin.sub,
          previousThreshold: 20,
          newThreshold: 15,
        }),
      }),
    );
  });

  it('rejects Operations attempts to change the threshold before persistence', async () => {
    const prisma = { $transaction: jest.fn() };
    const service = new FuelService(prisma as any);
    await expect(
      service.updateAnomalyThreshold(15, operations),
    ).rejects.toThrow('do not have access');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns the persisted fill-up total cost for successful import rows', async () => {
    const prisma = {
      vehicle: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'vehicle-id', plateNumber: 'ABC-123' }]),
      },
      fuelStation: {
        findMany: jest.fn().mockResolvedValue([{ id: 'station-id' }]),
      },
      fuelFillUp: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new FuelService(prisma as any);
    jest
      .spyOn(service, 'create')
      .mockResolvedValue({ id: 'fill-up-id', totalCost: 137.42 } as any);

    const result = await service.saveImportRows(
      [
        {
          key: 'row-1',
          sheetName: 'November',
          worksheetRow: 2,
          plateNumber: 'ABC-123',
          stationId: 'station-id',
          date: '2026-10-10',
          odometer: 1200,
          liters: 10,
          pricePerLiter: 12,
          filledBy: 'Driver',
          isFullTank: true,
        },
      ],
      operations,
    );

    expect(result).toMatchObject({
      saved: 1,
      failed: 0,
      rows: [
        {
          status: 'SAVED',
          fillUpId: 'fill-up-id',
          totalCost: 137.42,
        },
      ],
    });
  });

  it('omits fuel amounts and costs from Chief Mechanic anomaly responses', async () => {
    const referral = {
      id: 'referral-id',
      status: 'SENT',
      repairTicketNumber: 'VR-100',
      repairStatus: 'OPEN',
      outcomeReason: null,
      lastErrorCode: null,
      createdAt: new Date('2026-11-27T00:00:00.000Z'),
    };
    const prisma = {
      fuelAnomaly: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'anomaly-id',
            fillUpId: 'entry-id',
            vehicleId: 'vehicle-id',
            efficiency: 5,
            rollingAverage: 10,
            status: 'OPEN',
            note: null,
            acknowledgedAt: null,
            createdAt: new Date('2026-11-27T00:00:00.000Z'),
            fillUp: {
              id: 'entry-id',
              entryDate: new Date('2026-11-27T00:00:00.000Z'),
              odometer: 15400,
              isVoided: false,
              stationNameSnapshot: 'Petron',
              station: { name: 'Petron' },
              repairReferral: referral,
            },
            vehicle: {
              id: 'vehicle-id',
              plateNumber: 'TGD 908',
              model: 'Truck',
            },
            attachments: [],
          },
        ]),
      },
    };
    const service = new FuelService(prisma as any);

    const result = await service.anomalies({
      sub: 'chief-id',
      email: 'chief@example.test',
      roles: [{ system: 'VMMS', role: 'CHIEF_MECHANIC' }],
    });

    const fillUpSelect =
      prisma.fuelAnomaly.findMany.mock.calls[0][0].select.fillUp.select;
    expect(fillUpSelect).toMatchObject({
      id: true,
      entryDate: true,
      odometer: true,
      isVoided: true,
    });
    expect(fillUpSelect).not.toHaveProperty('liters');
    expect(fillUpSelect).not.toHaveProperty('pricePerLiter');
    expect(fillUpSelect).not.toHaveProperty('totalCost');
    expect(result[0].repairReferral).toMatchObject({
      id: 'referral-id',
      status: 'SENT',
    });
    expect(result[0].fillUp).not.toHaveProperty('pricePerLiter');
    expect(result[0].fillUp).not.toHaveProperty('totalCost');
  });
});
