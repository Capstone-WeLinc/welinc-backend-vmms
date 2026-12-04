import { PrismaService } from '../../../shared/prisma.service';
import { MaintenanceNotificationsService } from './maintenance-notifications.service';

describe('maintenance notifications', () => {
  const make = () => {
    const prisma = {
      maintenanceSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      mechanic: { findUnique: jest.fn() },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      maintenanceNotification: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
        upsert: jest.fn(),
      },
    };
    const service = new MaintenanceNotificationsService(
      prisma as unknown as PrismaService,
    );
    return { service, prisma };
  };
  afterEach(() => jest.restoreAllMocks());
  it('persists each event with a unique recipient/schedule/kind key', async () => {
    const { service, prisma } = make();
    prisma.maintenanceSchedule.findMany.mockResolvedValue([
      {
        id: 's',
        title: 'Oil',
        vehicleId: 'ABC',
        status: 'PENDING',
        assignedMechanicId: 'a',
      },
    ]);
    prisma.mechanic.findUnique.mockResolvedValue({
      userId: 'a',
      isActive: true,
      role: 'MECHANIC',
    });
    await service.evaluate();
    await service.evaluate();
    expect(prisma.maintenanceNotification.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.maintenanceNotification.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          userId_scheduleId_kind: {
            userId: 'a',
            scheduleId: 's',
            kind: 'CREATED',
          },
        },
        update: {},
      }),
    );
  });
  it('scopes inbox reads and read acknowledgements', async () => {
    const { service, prisma } = make();
    await service.list('a');
    await service.markRead('a', 'other-notification');
    expect(prisma.maintenanceNotification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'a',
          schedule: { deletedAt: null, assignedMechanicId: 'a' },
        },
      }),
    );
    expect(prisma.maintenanceNotification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'other-notification',
          userId: 'a',
          readAt: null,
          schedule: { deletedAt: null, assignedMechanicId: 'a' },
        },
      }),
    );
  });

  describe('overdue escalations', () => {
    const DAY = 86_400_000;
    const person = (authUserId: string, roles: string[]) => ({
      authUserId,
      roles,
      temporaryRoles: [],
    });
    const people = [
      person('chief-a', ['CHIEF_MECHANIC']),
      person('chief-b', ['CHIEF_MECHANIC']),
      person('admin', ['ADMIN']),
      person('ops', ['OPERATIONS']),
    ];
    const run = async (daysOverdue: number, chiefMechanicId: string | null) => {
      const { service, prisma } = make();
      const withNotifications = Object.assign(prisma, {
        vmmsPerson: { findMany: jest.fn().mockResolvedValue(people) },
        notification: { createMany: jest.fn() },
      });
      prisma.maintenanceSchedule.findMany.mockResolvedValue([
        {
          id: 's',
          title: 'Brake service',
          workOrderNumber: 'WO-1',
          status: 'OVERDUE',
          chiefMechanicId,
          workOrderProgress: null,
          targetDueDate: new Date(Date.now() - (daysOverdue + 0.5) * DAY),
          updatedAt: new Date(),
        },
      ]);
      await service.evaluateOverdueEscalations();
      const calls = withNotifications.notification.createMany.mock.calls as [
        { data: { userId: string; title: string }[] },
      ][];
      return calls.flatMap(([arg]) => arg.data);
    };
    const to = (rows: { userId: string; title: string }[], title: string) =>
      rows
        .filter((r) => r.title === title)
        .map((r) => r.userId)
        .sort();

    it('tells only the owning chief at day 7, and the admin and operations', async () => {
      const rows = await run(7, 'chief-a');
      expect(to(rows, 'Critical maintenance escalation')).toEqual([
        'admin',
        'chief-a',
        'ops',
      ]);
    });
    it('tells only the owning chief of the day 1 follow-up', async () => {
      const rows = await run(1, 'chief-b');
      expect(to(rows, 'Maintenance overdue follow-up')).toEqual(['chief-b']);
    });
    it('tells no chief of a work order with none, but still escalates to the admin and operations', async () => {
      const rows = await run(7, null);
      expect(to(rows, 'Maintenance overdue follow-up')).toEqual([]);
      expect(to(rows, 'Critical maintenance escalation')).toEqual([
        'admin',
        'ops',
      ]);
    });
  });
});
