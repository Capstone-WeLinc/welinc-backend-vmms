import { MaintenanceStatus, VehicleStatus } from '@prisma/client';
import { MaintenanceSchedulesService } from './maintenance-schedules.service';
import { PrismaService } from '../../../shared/prisma.service';

describe('maintenance vehicle status synchronization', () => {
  let vehicle: { id: string; status: VehicleStatus; deletedAt: Date | null };
  let beforeWrite: (() => void) | undefined;
  let service: MaintenanceSchedulesService;
  let prisma: {
    vehicle: {
      findFirst: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    maintenanceSchedule: { findFirst: jest.Mock; update: jest.Mock };
    vrmsRepairIntegrationState: { findFirst: jest.Mock };
    notification: { createMany: jest.Mock };
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  const transitions: [MaintenanceStatus, VehicleStatus, VehicleStatus][] = [
    [
      MaintenanceStatus.IN_PROGRESS,
      VehicleStatus.AVAILABLE,
      VehicleStatus.UNDER_MAINTENANCE,
    ],
    [
      MaintenanceStatus.DONE,
      VehicleStatus.AVAILABLE,
      VehicleStatus.UNDER_MAINTENANCE,
    ],
    [
      MaintenanceStatus.COMPLETED,
      VehicleStatus.UNDER_MAINTENANCE,
      VehicleStatus.AVAILABLE,
    ],
    [
      MaintenanceStatus.CANCELLED,
      VehicleStatus.UNDER_MAINTENANCE,
      VehicleStatus.AVAILABLE,
    ],
  ];
  const sync = (
    status: MaintenanceStatus,
    anotherActiveWorkOrder = status === MaintenanceStatus.IN_PROGRESS ||
      status === MaintenanceStatus.DONE,
  ) => {
    prisma.maintenanceSchedule.findFirst.mockResolvedValue(
      anotherActiveWorkOrder ? { id: 'active-work-order' } : null,
    );
    return (
      service as unknown as {
        syncVehicleStatus(
          plate: string,
          status: MaintenanceStatus,
        ): Promise<void>;
      }
    ).syncVehicleStatus('ABC123', status);
  };

  beforeEach(() => {
    vehicle = {
      id: 'vehicle-1',
      status: VehicleStatus.AVAILABLE,
      deletedAt: null,
    };
    beforeWrite = undefined;
    prisma = {
      vehicle: {
        findFirst: jest.fn(async () =>
          vehicle.deletedAt ? null : { ...vehicle },
        ),
        findUniqueOrThrow: jest.fn(async () => ({ ...vehicle })),
        update: jest.fn(),
        // Model the database's conditional write against the *current* row,
        // not the snapshot returned by findFirst. beforeWrite simulates VRMS.
        updateMany: jest.fn(async ({ where, data }) => {
          beforeWrite?.();
          if (
            where.id !== vehicle.id ||
            ('deletedAt' in where && where.deletedAt !== vehicle.deletedAt) ||
            where.status?.not === vehicle.status ||
            where.NOT?.status === vehicle.status
          )
            return { count: 0 };
          vehicle.status = data.status;
          return { count: 1 };
        }),
      },
      maintenanceSchedule: { findFirst: jest.fn(), update: jest.fn() },
      vrmsRepairIntegrationState: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      notification: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(async () => [
        { id: 'vehicle-1', status: vehicle.status },
      ]),
      $transaction: jest.fn(async (action) => action(prisma)),
    };
    service = new MaintenanceSchedulesService(
      prisma as unknown as PrismaService,
    );
  });

  it.each(transitions)(
    '%s preserves an existing UNDER_REPAIR status',
    async (status) => {
      vehicle.status = VehicleStatus.UNDER_REPAIR;
      await sync(status);
      expect(vehicle.status).toBe(VehicleStatus.UNDER_REPAIR);
      expect(prisma.vehicle.update).not.toHaveBeenCalled();
    },
  );

  it.each(transitions)(
    '%s preserves repair status set between read and write',
    async (status, initial, target) => {
      vehicle.status = initial;
      beforeWrite = () => {
        vehicle.status = VehicleStatus.UNDER_REPAIR;
      };
      await sync(status);
      expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'vehicle-1',
          deletedAt: null,
          status: { not: VehicleStatus.UNDER_REPAIR },
          NOT: { status: target },
        },
        data: {
          status:
            status === MaintenanceStatus.IN_PROGRESS ||
            status === MaintenanceStatus.DONE
              ? VehicleStatus.UNDER_MAINTENANCE
              : VehicleStatus.AVAILABLE,
          availabilityVersion: { increment: 1 },
        },
      });
      expect(vehicle.status).toBe(VehicleStatus.UNDER_REPAIR);
      expect(prisma.vehicle.update).not.toHaveBeenCalled();
    },
  );

  it.each(transitions)(
    '%s still updates an ordinary vehicle',
    async (status, initial, expected) => {
      vehicle.status = initial;
      await sync(status);
      expect(vehicle.status).toBe(expected);
      expect(prisma.vehicle.updateMany).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps a vehicle under maintenance when another work order remains active', async () => {
    vehicle.status = VehicleStatus.UNDER_MAINTENANCE;

    await sync(MaintenanceStatus.COMPLETED, true);

    expect(vehicle.status).toBe(VehicleStatus.UNDER_MAINTENANCE);
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('restores Under Repair when an active VRMS ticket exists', async () => {
    vehicle.status = VehicleStatus.UNDER_MAINTENANCE;
    prisma.vrmsRepairIntegrationState.findFirst.mockResolvedValue({
      repairTicketId: 'repair-1',
    });

    await sync(MaintenanceStatus.IN_PROGRESS);

    expect(prisma.vrmsRepairIntegrationState.findFirst).toHaveBeenCalledWith({
      where: {
        vehicleId: 'vehicle-1',
        status: 'OPEN',
      },
      select: { repairTicketId: true },
    });
    expect(vehicle.status).toBe(VehicleStatus.UNDER_REPAIR);
    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'vehicle-1',
        deletedAt: null,
        NOT: { status: VehicleStatus.UNDER_REPAIR },
      },
      data: {
        status: VehicleStatus.UNDER_REPAIR,
        availabilityVersion: { increment: 1 },
      },
    });
  });

  it('keeps overdue work that started in progress as under maintenance', async () => {
    await sync(MaintenanceStatus.OVERDUE, true);

    expect(vehicle.status).toBe(VehicleStatus.UNDER_MAINTENANCE);
    expect(prisma.vehicle.updateMany).toHaveBeenCalledTimes(1);
  });

  it('does not write to a vehicle archived between read and write', async () => {
    vehicle.status = VehicleStatus.UNDER_MAINTENANCE;
    beforeWrite = () => {
      vehicle.deletedAt = new Date();
    };
    await sync(MaintenanceStatus.COMPLETED);
    expect(vehicle.status).toBe(VehicleStatus.UNDER_MAINTENANCE);
  });

  it.each([
    MaintenanceStatus.UPCOMING,
    MaintenanceStatus.DUE,
    MaintenanceStatus.OVERDUE,
  ])('%s does not change the vehicle status', async (status) => {
    await sync(status);
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('does not write when the vehicle already has the target status', async () => {
    vehicle.status = VehicleStatus.UNDER_MAINTENANCE;
    await sync(MaintenanceStatus.IN_PROGRESS);
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('does not write when the vehicle is missing', async () => {
    prisma.vehicle.findFirst.mockResolvedValue(null);
    await sync(MaintenanceStatus.COMPLETED);
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('persists an approval without overriding repair status', async () => {
    vehicle.status = VehicleStatus.UNDER_REPAIR;
    const schedule = {
      id: 'schedule-1',
      vehicleId: 'ABC123',
      assignedMechanicId: 'mechanic-1',
      chiefMechanicId: 'chief-1',
      updatedAt: new Date(),
      odometerReading: null,
      startDate: new Date('2020-01-01T00:00:00.000Z'),
      status: MaintenanceStatus.DONE,
      workOrderProgress: {
        mechanicSubmitted: true,
        laborCost: 0,
        executionItems: [{ id: 'item-1', status: 'checked' }],
      },
    };
    prisma.maintenanceSchedule.findFirst.mockResolvedValueOnce(schedule);
    prisma.maintenanceSchedule.update.mockImplementation(async ({ data }) => ({
      ...schedule,
      ...data,
    }));
    const result = await service.updateProgress(
      'schedule-1',
      {
        action: 'APPROVE',
        inspectionItems: [{ id: 'item-1', status: 'pass' }],
      },
      {
        sub: 'chief-1',
        name: 'Test Chief',
        email: 'chief@example.invalid',
        system: 'VMMS',
        roles: [{ role: 'CHIEF_MECHANIC', system: 'VMMS' }],
      },
    );
    expect(result.status).toBe(MaintenanceStatus.COMPLETED);
    expect(vehicle.status).toBe(VehicleStatus.UNDER_REPAIR);
    expect(prisma.vehicle.update).not.toHaveBeenCalled();
  });

  it('keeps a maintenance order queued while a VRMS repair is open', async () => {
    const schedule = {
      id: 'schedule-queued',
      vehicleId: 'ABC123',
      assignedMechanicId: 'mechanic-1',
      chiefMechanicId: 'chief-1',
      updatedAt: new Date(),
      startDate: new Date('2020-01-01T00:00:00.000Z'),
      status: MaintenanceStatus.UPCOMING,
      workOrderProgress: {},
      deletedAt: null,
      checklistTemplateId: null,
    };
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicle.id,
      plateNumber: 'ABC123',
      garageId: 'garage-1',
      status: VehicleStatus.UNDER_REPAIR,
    });
    prisma.maintenanceSchedule.findFirst.mockResolvedValueOnce(schedule);
    prisma.vrmsRepairIntegrationState.findFirst.mockResolvedValue({
      repairTicketId: 'repair-1',
      repairTicketNumber: 'VR-2046-0012',
    });

    await expect(
      service.updateProgress(
        schedule.id,
        { action: 'START' },
        {
          sub: 'mechanic-1',
          name: 'Test Mechanic',
          email: 'mechanic@example.invalid',
          system: 'VMMS',
          roles: [{ role: 'MECHANIC', system: 'VMMS' }],
        },
      ),
    ).rejects.toThrow(
      'Cannot start this work order while VRMS repair VR-2046-0012. This work order will remain queued until the repair is closed.',
    );
    expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
  });

  it('keeps a second work order queued while another order is active for the truck', async () => {
    const schedule = {
      id: 'schedule-2',
      vehicleId: 'ABC123',
      assignedMechanicId: 'mechanic-1',
      chiefMechanicId: 'chief-1',
      updatedAt: new Date(),
      startDate: new Date('2020-01-01T00:00:00.000Z'),
      status: MaintenanceStatus.UPCOMING,
      workOrderProgress: {},
      deletedAt: null,
      checklistTemplateId: null,
    };
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicle.id,
      plateNumber: 'ABC123',
      garageId: 'garage-1',
      status: VehicleStatus.AVAILABLE,
    });
    prisma.maintenanceSchedule.findFirst
      .mockResolvedValueOnce(schedule)
      .mockResolvedValueOnce({
        title: 'Oil Change',
        workOrderNumber: 'WO-20261201-000001',
      });

    await expect(
      service.updateProgress(
        schedule.id,
        { action: 'START' },
        {
          sub: 'mechanic-1',
          name: 'Test Mechanic',
          email: 'mechanic@example.invalid',
          system: 'VMMS',
          roles: [{ role: 'MECHANIC', system: 'VMMS' }],
        },
      ),
    ).rejects.toThrow(
      'Cannot start this work order while WO-20261201-000001 is active for ABC123. This work order will remain queued until the current work is completed and reviewed.',
    );
    expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
  });
});
