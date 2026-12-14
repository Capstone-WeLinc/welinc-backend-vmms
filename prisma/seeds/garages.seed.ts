import { Prisma } from '@prisma/client';
import { seedId } from './seed-id';

export async function seedGarages(prisma: Prisma.TransactionClient) {
  console.log('Ensuring garages...');

  const garages = await Promise.all([
    prisma.garage.upsert({
      where: { name: 'Sta. Rosa' },
      update: {
        address:
          'National Highway, Barangay Balibago, City of Santa Rosa, Laguna 4026',
      },
      create: {
        id: seedId('garage:Sta. Rosa'),
        name: 'Sta. Rosa',
        address:
          'National Highway, Barangay Balibago, City of Santa Rosa, Laguna 4026',
      },
    }),
    prisma.garage.upsert({
      where: { name: 'Marikina' },
      update: {
        address:
          'J.P. Rizal Street, Barangay Concepcion Uno, Marikina City 1807',
      },
      create: {
        id: seedId('garage:Marikina'),
        name: 'Marikina',
        address:
          'J.P. Rizal Street, Barangay Concepcion Uno, Marikina City 1807',
      },
    }),
    prisma.garage.upsert({
      where: { name: 'Pulilan' },
      update: {
        address:
          'Pulilan-Plaridel Diversion Road, Barangay Dulong Malabon, Pulilan, Bulacan 3005',
      },
      create: {
        id: seedId('garage:Pulilan'),
        name: 'Pulilan',
        address:
          'Pulilan-Plaridel Diversion Road, Barangay Dulong Malabon, Pulilan, Bulacan 3005',
      },
    }),
  ]);

  console.log(
    `  Processed ${garages.length} garages: ${garages.map((g) => g.name).join(', ')}\n`,
  );
  return garages;
}
