import { ConflictException } from '@nestjs/common';
import { MaintenanceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma.service';
import { MaintenanceSchedulesService } from './maintenance-schedules.service';

describe('Pending schedule uniqueness', () => {
  const input = {
    vehicleId: ' ABC123 ',
    title: ' Engine Oil Change ',
    assignedMechanic: 'Mechanic',
    startDate: '2099-01-01',
    targetDueDate: '2099-02-01',
  };
  const previous = {
    ...input,
    garageId: 'garage-previous',
    checklistTemplateId: 'template',
    startDate: new Date('2099-01-01T00:00:00Z'),
    targetDueDate: new Date('2099-02-01T00:00:00Z'),
    id: '00000000-0000-4000-8000-000000000001',
    status: 'UPCOMING',
    createdAt: new Date(),
    deletedAt: null,
  };
  let prisma: any;
  let service: MaintenanceSchedulesService;
  const uniqueError = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '7',
    });
  beforeEach(() => {
    prisma = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([]),
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'vehicle-1',
          plateNumber: 'ABC123',
          garageId: 'garage-vehicle',
        }),
      },
      checklistTemplate: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'template',
            type: 'Engine Oil Change',
            items: [{ id: 'item' }],
          },
        ]),
      },
      maintenanceSchedule: {
        findUnique: jest.fn().mockResolvedValue(previous),
        create: jest
          .fn()
          .mockImplementation(async ({ data }) => ({ ...previous, ...data })),
        findUniqueOrThrow: jest.fn().mockResolvedValue(previous),
        update: jest
          .fn()
          .mockImplementation(async ({ data }) => ({ ...previous, ...data })),
      },
      mechanic: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { userId: 'mechanic', name: 'Mechanic', temporaryRoles: [] },
          ]),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(prisma)),
    };
    service = new MaintenanceSchedulesService(prisma as PrismaService);
    jest
      .spyOn(service as any, 'syncVehicleStatus')
      .mockResolvedValue(undefined);
  });

  it.each(['create', 'update'] as const)(
    'blocks a duplicate %s before writing with the required warning',
    async (method) => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'existing' }]);
      const result =
        method === 'create'
          ? service.create(input)
          : service.update(previous.id, input);
      await expect(result).rejects.toThrow(
        'A pending schedule of this type already exists for this truck',
      );
      expect(prisma.maintenanceSchedule.create).not.toHaveBeenCalled();
      expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
    },
  );

  it('checks normalized keys, only active Pending rows, with bound parameters', async () => {
    await service.create(input);
    const query = prisma.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toContain("status = 'UPCOMING' AND deleted_at IS NULL");
    expect(query.sql).toContain('LOWER(BTRIM("vehicleId")) = LOWER(BTRIM(?))');
    expect(query.sql).toContain('LOWER(BTRIM(title)) = LOWER(BTRIM(?))');
    expect(query.values).toEqual([input.vehicleId, input.title]);
    expect(prisma.maintenanceSchedule.create).toHaveBeenCalledTimes(1);
  });

  it('locks the registered vehicle and derives its garage when creating a schedule', async () => {
    await service.create({ ...input, garageId: 'garage-request' });

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.maintenanceSchedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vehicleId: 'ABC123',
          garageId: 'garage-vehicle',
        }),
      }),
    );
  });

  it('rejects schedule creation when the selected plate changes while waiting for its lock', async () => {
    prisma.vehicle.findFirst
      .mockResolvedValueOnce({ id: 'vehicle-1', plateNumber: 'ABC123' })
      .mockResolvedValueOnce(null);

    await expect(service.create(input)).rejects.toThrow(
      'The selected truck changed while the schedule was being saved.',
    );

    expect(prisma.maintenanceSchedule.create).not.toHaveBeenCalled();
  });

  it('locks and resolves a registered vehicle when changing a schedule truck', async () => {
    prisma.vehicle.findFirst.mockResolvedValue({
      id: 'vehicle-2',
      plateNumber: 'XYZ789',
      garageId: 'garage-target',
    });

    await service.update(previous.id, {
      ...input,
      vehicleId: 'XYZ789',
      garageId: 'garage-request',
    });

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vehicleId: 'XYZ789',
          garageId: 'garage-target',
        }),
      }),
    );
  });

  it('allows editing the same Pending schedule and uses its registered garage', async () => {
    await service.update(previous.id, {
      ...input,
      garageId: 'garage-request',
    });
    expect(prisma.$queryRaw.mock.calls[0][0].values).toEqual([
      'ABC123',
      input.title,
      previous.id,
    ]);
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledTimes(1);
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ garageId: 'garage-vehicle' }),
      }),
    );
  });

  it('syncs in-progress status using the canonical plate when request casing differs', async () => {
    prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
      ...previous,
      status: MaintenanceStatus.IN_PROGRESS,
    });

    await service.update(previous.id, {
      ...input,
      vehicleId: 'abc123',
      garageId: 'garage-request',
      status: MaintenanceStatus.IN_PROGRESS,
    });

    expect((service as any).syncVehicleStatus).toHaveBeenCalledWith(
      'ABC123',
      MaintenanceStatus.IN_PROGRESS,
    );
  });

  it.each([
    {
      status: MaintenanceStatus.IN_PROGRESS,
      workOrderProgress: {},
    },
    {
      status: MaintenanceStatus.OVERDUE,
      workOrderProgress: {
        overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
      },
    },
  ])(
    'blocks truck reassignment for started $status work',
    async ({ status, workOrderProgress }) => {
      prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
        ...previous,
        status,
        workOrderProgress,
      });

      await expect(
        service.update(previous.id, {
          ...input,
          vehicleId: 'XYZ789',
          status,
        }),
      ).rejects.toThrow(
        'The assigned truck cannot be changed after work has started.',
      );

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
    },
  );

  it('blocks truck reassignment for work awaiting review', async () => {
    prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
      ...previous,
      status: MaintenanceStatus.DONE,
    });

    await expect(
      service.update(previous.id, {
        ...input,
        vehicleId: 'XYZ789',
      }),
    ).rejects.toThrow(
      'The assigned truck cannot be changed after work has started.',
    );

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
  });

  it.each([MaintenanceStatus.UPCOMING, MaintenanceStatus.DUE])(
    'prevents started overdue work from returning to %s',
    async (status) => {
      prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
        ...previous,
        status: MaintenanceStatus.OVERDUE,
        workOrderProgress: {
          overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
        },
      });

      await expect(
        service.update(previous.id, { ...input, status }),
      ).rejects.toThrow(
        'Started work cannot return to pending scheduling. Use the assigned work order workflow.',
      );

      expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
    },
  );

  it('preserves started overdue status when an Operations update omits status', async () => {
    prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
      ...previous,
      status: MaintenanceStatus.OVERDUE,
      workOrderProgress: {
        overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
      },
    });

    await service.update(previous.id, input);

    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: MaintenanceStatus.OVERDUE }),
      }),
    );
  });

  it('allows truck reassignment for overdue work that has not started', async () => {
    prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
      ...previous,
      status: MaintenanceStatus.OVERDUE,
      workOrderProgress: {
        overdueFromStatus: MaintenanceStatus.UPCOMING,
      },
    });
    prisma.vehicle.findFirst.mockResolvedValue({
      id: 'vehicle-2',
      plateNumber: 'XYZ789',
      garageId: 'garage-target',
    });

    await service.update(previous.id, {
      ...input,
      vehicleId: 'XYZ789',
      status: MaintenanceStatus.OVERDUE,
    });

    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ vehicleId: 'XYZ789' }),
      }),
    );
  });

  it('requires the audited cancellation endpoint instead of a general update', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 'other' }]);
    await expect(
      service.update(previous.id, {
        ...input,
        status: MaintenanceStatus.CANCELLED,
      }),
    ).rejects.toThrow('Use the cancellation endpoint');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
  });

  it('blocks reactivation of cancelled work when a Pending schedule already exists', async () => {
    prisma.maintenanceSchedule.findUniqueOrThrow.mockResolvedValue({
      ...previous,
      status: 'CANCELLED',
    });
    prisma.$queryRaw.mockResolvedValue([{ id: 'other' }]);
    await expect(
      service.update(previous.id, {
        ...input,
        status: MaintenanceStatus.UPCOMING,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
  });

  it.each(['create', 'update'] as const)(
    'translates a competing %s unique violation to HTTP 409',
    async (method) => {
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'winner' }]);
      prisma.maintenanceSchedule[method].mockRejectedValue(uniqueError());
      const result =
        method === 'create'
          ? service.create(input)
          : service.update(previous.id, input);
      await expect(result).rejects.toMatchObject({
        status: 409,
        message:
          'A pending schedule of this type already exists for this truck',
      });
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    },
  );

  it('does not mislabel unrelated unique errors', async () => {
    const error = uniqueError();
    prisma.maintenanceSchedule.create.mockRejectedValue(error);
    await expect(service.create(input)).rejects.toBe(error);
  });

  it('preserves unexpected database failures', async () => {
    const error = new Error('connection lost');
    prisma.maintenanceSchedule.create.mockRejectedValue(error);
    await expect(service.create(input)).rejects.toBe(error);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
