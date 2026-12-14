import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node/register');
const { seedGarages } = require('./garages.seed');
const { seedId } = require('./seed-id');

test('seeded garage IDs are stable across complete reseeds', async () => {
  const upserts = [];
  const prisma = {
    garage: {
      upsert: async (args) => {
        upserts.push(args);
        return args.create;
      },
    },
  };

  const garages = await seedGarages(prisma);

  assert.deepEqual(
    garages.map(({ id, name, address }) => [name, id, address]),
    [
      [
        'Sta. Rosa',
        seedId('garage:Sta. Rosa'),
        'National Highway, Barangay Balibago, City of Santa Rosa, Laguna 4026',
      ],
      [
        'Marikina',
        seedId('garage:Marikina'),
        'J.P. Rizal Street, Barangay Concepcion Uno, Marikina City 1807',
      ],
      [
        'Pulilan',
        seedId('garage:Pulilan'),
        'Pulilan-Plaridel Diversion Road, Barangay Dulong Malabon, Pulilan, Bulacan 3005',
      ],
    ],
  );
  assert.equal(upserts.length, 3);
  assert.ok(upserts.every(({ update }) => typeof update.address === 'string'));
});
