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
        dimensions: truck.dimensions,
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
  const recentHistoryCutoff = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000);
  const recentOdometerHistory = await prisma.vehicleAuditLog.findMany({
    where: {
      vehicleId: { in: vehicles.map((vehicle) => vehicle.id) },
      action: 'ODOMETER_UPDATED',
      fieldName: 'odometer',
      createdAt: { gte: recentHistoryCutoff },
    },
    select: { id: true, vehicleId: true, newValue: true, createdAt: true },
  });
  const recentHistoryByVehicle = new Map<string, typeof recentOdometerHistory>();
  for (const row of recentOdometerHistory) {
    const rows = recentHistoryByVehicle.get(row.vehicleId) ?? [];
    rows.push(row);
    recentHistoryByVehicle.set(row.vehicleId, rows);
  }
  const manilaDate = (date: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  const hasSufficientRecentHistory = (
    rows: typeof recentOdometerHistory,
    currentOdometer: number,
  ) => {
    const readingsByDate = new Map<string, number>();
    for (const row of [...rows].sort(
      (left, right) => left.createdAt.getTime() - right.createdAt.getTime(),
    )) {
      if (!row.newValue || !/^\d+$/.test(row.newValue)) return false;
      const reading = Number(row.newValue);
      if (!Number.isSafeInteger(reading)) return false;
      const date = manilaDate(row.createdAt);
      const previousReading = readingsByDate.get(date);
      if (previousReading !== undefined && reading < previousReading) return false;
      readingsByDate.set(date, reading);
    }
    const points = [...readingsByDate.entries()].sort(([left], [right]) =>
      left.localeCompare(right),
    );
    if (points.length < 3 || points[points.length - 1][1] !== currentOdometer) {
      return false;
    }
    const spanDays =
      (Date.parse(`${points[points.length - 1][0]}T00:00:00.000Z`) -
        Date.parse(`${points[0][0]}T00:00:00.000Z`)) /
      (24 * 60 * 60 * 1000);
    return spanDays >= 30 && points.every((point, index) =>
      index === 0 || point[1] > points[index - 1][1],
    );
  };
  const isSeedOwnedOdometerAudit = (
    vehicle: (typeof vehicles)[number],
    auditId: string,
  ) =>
    [
      seedId(`odometer:${vehicle.plateNumber}:0`),
      seedId(`odometer:${vehicle.plateNumber}:1`),
      seedId(`odometer:${vehicle.plateNumber}:2`),
      seedId(`odometer:${vehicle.plateNumber}:fleet-expansion`),
      seedId(`odometer:recent:${vehicle.plateNumber}:1`),
      seedId(`odometer:recent:${vehicle.plateNumber}:2`),
      seedId(`odometer:recent:${vehicle.plateNumber}:3`),
    ].includes(auditId);
  const recentOdometerAuditRows = vehicles.flatMap((vehicle, index) => {
    if (vehicle.id !== seedId(`vehicle:${vehicle.plateNumber}`)) return [];
    const truck = demoFleet[index];
    const existingHistory = recentHistoryByVehicle.get(vehicle.id) ?? [];
    if (
      existingHistory.some(
        (row) => !isSeedOwnedOdometerAudit(vehicle, row.id),
      ) ||
      hasSufficientRecentHistory(existingHistory, vehicle.odometer)
    ) {
      return [];
    }
    // Preserve live odometers above the demo baseline without inventing a
    // synthetic history for readings the seed does not own.
    if (vehicle.odometer !== truck.odometer) return [];

    const monthlyDistance = Math.max(1, Math.round(truck.kmPerWorkingDay * 22));
    const readings = [4, 3, 2, 1, 0].map((monthsAgo) =>
      Math.max(truck.startOdometer, vehicle.odometer - monthlyDistance * monthsAgo),
    );
    if (new Set(readings).size !== readings.length) return [];

    return [85, 55, 25].map((daysAgo, step) => ({
      id: seedId(`odometer:recent:${vehicle.plateNumber}:${step + 1}`),
      vehicleId: vehicle.id,
      userId: operationsPerson.id,
      email: operationsPerson.email.toLowerCase(),
      action: 'ODOMETER_UPDATED',
      fieldName: 'odometer',
      previousValue: String(readings[step]),
      newValue: String(readings[step + 1]),
      createdAt: new Date(today.getTime() - daysAgo * 24 * 60 * 60 * 1000),
    }));
  });
  await prisma.vehicleAuditLog.createMany({
    data: [...auditRows, ...recentOdometerAuditRows],
    skipDuplicates: true,
  });

  console.log(`  Processed ${vehicles.length} sample vehicles\n`);
  return vehicles;
}
