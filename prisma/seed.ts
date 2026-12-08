import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { seedGarages } from './seeds/garages.seed';
import { seedUsers } from './seeds/users.seed';
import { seedVehicles } from './seeds/vehicles.seed';
import { seedVmms } from './seeds/vmms.seed';
import { seedRelationalDemoData } from './seeds/relational-demo.seed';

const pool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function clearDatabase(tx: Prisma.TransactionClient) {
  const tables = await tx.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `;

  if (tables.length === 0) return;

  const quoteIdentifier = (identifier: string) =>
    `"${identifier.replace(/"/g, '""')}"`;
  const tableList = tables
    .map(({ tablename }) => `public.${quoteIdentifier(tablename)}`)
    .join(', ');

  await tx.$executeRawUnsafe(
    `TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`,
  );
  await tx.$executeRaw`ALTER SEQUENCE maintenance_schedule_work_order_number_seq RESTART WITH 1`;
  console.log(`Cleared ${tables.length} VMMS tables before reseeding.`);
}

async function main() {
  if (
    process.env['NODE_ENV'] === 'production' &&
    process.env['SEED_ALLOW'] !== 'staging'
  ) {
    throw new Error(
      'Production seeding is disabled. Set SEED_ALLOW=staging only for an approved staging seed run.',
    );
  }
  console.log('Completely reseeding the VMMS database...');
  await prisma.$transaction(
    async (tx) => {
      await clearDatabase(tx);
      await seedGarages(tx);
      await seedUsers(tx); // copies suite people; creates no local accounts
      await seedVehicles(tx);
      await seedVmms(tx);
      await seedRelationalDemoData(tx);
    },
    { maxWait: 30_000, timeout: 120_000 },
  );
  console.log('VMMS database reseeded successfully.');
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
