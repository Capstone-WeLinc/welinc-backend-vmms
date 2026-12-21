import { MaintenanceStatus } from '@prisma/client';
import { MaintenanceSchedulesService } from './maintenance-schedules.service';

describe('Admin maintenance-log void requests', () => {
  const admin = {
    sub: 'admin-1',
    name: 'Admin User',
    email: 'admin@example.invalid',
    system: 'VMMS',
    roles: [{ system: 'VMMS', role: 'ADMIN' }],
  };
  let prisma: any;
  let service: MaintenanceSchedulesService;

  beforeEach(() => {
    prisma = {
      maintenanceSchedule: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'log-1',
          logNumber: 'MLG-1',
          workOrderNumber: 'WO-1',
          vehicleId: 'ABC123',
          status: MaintenanceStatus.COMPLETED,
          updatedAt: new Date(0),
          workOrderProgress: {},
          chiefMechanicId: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      maintenanceScheduleCancellation: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'void-request-1' }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'void-request-1',
            actorRole: 'ADMIN',
            reviewStatus: 'PENDING',
          },
        ]),
      },
      maintenanceLogEditUnlock: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmmsPerson: { findMany: jest.fn().mockResolvedValue([]) },
      notification: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      workflowHistoryEvent: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest
        .fn()
        .mockImplementation((callback) => callback(prisma)),
    };
    service = new MaintenanceSchedulesService(prisma);
  });

  it('records an Admin void request without changing the completed log', async () => {
    const result = await service.cancelMaintenanceLog(
      'log-1',
      '  Duplicate sample log  ',
      admin,
    );

    expect(prisma.maintenanceSchedule.updateMany).not.toHaveBeenCalled();
    expect(prisma.maintenanceScheduleCancellation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scheduleId: 'log-1',
        actorId: admin.sub,
        actorRole: 'ADMIN',
        reason: 'Duplicate sample log',
        previousStatus: MaintenanceStatus.COMPLETED,
        reviewStatus: 'PENDING',
      }),
    });
    expect(result).toMatchObject({
      id: 'log-1',
      status: MaintenanceStatus.COMPLETED,
      cancellations: [expect.objectContaining({ actorRole: 'ADMIN' })],
    });
  });

  it.each([undefined, null, '', '  ', 123, 'x'.repeat(2001)])(
    'requires a valid reason (%p)',
    async (reason) => {
      await expect(
        service.cancelMaintenanceLog('log-1', reason, admin),
      ).rejects.toThrow('void reason');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('does not allow Admin to void a work order that is not a completed log', async () => {
    prisma.maintenanceSchedule.findFirst.mockResolvedValue({
      id: 'schedule-1',
      status: MaintenanceStatus.IN_PROGRESS,
      logNumber: null,
      workOrderProgress: {},
    });
    await expect(
      service.cancelMaintenanceLog('schedule-1', 'Duplicate', admin),
    ).rejects.toThrow('Only a persisted maintenance log can be voided');
    expect(prisma.maintenanceSchedule.updateMany).not.toHaveBeenCalled();
  });
});
