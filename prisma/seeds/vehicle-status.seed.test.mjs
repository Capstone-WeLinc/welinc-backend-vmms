import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node/register');
const { syncSeededVehicleStatuses } = require('./vehicle-status.seed');

test('seed status reflects active work and preserves repair precedence', async () => {
  const vehicles = [
    { id: '1', plateNumber: 'ACTIVE', status: 'AVAILABLE' },
    { id: '2', plateNumber: 'REVIEW', status: 'AVAILABLE' },
    { id: '3', plateNumber: 'OVERDUE', status: 'UNDER_MAINTENANCE' },
    { id: '4', plateNumber: 'QUEUED', status: 'UNDER_MAINTENANCE' },
    { id: '5', plateNumber: 'REPAIR', status: 'UNDER_REPAIR' },
  ];
  const activeOrders = [
    { vehicleId: 'ACTIVE' },
    { vehicleId: 'REVIEW' },
    { vehicleId: 'OVERDUE' },
  ];
  const updates = [];
  const prisma = {
    vehicle: {
      findMany: async () => vehicles,
      updateMany: async (args) => {
        updates.push(args);
        return { count: 1 };
      },
    },
    maintenanceSchedule: {
      findMany: async () => activeOrders,
    },
  };

  await syncSeededVehicleStatuses(prisma, vehicles.map(({ plateNumber }) => plateNumber));

  assert.deepEqual(
    updates.map(({ where, data }) => [where.id, data.status]),
    [
      ['1', 'UNDER_MAINTENANCE'],
      ['2', 'UNDER_MAINTENANCE'],
      ['4', 'AVAILABLE'],
    ],
  );
  assert.ok(updates.every(({ where, data }) =>
    where.status.not === 'UNDER_REPAIR' && data.availabilityVersion.increment === 1));
});

test('seed status queries active and awaiting-review work, including in-progress overdue work', async () => {
  let query;
  const prisma = {
    vehicle: {
      findMany: async () => [],
      updateMany: async () => ({ count: 1 }),
    },
    maintenanceSchedule: {
      findMany: async (args) => {
        query = args;
        return [];
      },
    },
  };

  await syncSeededVehicleStatuses(prisma, ['TRUCK-1']);

  assert.deepEqual(query.where.OR, [
    { status: 'IN_PROGRESS' },
    { status: 'DONE' },
    {
      status: 'OVERDUE',
      workOrderProgress: {
        path: ['overdueFromStatus'],
        equals: 'IN_PROGRESS',
      },
    },
  ]);
});
