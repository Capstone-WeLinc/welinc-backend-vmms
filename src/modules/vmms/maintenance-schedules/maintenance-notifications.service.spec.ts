import { PrismaService } from '../../../shared/prisma.service';
import { MaintenanceNotificationsService } from './maintenance-notifications.service';

describe('maintenance notifications', () => {
  const make = () => {
    const prisma = {
      maintenanceSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      vmmsPerson: { findMany: jest.fn().mockResolvedValue([]) },
      notification: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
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
        status: 'UPCOMING',
        assignedMechanicId: 'a',
      },
    ]);
    prisma.vmmsPerson.findMany.mockResolvedValue([
      { authUserId: 'a', temporaryRoles: [] },
    ]);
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
          schedule: {
            deletedAt: null,
            OR: [{ assignedMechanicId: 'a' }, { chiefMechanicId: 'a' }],
          },
        },
      }),
    );
    expect(prisma.maintenanceNotification.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'other-notification',
          userId: 'a',
          readAt: null,
          schedule: {
            deletedAt: null,
            OR: [{ assignedMechanicId: 'a' }, { chiefMechanicId: 'a' }],
          },
        },
      }),
    );
  });

  it('sends each overdue escalation to the eligible role group once', async () => {
    const { service, prisma } = make();
    const scheduleId = '5de552f4-d0a7-405f-9f23-5ff4fff9f74f';
    const people = [
      { authUserId: 'chief', roles: ['CHIEF_MECHANIC'], temporaryRoles: [] },
      { authUserId: 'admin', roles: ['ADMIN'], temporaryRoles: [] },
      { authUserId: 'operations', roles: ['OPERATIONS'], temporaryRoles: [] },
      { authUserId: 'mechanic', roles: ['MECHANIC'], temporaryRoles: [] },
      {
        authUserId: 'temporary-mechanic',
        roles: ['MECHANIC'],
        temporaryRoles: ['MECHANIC'],
      },
    ];
    prisma.maintenanceSchedule.findMany.mockResolvedValue([
      {
        id: scheduleId,
        status: 'OVERDUE',
        title: 'Oil service',
        workOrderNumber: 'WO-1024',
        chiefMechanicId: 'chief',
        assignedMechanicId: 'mechanic',
        workOrderProgress: {
          overdueAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
        },
        updatedAt: new Date(Date.now() - 8 * 86_400_000),
        targetDueDate: null,
      },
    ]);
    prisma.vmmsPerson.findMany.mockResolvedValue(people);

    await service.evaluateOverdueEscalations();

    const calls = prisma.notification.createMany.mock.calls;
    expect(calls).toHaveLength(3);
    expect(
      calls[0][0].data.map((item: { userId: string }) => item.userId).sort(),
    ).toEqual(['chief', 'mechanic'].sort());
    expect(
      calls[1][0].data.map((item: { userId: string }) => item.userId).sort(),
    ).toEqual(['admin', 'operations', 'mechanic', 'chief'].sort());
    expect(
      calls[2][0].data.map((item: { userId: string }) => item.userId).sort(),
    ).toEqual(['chief', 'admin', 'operations', 'mechanic'].sort());
    expect(
      calls[2][0].data.every(
        (item: { type: string }) => item.type === 'critical',
      ),
    ).toBe(true);
    for (const [index, call] of calls.entries()) {
      expect(call[0].skipDuplicates).toBe(true);
      expect(
        call[0].data.every((item: { dedupeKey: string }) =>
          item.dedupeKey.includes(scheduleId),
        ),
      ).toBe(true);
      expect(
        call[0].data.every((item: { dedupeKey: string }) =>
          item.dedupeKey.includes(`day-${[1, 3, 7][index]}`),
        ),
      ).toBe(true);
    }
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
      person('mech-a', ['MECHANIC']),
      person('mech-b', ['MECHANIC']),
    ];
    const run = async (
      daysOverdue: number,
      chiefMechanicId: string | null,
      assignedMechanicId: string | null = null,
    ) => {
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
          assignedMechanicId,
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
    it('tells only the assigned mechanic at day 7, never every mechanic', async () => {
      const rows = await run(7, 'chief-a', 'mech-b');
      expect(to(rows, 'Critical maintenance escalation')).toEqual([
        'admin',
        'chief-a',
        'mech-b',
        'ops',
      ]);
    });
    it('includes the assigned mechanic in each escalation stage', async () => {
      const rows = await run(3, 'chief-a', 'mech-a');
      expect(to(rows, 'Maintenance overdue follow-up')).toEqual([
        'chief-a',
        'mech-a',
      ]);
      expect(to(rows, 'Maintenance overdue escalation')).toEqual([
        'admin',
        'chief-a',
        'mech-a',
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
