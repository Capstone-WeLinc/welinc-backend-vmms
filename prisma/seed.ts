import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { seedGarages } from './seeds/garages.seed';
import { seedUsers } from './seeds/users.seed';
import { seedVehicles } from './seeds/vehicles.seed';
import { seedVmms } from './seeds/vmms.seed';
import { seedRelationalDemoData } from './seeds/relational-demo.seed';

const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function main() {
  if (
    process.env['NODE_ENV'] === 'production' &&
    process.env['SEED_ALLOW'] !== 'staging'
  ) {
    throw new Error(
      'Production seeding is disabled. Set SEED_ALLOW=staging only for an approved staging seed run.',
    );
  }
  console.log('Refreshing VMMS demo fixtures...');
  await prisma.$transaction(
    async (tx) => {
      await seedGarages(tx);
      await seedUsers(tx); // copies suite people; creates no local accounts
      await seedVehicles(tx);
      await seedVmms(tx);
      await seedRelationalDemoData(tx);
    },
    { maxWait: 30_000, timeout: 120_000 },
  );
  console.log('VMMS demo fixtures seeded successfully.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
