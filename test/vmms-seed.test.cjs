// Run with: node --test test/vmms-seed.test.cjs
require('ts-node/register');
require('tsconfig-paths/register');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { demoFleet } = require('../prisma/seeds/demo-fleet');
const { seedId } = require('../prisma/seeds/seed-id');
const { suiteSeedPeople } = require('../prisma/seeds/users.seed');
const { seedVmms } = require('../prisma/seeds/vmms.seed');

test('maintenance seed covers every demo truck and refreshes the same work orders', async (t) => {
  // After midnight in Manila, still November 29 in UTC.
  const runAt = Date.parse('2026-11-29T18:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: runAt });
  const dayMs = 86_400_000;
  const chiefByGarage = {
    'Sta. Rosa': '00000000-0000-4000-8000-000000002301',
    Marikina: '00000000-0000-4000-8000-000000002302',
    Pulilan: '00000000-0000-4000-8000-000000002303',
  };
  const schedules = new Map();
  const templates = new Map();
  const checklistItems = new Map();
  const providers = [];
  let sequence = 0;
  const prisma = {
    garage: { findMany: async () => Object.keys(chiefByGarage).map(name => ({ id: name, name })) },
    vehicle: { findMany: async ({ where }) => demoFleet
      .filter(truck => where.plateNumber.in.includes(truck.plateNumber))
      .map(truck => ({ ...truck, id: truck.plateNumber, garageId: truck.garageName })),
      updateMany: async () => ({ count: 1 }) },
    mechanic: { findMany: async ({ where }) => suiteSeedPeople()
      .filter(person => person.state === 'active')
      .map(person => ({
        person,
        role: person.roles.find(role => role.system === 'VMMS')?.role,
      }))
      .filter(({ person, role }) => role === where.role &&
        (!where.userId?.in || where.userId.in.includes(person.id)))
      .map(({ person, role }) => ({
        userId: person.id,
        email: person.email,
        name: person.name,
        role,
        isActive: true,
        isOutsourced: false,
      })) },
    checklistTemplate: {
      findFirst: async ({ where }) => {
        const candidates = [...templates.values()].filter(template =>
          template.type === where.type &&
          (where.isActive === undefined || template.isActive === where.isActive) &&
          (where.deletedAt === undefined || template.deletedAt === where.deletedAt));
        return candidates.sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0] ?? null;
      },
      create: async ({ data }) => {
        const template = { id: data.type, ...data, isActive: true, deletedAt: null };
        templates.set(data.type, template);
        return template;
      },
    },
    checklistItem: {
      findMany: async ({ where }) => checklistItems.get(where.checklistTemplateId) ?? [],
      createMany: async ({ data }) => {
        for (const item of data) {
          const items = checklistItems.get(item.checklistTemplateId) ?? [];
          items.push({
            ...item,
            id: item.id ?? `${item.checklistTemplateId}-${item.order}`,
          });
          checklistItems.set(item.checklistTemplateId, items);
        }
      },
    },
    outsourcedProvider: {
      findMany: async () => providers,
      create: async ({ data }) => providers.push(data),
      update: async ({ where, data }) => {
        const provider = providers.find((entry) => entry.id === where.id);
        Object.assign(provider, data);
        return provider;
      },
    },
    maintenanceSchedule: {
      findMany: async ({ where }) => [...schedules.values()].filter(row => row.status === where.status),
      findUnique: async ({ where }) => where.id
        ? schedules.get(where.id)
        : [...schedules.values()].find(row => row.previousScheduleId === where.previousScheduleId),
      upsert: async ({ where, create, update }) => {
        const existing = schedules.get(where.id);
        const row = existing ? { ...existing, ...update } : create;
        schedules.set(where.id, row);
        return row;
      },
    },
    $queryRaw: async (sql) => {
      sequence++;
      if (sql.join('').includes('maintenance_log_number_seq')) return [{ logNumber: 'MLG-' + sequence }];
      assert.match(sql.join(''), /maintenance_schedule_work_order_number_seq/);
      return [{ suffix: String(sequence) }];
    },
  };

  await seedVmms(prisma);
  assert.equal(demoFleet.length, 36);
  for (const truck of demoFleet) {
    const vehicleSchedules = [...schedules.values()].filter(
      (row) => row.vehicleId === truck.plateNumber,
    );
    assert.ok(vehicleSchedules.length, `missing schedules for ${truck.plateNumber}`);
    if (truck.status === 'UNDER_MAINTENANCE') {
      assert.equal(schedules.get(seedId(`schedule:active-pms:${truck.plateNumber}`)).status, 'IN_PROGRESS');
    }
  }
  for (const row of schedules.values()) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(row.createdAt);
    const date = ['year', 'month', 'day']
      .map((type) => parts.find((part) => part.type === type)?.value)
      .join('');
    assert.match(row.workOrderNumber, new RegExp(`^WO-${date}-[0-9]{6}$`));
  }

  const original = new Map(schedules);
  t.mock.timers.setTime(runAt + dayMs);
  await seedVmms(prisma);
  assert.equal(providers.length, 6);
  assert.equal(templates.size, 11);
  assert.equal(schedules.size, original.size);
  const pending = new Set();
  const recurring = [...schedules.values()].filter(row => row.previousScheduleId);
  assert.ok(recurring.length > 0);
  for (const row of schedules.values()) {
    const prior = original.get(row.id);
    assert.equal(row.workOrderNumber, prior.workOrderNumber);
    assert.equal(row.logNumber, prior.logNumber);
    assert.equal(row.createdAt.getTime(), prior.createdAt.getTime() + dayMs);
    if (row.status === 'PENDING') {
      const key = JSON.stringify([row.vehicleId, row.title]);
      assert.ok(!pending.has(key), `duplicate pending schedule ${key}`);
      pending.add(key);
    }
  }
  for (const successor of recurring) {
    const predecessor = schedules.get(successor.previousScheduleId);
    assert.equal(predecessor.status, 'COMPLETED');
    assert.equal(predecessor.vehicleId, successor.vehicleId);
    assert.equal(predecessor.title, successor.title);
  }
});
