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
    garages.map(({ id, name }) => [name, id]),
    [
      ['Sta. Rosa', seedId('garage:Sta. Rosa')],
      ['Marikina', seedId('garage:Marikina')],
      ['Pulilan', seedId('garage:Pulilan')],
    ],
  );
  assert.equal(upserts.length, 3);
});
