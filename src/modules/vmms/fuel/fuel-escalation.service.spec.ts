import { FuelEscalationService } from './fuel-escalation.service';

describe('FuelEscalationService', () => {
  it('does not consume escalation stages before eligible recipients exist', async () => {
    const anomaly: any = {
      id: 'anomaly-id',
      status: 'OPEN',
      createdAt: new Date(Date.now() - 8 * 86400000),
      notifiedDay1At: null,
      notifiedDay3At: null,
      notifiedDay7At: null,
      note: null,
      vehicle: { plateNumber: 'TEST-123' },
    };
    let people: Array<{
      authUserId: string;
      roles: string[];
      temporaryRoles: string[];
    }> = [];
    const notifications: Array<{
      userId: string;
      title: string;
      message: string;
      dedupeKey: string;
      type: string;
    }> = [];
    const tx = {
      fuelAnomaly: {
        updateMany: jest.fn(async ({ data }: any) => {
          const [field, value] = Object.entries(data)[0] as [string, Date];
          if (anomaly[field]) return { count: 0 };
          anomaly[field] = value;
          return { count: 1 };
        }),
        findUnique: jest.fn(async () => ({
          ...anomaly,
          fillUp: { isVoided: false },
          attachments: [],
        })),
      },
      notification: {
        createMany: jest.fn(async ({ data }: any) => {
          notifications.push(...data);
          return { count: data.length };
        }),
      },
    };
    const prisma = {
      fuelAnomaly: { findMany: jest.fn().mockResolvedValue([anomaly]) },
      vmmsPerson: { findMany: jest.fn(async () => people) },
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new FuelEscalationService(prisma as any);

    await service.evaluate();

    expect(tx.fuelAnomaly.updateMany).not.toHaveBeenCalled();
    expect(tx.notification.createMany).not.toHaveBeenCalled();
    expect(anomaly.notifiedDay1At).toBeNull();
    expect(anomaly.notifiedDay3At).toBeNull();
    expect(anomaly.notifiedDay7At).toBeNull();

    people = [
      {
        authUserId: 'chief-user',
        roles: ['CHIEF_MECHANIC'],
        temporaryRoles: [],
      },
      {
        authUserId: 'admin-user',
        roles: ['ADMIN'],
        temporaryRoles: [],
      },
      {
        authUserId: 'operations-user',
        roles: ['OPERATIONS'],
        temporaryRoles: [],
      },
      {
        authUserId: 'mechanic-user',
        roles: ['MECHANIC'],
        temporaryRoles: [],
      },
      {
        authUserId: 'temporary-mechanic',
        roles: ['MECHANIC'],
        temporaryRoles: ['MECHANIC'],
      },
    ];
    await service.evaluate();

    expect(tx.fuelAnomaly.updateMany).toHaveBeenCalledTimes(3);
    expect(notifications.map(({ title }) => title)).toEqual([
      'Fuel anomaly Day 1 follow-up',
      'Fuel anomaly Day 3 report due',
      'Fuel anomaly Day 3 report due',
      'Critical fuel anomaly',
      'Critical fuel anomaly',
      'Critical fuel anomaly',
      'Critical fuel anomaly',
    ]);
    expect(notifications.map(({ userId }) => userId)).toEqual([
      'chief-user',
      'admin-user',
      'operations-user',
      'chief-user',
      'admin-user',
      'operations-user',
      'mechanic-user',
    ]);
    expect(
      notifications.slice(0, 3).every(({ type }) => type === 'warning'),
    ).toBe(true);
    expect(
      notifications.slice(3).every(({ type }) => type === 'critical'),
    ).toBe(true);
    expect(
      notifications.every(({ dedupeKey }) => dedupeKey.includes(anomaly.id)),
    ).toBe(true);
    expect(anomaly.notifiedDay1At).toBeInstanceOf(Date);
    expect(anomaly.notifiedDay3At).toBeInstanceOf(Date);
    expect(anomaly.notifiedDay7At).toBeInstanceOf(Date);

    await service.evaluate();
    expect(tx.fuelAnomaly.updateMany).toHaveBeenCalledTimes(3);
    expect(notifications).toHaveLength(7);
  });
});
