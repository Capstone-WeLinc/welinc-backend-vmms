import { ScheduledReportsService } from './scheduled-reports.service';

describe('ScheduledReportsService notifications', () => {
  it('notifies active management once when a scheduled report is retried', async () => {
    const people = [
      { authUserId: 'admin', roles: ['ADMIN'], temporaryRoles: [] },
      { authUserId: 'operations', roles: ['OPERATIONS'], temporaryRoles: [] },
      { authUserId: 'mechanic', roles: ['MECHANIC'], temporaryRoles: [] },
      {
        authUserId: 'temporary-admin',
        roles: ['ADMIN'],
        temporaryRoles: ['ADMIN'],
      },
    ];
    const tx = {
      scheduledFleetReport: {
        create: jest
          .fn()
          .mockResolvedValueOnce({ id: 'report-id' })
          .mockRejectedValueOnce({ code: 'P2002' }),
      },
      notification: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    const prisma = {
      vmmsPerson: { findMany: jest.fn().mockResolvedValue(people) },
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new ScheduledReportsService(prisma as any);

    await (service as any).persistAndNotify(
      'daily-operations',
      '2026-12-04',
      { overdueWorkOrders: 1 },
      'Daily report.',
    );
    await (service as any).persistAndNotify(
      'daily-operations',
      '2026-12-04',
      { overdueWorkOrders: 1 },
      'Daily report.',
    );

    expect(prisma.vmmsPerson.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isActive: true,
          deleted: false,
          erased: false,
          roles: { hasSome: ['ADMIN', 'OPERATIONS'] },
        },
      }),
    );
    expect(tx.notification.createMany).toHaveBeenCalledTimes(1);
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: 'admin',
          category: 'REPORT',
          actionType: 'REPORTS',
        }),
        expect.objectContaining({
          userId: 'operations',
          category: 'REPORT',
          actionType: 'REPORTS',
        }),
      ],
      skipDuplicates: true,
    });
  });
});
