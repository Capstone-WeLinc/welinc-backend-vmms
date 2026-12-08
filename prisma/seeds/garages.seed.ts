import { Prisma } from '@prisma/client';
import { seedId } from './seed-id';

export async function seedGarages(prisma: Prisma.TransactionClient) {
  console.log('Ensuring garages...');

  const garages = await Promise.all([
    prisma.garage.upsert({
      where: { name: 'Sta. Rosa' },
      update: {},
      create: { id: seedId('garage:Sta. Rosa'), name: 'Sta. Rosa' },
    }),
    prisma.garage.upsert({
      where: { name: 'Marikina' },
      update: {},
      create: { id: seedId('garage:Marikina'), name: 'Marikina' },
    }),
    prisma.garage.upsert({
      where: { name: 'Pulilan' },
      update: {},
      create: { id: seedId('garage:Pulilan'), name: 'Pulilan' },
    }),
  ]);

  console.log(
    `  Processed ${garages.length} garages: ${garages.map((g) => g.name).join(', ')}\n`,
  );
  return garages;
}
