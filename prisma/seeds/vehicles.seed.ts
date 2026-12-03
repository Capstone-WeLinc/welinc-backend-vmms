import { Prisma } from '@prisma/client';
import { demoFleet } from './demo-fleet';
import { seedId } from './seed-id';
import { suiteSeedPeople } from './users.seed';

export async function seedVehicles(prisma: Prisma.TransactionClient) {
  const garageNames = ['Marikina', 'Sta. Rosa', 'Pulilan'];
  const garages = await prisma.garage.findMany({
    where: { name: { in: garageNames }, isActive: true, deletedAt: null },
    select: { id: true, name: true },
  });
  const garageIds = new Map(garages.map((garage) => [garage.name, garage.id]));
  for (const name of garageNames) {
    if (!garageIds.has(name)) {
      throw new Error(
        `Cannot seed vehicles: registered garage branch "${name}" is missing.`,
      );
    }
  }

  const existing = await prisma.vehicle.findMany({
    where: { plateNumber: { in: demoFleet.map((truck) => truck.plateNumber) } },
    select: { id: true, plateNumber: true, odometer: true },
  });
  const byPlate = new Map(
    existing.map((vehicle) => [vehicle.plateNumber, vehicle]),
  );
  // A seed-owned truck whose live reading fell behind the demo fleet (an
  // older seed's reading, or a value typed in before the fleet grew) is
  // raised to the demo reading: odometers only go up, and the schedule
  // fixtures in vmms.seed.ts are sized to the demo readings. A higher live
  // reading is kept.
  const isBehindDemo = (
    previous: { odometer: number } | undefined,
    demoOdometer: number,
  ) => previous != null && previous.odometer < demoOdometer;

  const today = new Date();
  const windowStart = new Date(today);
  windowStart.setUTCFullYear(today.getUTCFullYear() - 1);
  const vehicles = await Promise.all(
    demoFleet.map((truck) => {
      const { garageName, status, odometer } = truck;
      const id = seedId(`vehicle:${truck.plateNumber}`);
      const previous = byPlate.get(truck.plateNumber);
      const metadata = {
        make: truck.make,
        model: truck.model,
        year: truck.year,
        truckSizeCategory: truck.truckSizeCategory,
        capacity: truck.capacity,
        garageId: garageIds.get(garageName)!,
        engineType: 'Diesel',
      };
      return prisma.vehicle.upsert({
        where: { plateNumber: truck.plateNumber },
        create: {
          ...metadata,
          id,
          plateNumber: truck.plateNumber,
          createdAt: windowStart,
          status,
          odometer,
        },
        // Refresh seed-owned specifications, preserving live availability and any mileage at or above the demo reading.
        update:
          previous?.id === id
            ? {
                ...metadata,
                ...(isBehindDemo(previous, odometer) ? { odometer } : {}),
              }
            : {},
      });
    }),
  );

  const operationsPerson = suiteSeedPeople().find(
    (person) =>
      person.state === 'active' &&
      person.roles.some(
        (role) => role.system === 'VMMS' && role.role === 'OPERATIONS',
      ),
  );
  if (!operationsPerson) {
    throw new Error(
      'Cannot seed odometer history without an active VMMS Operations identity.',
    );
  }

  const auditRows = vehicles.flatMap((vehicle, index) => {
    if (vehicle.id !== seedId(`vehicle:${vehicle.plateNumber}`)) return [];
    const truck = demoFleet[index];
    const readingAt = (step: number) =>
      truck.startOdometer +
      Math.round(((truck.odometer - truck.startOdometer) * step) / 3);
    const entries = [1, 2, 3].map((step) => ({
      id: seedId(`odometer:${vehicle.plateNumber}:${step - 1}`),
      vehicleId: vehicle.id,
      userId: operationsPerson.id,
      email: operationsPerson.email.toLowerCase(),
      action: 'ODOMETER_UPDATED',
      fieldName: 'odometer',
      previousValue: String(readingAt(step - 1)),
      newValue: String(readingAt(step)),
      createdAt: new Date(
        windowStart.getTime() +
          ((today.getTime() - windowStart.getTime()) * step) / 3,
      ),
    }));
    const previous = byPlate.get(vehicle.plateNumber);
    if (previous && isBehindDemo(previous, truck.odometer)) {
      entries.push({
        ...entries[2],
        id: seedId(`odometer:${truck.plateNumber}:fleet-expansion`),
        previousValue: String(previous.odometer),
        newValue: String(truck.odometer),
        createdAt: today,
      });
    }
    return entries;
  });
  await prisma.vehicleAuditLog.createMany({
    data: auditRows,
    skipDuplicates: true,
  });

  console.log(`  Processed ${vehicles.length} sample vehicles\n`);
  return vehicles;
}
