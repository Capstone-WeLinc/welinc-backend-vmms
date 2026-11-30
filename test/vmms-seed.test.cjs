// Run with: node --test test/vmms-seed.test.cjs
require('ts-node/register');
require('tsconfig-paths/register');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { demoFleet } = require('../prisma/seeds/demo-fleet');
const { seedId } = require('../prisma/seeds/seed-id');
const { seedVmms } = require('../prisma/seeds/vmms.seed');

test('maintenance seed covers every demo truck and refreshes the same work orders', async (t) => {
  // After midnight in Manila, still November 29 in UTC.
  const runAt = Date.parse('2026-11-29T18:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: runAt });
  const dayMs = 86_400_000;
  const chiefByGarage = {
    'Sta. Rosa': 'vmms.chief@welinc.com',
    Marikina: 'vmms.chief2@welinc.com',
    Pulilan: 'vmms.chief3@welinc.com',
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
      .map(truck => ({ ...truck, garageId: truck.garageName })) },
    mechanic: { findMany: async ({ where }) => where.role === 'CHIEF_MECHANIC'
      ? Object.values(chiefByGarage).map(email => ({ userId: email, email, name: email }))
      : where.name.in.map(name => ({ name, userId: name, isOutsourced: false })) },
    checklistTemplate: {
      findUnique: async ({ where }) => templates.get(where.type),
      upsert: async ({ where, create, update }) => {
        assert.deepEqual(update, {});
        if (!templates.has(where.type)) templates.set(where.type, { id: where.type, ...create });
        return templates.get(where.type);
      },
    },
    checklistItem: {
      findMany: async ({ where }) => checklistItems.get(where.checklistTemplateId) ?? [],
      createMany: async ({ data }) => {
        for (const item of data) {
          const items = checklistItems.get(item.checklistTemplateId) ?? [];
          items.push(item);
          checklistItems.set(item.checklistTemplateId, items);
        }
      },
    },
    outsourcedProvider: {
      findMany: async () => providers,
      create: async ({ data }) => providers.push(data),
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
  const windowStart = Date.parse('2025-11-30T00:00:00Z');
  const windowEnd = Date.parse('2026-11-30T00:00:00Z');
  for (const truck of demoFleet) {
    let previousReading = truck.startOdometer;
    for (let quarter = 1; quarter <= 4; quarter++) {
      const id = seedId(`schedule:annual-pms:${truck.plateNumber}:${quarter}`);
      const row = schedules.get(id);
      assert.ok(row, `missing quarterly maintenance for ${truck.plateNumber}`);
      assert.equal(row.vehicleId, truck.plateNumber);
      assert.equal(row.garageId, truck.garageName);
      assert.equal(row.chiefMechanicId, chiefByGarage[truck.garageName]);
      assert.equal(row.status, 'COMPLETED');
      assert.equal(row.workOrderProgress.maintenanceClass, 'PREVENTIVE');
      const elapsed = row.completedAt.getTime() - windowStart;
      const quarterDays = (windowEnd - windowStart) / 4;
      assert.ok(elapsed >= (quarter - 1) * quarterDays && elapsed < quarter * quarterDays);
      assert.ok(row.odometerReading >= previousReading && row.odometerReading <= truck.odometer);
      previousReading = row.odometerReading;
      const date = row.createdAt.toISOString().slice(0, 10).replaceAll('-', '');
      assert.match(row.workOrderNumber, new RegExp('^WO-' + date + '-[0-9]{6}$'));
    }
    if (truck.status === 'UNDER_MAINTENANCE') {
      assert.equal(schedules.get(seedId(`schedule:active-pms:${truck.plateNumber}`)).status, 'IN_PROGRESS');
    }
  }

  const original = new Map(schedules);
  t.mock.timers.setTime(runAt + dayMs);
  await seedVmms(prisma);
  assert.equal(providers.length, 1);
  assert.equal(templates.size, 5);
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
