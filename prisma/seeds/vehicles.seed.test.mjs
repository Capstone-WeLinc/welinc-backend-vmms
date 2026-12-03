import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node/register');
const { seedVehicles } = require('./vehicles.seed');

const branches = [
  { id: 'garage-marikina', name: 'Marikina' },
  { id: 'garage-sta-rosa', name: 'Sta. Rosa' },
  { id: 'garage-pulilan', name: 'Pulilan' },
];

function createPrismaMock(garages = branches, existingVehicles = []) {
  const upserts = [];
  const auditRows = [];
  return {
    upserts,
    auditRows,
    garage: { findMany: async () => garages },
    vehicle: {
      findMany: async () => existingVehicles,
      upsert: async (args) => {
        upserts.push(args);
        const existing = existingVehicles.find(
          (vehicle) => vehicle.plateNumber === args.where.plateNumber,
        );
        return (
          existing ?? {
            ...args.create,
            createdAt: new Date('2026-01-01T12:00:00.000Z'),
          }
        );
      },
    },
    vehicleAuditLog: {
      createMany: async ({ data }) => {
        auditRows.push(...data);
        return { count: data.length };
      },
    },
  };
}

test('seeded vehicles receive registered garage IDs and synthetic odometer history', async () => {
  const prisma = createPrismaMock();
  await seedVehicles(prisma);

  assert.equal(prisma.upserts.length, 36);
  assert.equal(new Set(prisma.upserts.map((row) => row.create.id)).size, 36);
  for (const [garageId, count] of [
    ['garage-marikina', 16],
    ['garage-sta-rosa', 12],
    ['garage-pulilan', 8],
  ]) {
    assert.equal(
      prisma.upserts.filter((row) => row.create.garageId === garageId).length,
      count,
    );
  }
  assert.deepEqual(
    prisma.upserts
      .filter((row) => row.create.status === 'UNDER_MAINTENANCE')
      .map((row) => row.create.plateNumber)
      .sort(),
    ['DCR 5096', 'NOV 1652'],
  );
  assert.equal(prisma.auditRows.length, 108);
  for (const { create } of prisma.upserts) {
    assert.ok(create.capacity > 0);
    const history = prisma.auditRows.filter(
      (row) => row.vehicleId === create.id,
    );
    assert.equal(history.length, 3);
    assert.equal(Number(history[2].newValue), create.odometer);
    assert.equal(history[1].previousValue, history[0].newValue);
    assert.ok(Number(history[0].newValue) < Number(history[1].newValue));
    assert.ok(Number(history[1].newValue) < Number(history[2].newValue));
  }
});

test('seed does not add synthetic history to existing vehicles', async () => {
  const existingVehicles = [
    { id: 'existing-id', plateNumber: 'NDG 5821', odometer: 120000 },
  ];
  const prisma = createPrismaMock(branches, existingVehicles);
  await seedVehicles(prisma);

  assert.equal(
    prisma.auditRows.filter((row) => row.vehicleId === 'existing-id').length,
    0,
  );
  assert.deepEqual(prisma.upserts[0].update, {});
});

test('seed fails before writing vehicles when a required branch is missing', async () => {
  const prisma = createPrismaMock(branches.slice(0, 2));
  await assert.rejects(
    seedVehicles(prisma),
    /registered garage branch "Pulilan" is missing/,
  );
  assert.equal(prisma.upserts.length, 0);
});

test('seed raises a seed-owned truck that fell behind the demo reading', async () => {
  const { seedId } = require('./seed-id');
  const existingVehicles = [
    { id: seedId('vehicle:PXW 382'), plateNumber: 'PXW 382', odometer: 19000 },
    {
      id: seedId('vehicle:NDG 5821'),
      plateNumber: 'NDG 5821',
      odometer: 120000,
    },
  ];
  const prisma = createPrismaMock(branches, existingVehicles);
  await seedVehicles(prisma);

  const pxw = prisma.upserts.find((row) => row.where.plateNumber === 'PXW 382');
  assert.equal(pxw.update.odometer, 35435);
  const raised = prisma.auditRows.find(
    (row) => row.id === seedId('odometer:PXW 382:fleet-expansion'),
  );
  assert.equal(raised.previousValue, '19000');
  assert.equal(raised.newValue, '35435');

  const ndg = prisma.upserts.find(
    (row) => row.where.plateNumber === 'NDG 5821',
  );
  assert.equal('odometer' in ndg.update, false);
  assert.equal(
    prisma.auditRows.some(
      (row) => row.id === seedId('odometer:NDG 5821:fleet-expansion'),
    ),
    false,
  );
});
