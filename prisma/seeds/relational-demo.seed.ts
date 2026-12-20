import {
  MaintenanceCancellationReviewStatus,
  MaintenanceScheduleExtensionAuditEventType,
  MaintenanceScheduleExtensionReviewStatus,
  MaintenanceScheduleRescheduleSource,
  MaintenanceStatus,
  Prisma,
  VehicleStatus,
} from '@prisma/client';
import {
  computeFuelEfficiency,
  isFuelEfficiencyAnomaly,
} from '../../src/modules/vmms/fuel/fuel-math';
import { suiteSeedPeople } from './users.seed';
import { seedId } from './seed-id';
import { demoFleet } from './demo-fleet';

const demoPlates = [
  'NDG 5821',
  'CAK 9043',
  'WOB 2947',
  'PXW 382',
  'TGD 908',
  'NRE 471',
];
const demoFuelAnomalyThresholdPercent = 15;
const demoMaintenanceCostThreshold = 300000;
const fuelEventsPerVehicle = 24;
const demoFuelOperators = [
  'Ramon Santos',
  'Benjie Cruz',
  'Carlo Mendoza',
  'Jose Dela Cruz',
  'Mark Reyes',
  'Alvin Garcia',
  'Dennis Flores',
  'Joel Navarro',
];
const demoFuelEfficiencyFactors = [
  0.94, 1.08, 0.99, 1.11, 0.91, 1.04, 0.97, 1.13, 0.95, 1.02, 0.88, 1.06,
  1.01, 0.93, 1.1, 0.96, 1.05, 0.9, 1.12, 0.98, 1.03, 0.92, 1.07, 0.89,
];

const demoFuelAnomalyFixtures = new Map([
  ['TGD 908', { fillUpIndex: 23, status: 'OPEN' }],
  ['NDG 5821', { fillUpIndex: 22, status: 'OPEN', acknowledged: true }],
  ['PXW 382', { fillUpIndex: 20, status: 'RESOLVED' }],
  ['NFH 8814', { fillUpIndex: 16, status: 'RESOLVED' }],
  ['NGT 2731', { fillUpIndex: 12, status: 'RESOLVED' }],
  ['NJA 9468', { fillUpIndex: 8, status: 'RESOLVED' }],
]);

const demoFuelPricePerLiter = [
  58.25, 59.1, 60.35, 62.1, 63.2, 61.8, 60.5, 59.45, 58.9, 60.2, 61.1, 62.4,
];

function roundFuelValue(value: number): number {
  return Math.round(value * 100) / 100;
}

function daysAgo(days: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  date.setUTCHours(12, 0, 0, 0);
  return date;
}

function dateOnlyDaysAgo(days: number): Date {
  const date = daysAgo(days);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function manilaDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value])) as {
    year: string;
    month: string;
    day: string;
  };
}

export async function seedRelationalDemoData(
  prisma: Prisma.TransactionClient,
): Promise<void> {
  const people = suiteSeedPeople();
  const operationsSeed = people.find(
    (person) =>
      person.state === 'active' &&
      person.roles.some(
        (role) => role.system === 'VMMS' && role.role === 'OPERATIONS',
      ),
  );
  const adminSeed = people.find(
    (person) =>
      person.state === 'active' &&
      person.roles.some(
        (role) => role.system === 'VMMS' && role.role === 'ADMIN',
      ),
  );
  if (!operationsSeed || !adminSeed) {
    throw new Error(
      'Cannot seed relational demo records without active VMMS Operations and Admin identities.',
    );
  }
  const seedPeople = await prisma.vmmsPerson.findMany({
    where: {
      authUserId: { in: [operationsSeed.id, adminSeed.id] },
      isActive: true,
      deleted: false,
      erased: false,
    },
  });
  const hasActiveRole = (
    person: (typeof seedPeople)[number] | undefined,
    role: 'OPERATIONS' | 'ADMIN',
  ) =>
    Boolean(
      person?.roles.includes(role) && !person.temporaryRoles.includes(role),
    );
  const operations = seedPeople.find(
    (person) => person.authUserId === operationsSeed.id,
  );
  const admin = seedPeople.find((person) => person.authUserId === adminSeed.id);
  if (
    !operations ||
    !admin ||
    !hasActiveRole(operations, 'OPERATIONS') ||
    !hasActiveRole(admin, 'ADMIN')
  ) {
    throw new Error(
      'Cannot seed relational demo records: active local VMMS Operations and Admin identities are required.',
    );
  }

  // Seed a representative fuel history across all three vehicle classes and
  // keep each anomaly scenario, rather than generating history for the whole fleet.
  const fuelDemoPlates = [...demoFuelAnomalyFixtures.keys()];
  const vehicles = await prisma.vehicle.findMany({
    where: {
      plateNumber: { in: [...new Set([...demoPlates, ...fuelDemoPlates])] },
      isActive: true,
      deletedAt: null,
    },
    select: {
      id: true,
      plateNumber: true,
      odometer: true,
    },
  });
  const vehiclesByPlate = new Map(
    vehicles.map((vehicle) => [vehicle.plateNumber, vehicle]),
  );
  const missingVehicle = demoPlates.find(
    (plate) => !vehiclesByPlate.has(plate),
  );
  if (missingVehicle) {
    throw new Error(
      `Cannot seed relational demo records: active vehicle "${missingVehicle}" is missing.`,
    );
  }

  const scheduleIdentities = [
    'ndg-oil-change-history',
    'cak-outsourced-fuel-injection-service',
    'wob-brake-inspection-odometer-overdue',
    'pxw-general-inspection-cancelled',
    'nre-brake-inspection-upcoming',
    'active-cooling-service-nfh',
  ];
  const scheduleIds = scheduleIdentities.map((identity) =>
    seedId(`schedule:${identity}`),
  );
  const schedules = await prisma.maintenanceSchedule.findMany({
    where: { id: { in: scheduleIds } },
  });
  const schedulesByIdentity = new Map(
    scheduleIdentities
      .map((identity, index) => {
        const schedule = schedules.find(
          (entry) => entry.id === scheduleIds[index],
        );
        return schedule ? ([identity, schedule] as const) : null;
      })
      .filter(
        (entry): entry is readonly [string, (typeof schedules)[number]] =>
          entry !== null,
      ),
  );
  const requiredSchedule = (identity: string) => {
    const schedule = schedulesByIdentity.get(identity);
    if (!schedule) {
      throw new Error(
        `Cannot seed relational demo records: maintenance fixture "${identity}" is missing.`,
      );
    }
    return schedule;
  };

  await prisma.directorySyncState.upsert({
    where: { id: 'auth' },
    update: {},
    create: { id: 'auth' },
  });

  const stationFixtures = [
    { key: 'marikina', garage: 'Marikina', name: 'Petron Marcos Highway - Marikina' },
    { key: 'sta-rosa', garage: 'Sta. Rosa', name: 'Shell Balibago - Sta. Rosa' },
    { key: 'pulilan', garage: 'Pulilan', name: 'Caltex Pulilan - NLEX' },
  ];
  const fuelStations = await Promise.all(
    stationFixtures.map(async ({ key, name }) => {
      const id = seedId(`fuel-station:demo:${key}`);
      const existingStation = await prisma.fuelStation.findUnique({
        where: { name },
      });
      if (existingStation && existingStation.id !== id) {
        throw new Error(
          `Cannot seed fuel demo records: station "${name}" exists but is not owned by this seed.`,
        );
      }
      return prisma.fuelStation.upsert({
        where: { id },
        update: { name, isActive: true },
        create: { id, name, isActive: true },
      });
    }),
  );
  const stationByGarage = new Map(
    stationFixtures.map((fixture, index) => [
      fixture.garage,
      fuelStations[index],
    ]),
  );

  const previousFuelSetting = await prisma.fuelAnomalySetting.findUnique({
    where: { id: 'default' },
  });
  const fuelThreshold =
    previousFuelSetting == null
      ? null
      : Number(previousFuelSetting.thresholdPercent);
  const fuelAnomalySetting =
    fuelThreshold === demoFuelAnomalyThresholdPercent
      ? previousFuelSetting
      : await prisma.fuelAnomalySetting.upsert({
          where: { id: 'default' },
          update: {
            thresholdPercent: demoFuelAnomalyThresholdPercent,
            updatedById: admin.authUserId,
            updatedByEmail: admin.email.toLowerCase(),
          },
          create: {
            id: 'default',
            thresholdPercent: demoFuelAnomalyThresholdPercent,
            updatedById: admin.authUserId,
            updatedByEmail: admin.email.toLowerCase(),
          },
        });
  if (fuelThreshold !== demoFuelAnomalyThresholdPercent) {
    await prisma.fuelAnomalyThresholdAudit.create({
      data: {
        actorId: admin.authUserId,
        actorEmail: admin.email.toLowerCase(),
        previousThreshold: previousFuelSetting?.thresholdPercent ?? null,
        newThreshold: demoFuelAnomalyThresholdPercent,
      },
    });
  }

  const previousCostingSetting =
    await prisma.maintenanceCostingSetting.findUnique({
      where: { id: 'default' },
    });
  const costingThreshold =
    previousCostingSetting?.threshold == null
      ? null
      : Number(previousCostingSetting.threshold);
  if (costingThreshold !== demoMaintenanceCostThreshold) {
    await prisma.maintenanceCostingSetting.upsert({
      where: { id: 'default' },
      update: {
        threshold: demoMaintenanceCostThreshold,
        updatedById: admin.authUserId,
        updatedByEmail: admin.email.toLowerCase(),
      },
      create: {
        threshold: demoMaintenanceCostThreshold,
        updatedById: admin.authUserId,
        updatedByEmail: admin.email.toLowerCase(),
      },
    });
    await prisma.maintenanceCostingThresholdAudit.create({
      data: {
        actorId: admin.authUserId,
        actorEmail: admin.email.toLowerCase(),
        previousThreshold: previousCostingSetting?.threshold ?? null,
        newThreshold: demoMaintenanceCostThreshold,
      },
    });
  }
  if (!fuelAnomalySetting) {
    throw new Error(
      'Cannot seed relational demo records: fuel anomaly threshold was not saved.',
    );
  }

  const templates = await prisma.checklistTemplate.findMany({
    where: {
      type: {
        in: [
          'Oil Change',
          'Brake Inspection',
          'Engine Tune-up',
          'Tire Rotation',
          'General Inspection',
        ],
      },
      deletedAt: null,
    },
    select: { id: true, type: true },
  });
  const requiredTemplateTypes = [
    'Oil Change',
    'Brake Inspection',
    'Engine Tune-up',
    'Tire Rotation',
    'General Inspection',
  ];
  const availableTemplateTypes = new Set(templates.map(({ type }) => type));
  const missingTemplate = requiredTemplateTypes.find(
    (type) => !availableTemplateTypes.has(type),
  );
  if (missingTemplate) {
    throw new Error(
      `Cannot seed vehicle maintenance defaults: checklist template "${missingTemplate}" is missing.`,
    );
  }
  const templateIntervals: Record<string, [number, number]> = {
    'Oil Change': [5000, 500],
    'Brake Inspection': [10000, 1000],
    'Engine Tune-up': [15000, 1000],
    'Tire Rotation': [8000, 500],
    'General Inspection': [12000, 1000],
  };
  const maintenanceDefaults = vehicles.flatMap((vehicle) =>
    templates.map((template) => ({
      vehicleId: vehicle.id,
      checklistTemplateId: template.id,
      intervalKm: templateIntervals[template.type][0],
      bufferDistanceKm: templateIntervals[template.type][1],
    })),
  );
  await prisma.vehicleMaintenanceDefault.createMany({
    data: maintenanceDefaults,
    skipDuplicates: true,
  });

  const cancelledSchedule = requiredSchedule(
    'pxw-general-inspection-cancelled',
  );
  await prisma.maintenanceScheduleCancellation.createMany({
    data: [
      {
        id: seedId('schedule-cancellation:pxw-general-inspection'),
        scheduleId: cancelledSchedule.id,
        actorId: operations.authUserId,
        actorName: operations.name,
        actorEmail: operations.email.toLowerCase(),
        reason: 'The inspection was cancelled after the vehicle was reassigned for an urgent repair.',
        previousStatus: MaintenanceStatus.UPCOMING,
        reviewStatus: MaintenanceCancellationReviewStatus.APPROVED,
        reviewedById: admin.authUserId,
        reviewedByName: admin.name,
        reviewedByEmail: admin.email.toLowerCase(),
        reviewReason: 'Approved after confirming the reassignment with the fleet supervisor.',
        reviewedAt: daysAgo(29),
        createdAt: daysAgo(30),
      },
    ],
    skipDuplicates: true,
  });

  const pendingCancellationSchedule = requiredSchedule(
    'nre-brake-inspection-upcoming',
  );
  const pendingCancellationData = {
    scheduleId: pendingCancellationSchedule.id,
    actorId: operations.authUserId,
    actorName: operations.name,
    actorEmail: operations.email.toLowerCase(),
    reason:
      'The vehicle was reassigned to a higher-priority delivery route before maintenance started.',
    previousStatus: pendingCancellationSchedule.status,
    reviewStatus: MaintenanceCancellationReviewStatus.PENDING,
    reviewedById: null,
    reviewedByName: null,
    reviewedByEmail: null,
    reviewReason: null,
    reviewedAt: null,
    createdAt: daysAgo(1),
  };
  await prisma.maintenanceScheduleCancellation.upsert({
    where: { id: seedId('schedule-cancellation:nre-brake-inspection-pending') },
    update: pendingCancellationData,
    create: {
      id: seedId('schedule-cancellation:nre-brake-inspection-pending'),
      ...pendingCancellationData,
    },
  });

  const legacyExtensionId = seedId('schedule-extension:cak-brake-inspection');
  const legacyExtension = await prisma.maintenanceScheduleExtension.findUnique({
    where: { id: legacyExtensionId },
  });
  if (legacyExtension?.reviewStatus === MaintenanceScheduleExtensionReviewStatus.PENDING) {
    const now = new Date();
    const legacySchedule = await prisma.maintenanceSchedule.findUnique({
      where: { id: legacyExtension.scheduleId },
      select: { targetDueDate: true },
    });
    const rejected = await prisma.maintenanceScheduleExtension.updateMany({
      where: {
        id: legacyExtension.id,
        reviewStatus: MaintenanceScheduleExtensionReviewStatus.PENDING,
      },
      data: {
        reviewStatus: MaintenanceScheduleExtensionReviewStatus.REJECTED,
        reviewedById: admin.authUserId,
        reviewedByName: admin.name,
        reviewedByEmail: admin.email.toLowerCase(),
        approvedDueDate: null,
        reviewReason:
          'This legacy demo request used Operations as the requester. The corrected fixture is submitted by the assigned Mechanic.',
        reviewedAt: now,
      },
    });
    if (rejected.count === 1) {
      await prisma.maintenanceScheduleExtensionAudit.createMany({
        data: [
          {
            id: seedId('schedule-extension-audit:cak-legacy-rejected'),
            scheduleId: legacyExtension.scheduleId,
            extensionId: legacyExtension.id,
            eventType: MaintenanceScheduleExtensionAuditEventType.REJECTED,
            actorId: admin.authUserId,
            actorName: admin.name,
            actorEmail: admin.email.toLowerCase(),
            previousDueDate: legacySchedule?.targetDueDate ?? null,
            requestedDueDate: legacyExtension.requestedDueDate,
            approvedDueDate: null,
            reason:
              'This legacy demo request used Operations as the requester. The corrected fixture is submitted by the assigned Mechanic.',
            recordedAt: now,
          },
        ],
        skipDuplicates: true,
      });
    }
  }

  const activeSchedule = requiredSchedule('active-cooling-service-nfh');
  const extensionMechanic = activeSchedule.assignedMechanicId
    ? await prisma.vmmsPerson.findUnique({
        where: { authUserId: activeSchedule.assignedMechanicId },
      })
    : null;
  if (
    !extensionMechanic ||
    !extensionMechanic.isActive ||
    extensionMechanic.deleted ||
    extensionMechanic.erased ||
    !extensionMechanic.roles.includes('MECHANIC') ||
    extensionMechanic.temporaryRoles.includes('MECHANIC')
  ) {
    throw new Error(
      'Cannot seed the extension review fixture: its assigned mechanic must be active and have a permanent VMMS Mechanic role.',
    );
  }
  const extensionId = seedId('schedule-extension:nfh-cooling-service');
  const extensionData = {
    scheduleId: activeSchedule.id,
    actorId: extensionMechanic.authUserId,
    actorName: extensionMechanic.name,
    actorEmail: extensionMechanic.email.toLowerCase(),
    requestedDueDate: null,
    approvedDueDate: null,
    reason:
      'The cooling-system repair needs additional diagnostic time before the work can be completed safely.',
    reviewStatus: MaintenanceScheduleExtensionReviewStatus.PENDING,
    reviewedById: null,
    reviewedByName: null,
    reviewedByEmail: null,
    reviewReason: null,
    reviewedAt: null,
    createdAt: daysAgo(2),
  };
  const extension = await prisma.maintenanceScheduleExtension.upsert({
    where: { id: extensionId },
    update: extensionData,
    create: {
      id: extensionId,
      ...extensionData,
    },
  });
  await prisma.maintenanceScheduleExtensionAudit.createMany({
    data: [
      {
        id: seedId('schedule-extension-audit:nfh-cooling-service-requested'),
        scheduleId: activeSchedule.id,
        extensionId: extension.id,
        eventType: MaintenanceScheduleExtensionAuditEventType.REQUESTED,
        actorId: extension.actorId,
        actorName: extension.actorName,
        actorEmail: extension.actorEmail,
        previousDueDate: activeSchedule.targetDueDate,
        requestedDueDate: null,
        approvedDueDate: null,
        reason: extension.reason,
        recordedAt: daysAgo(2),
      },
    ],
    skipDuplicates: true,
  });

  const completedSchedule = requiredSchedule('ndg-oil-change-history');
  const newTargetDueDate = activeSchedule.targetDueDate ?? dateOnlyDaysAgo(-7);
  const previousTargetDueDate = new Date(
    newTargetDueDate.getTime() - 7 * 24 * 60 * 60 * 1000,
  );
  await prisma.maintenanceScheduleRescheduleAudit.createMany({
    data: [
      {
        id: seedId('schedule-reschedule-audit:cak-brake-inspection'),
        scheduleId: activeSchedule.id,
        source: MaintenanceScheduleRescheduleSource.MANUAL_UPDATE,
        actorId: operations.authUserId,
        actorName: operations.name,
        actorEmail: operations.email.toLowerCase(),
        previousStartDate: activeSchedule.startDate,
        newStartDate: activeSchedule.startDate,
        previousTargetDueDate,
        newTargetDueDate,
        changedAt: daysAgo(4),
      },
    ],
    skipDuplicates: true,
  });

  const unlockId = seedId('maintenance-log-edit-unlock:ndg-oil-change');
  const unlockData = {
    scheduleId: completedSchedule.id,
    actorId: operations.authUserId,
    actorName: operations.name,
    actorEmail: operations.email.toLowerCase(),
    reason: 'The odometer entry needs correction to match the signed service record.',
    reviewStatus: MaintenanceCancellationReviewStatus.APPROVED,
    reviewedById: admin.authUserId,
    reviewedByName: admin.name,
    reviewedByEmail: admin.email.toLowerCase(),
    reviewReason: 'Approved after verifying the signed service record.',
    reviewedAt: daysAgo(39),
    activatedAt: daysAgo(39),
    createdAt: daysAgo(40),
    consumedAt: daysAgo(38),
  };
  const unlock = await prisma.maintenanceLogEditUnlock.upsert({
    where: { id: unlockId },
    update: unlockData,
    create: {
      id: unlockId,
      ...unlockData,
    },
  });
  await prisma.maintenanceLogEditAudit.createMany({
    data: [
      {
        id: seedId('maintenance-log-edit-audit:ndg-oil-change'),
        scheduleId: completedSchedule.id,
        unlockId: unlock.id,
        actorId: operations.authUserId,
        actorName: operations.name,
        actorEmail: operations.email.toLowerCase(),
        unlockReason: unlock.reason,
        fieldName: 'maintenanceRemarks',
        previousValue: 'Oil and filter changed; service completed.',
        newValue: 'Oil and filter changed; service completed at 82,460 km.',
        changedAt: daysAgo(38),
      },
    ],
    skipDuplicates: true,
  });

  const assignedSchedule = schedulesByIdentity.get(
    'nre-brake-inspection-upcoming',
  );
  if (assignedSchedule) {
    const assignedRecipients = [
      ...new Set(
        [assignedSchedule.assignedMechanicId, assignedSchedule.chiefMechanicId]
          .filter((userId): userId is string => Boolean(userId)),
      ),
    ];
    for (const userId of assignedRecipients) {
      const notificationId =
        userId === assignedSchedule.assignedMechanicId
          ? seedId('maintenance-notification:nre-brake-created')
          : seedId('maintenance-notification:nre-brake-created:chief');
      await prisma.maintenanceNotification.upsert({
        where: { id: notificationId },
        update: {
          userId,
          scheduleId: assignedSchedule.id,
          kind: 'CREATED',
          message: `A maintenance work order has been assigned to you: ${assignedSchedule.title} (${assignedSchedule.vehicleId}).`,
          readAt: null,
        },
        create: {
          id: notificationId,
          userId,
          scheduleId: assignedSchedule.id,
          kind: 'CREATED',
          message: `A maintenance work order has been assigned to you: ${assignedSchedule.title} (${assignedSchedule.vehicleId}).`,
        },
      });
    }
  }

  const missingFuelVehicle = fuelDemoPlates.find(
    (plate) => !vehiclesByPlate.has(plate),
  );
  if (missingFuelVehicle) {
    throw new Error(
      `Cannot seed fuel demo records: active vehicle "${missingFuelVehicle}" is missing.`,
    );
  }
  const fuelVehicle = vehiclesByPlate.get('TGD 908');
  if (!fuelVehicle) {
    throw new Error(
      'Cannot seed fuel demo records: vehicle TGD 908 is missing.',
    );
  }

  const fuelVehicles = fuelDemoPlates.map((plate) => vehiclesByPlate.get(plate)!);
  const fuelFillUps = fuelVehicles.flatMap((vehicle, vehicleIndex) => {
    const fleetFixture = demoFleet.find(
      (candidate) => candidate.plateNumber === vehicle.plateNumber,
    );
    const category = fleetFixture?.truckSizeCategory ?? 'Light Duty';
    const distancePerCycle = category === 'Heavy Duty' ? 720 : category === 'Medium Duty' ? 590 : 450;
    const baseEfficiency = category === 'Heavy Duty' ? 4.1 : category === 'Medium Duty' ? 5.2 : 6.4;
    const dayGaps = Array.from(
      { length: fuelEventsPerVehicle - 1 },
      (_, index) => 11 + ((vehicleIndex * 5 + index * 7) % 10),
    );
    const totalDayGaps = dayGaps.reduce((sum, gap) => sum + gap, 0);
    const dayOffsets = Array.from(
      { length: fuelEventsPerVehicle },
      (_, index) =>
        Math.round(
          355 *
            dayGaps.slice(index).reduce((sum, gap) => sum + gap, 0) /
            totalDayGaps,
        ),
    );
    const distanceSteps = Array.from(
      { length: fuelEventsPerVehicle },
      (_, index) =>
        Math.round(
          distancePerCycle *
            (0.82 + ((vehicleIndex * 11 + index * 13) % 37) / 100),
        ),
    );
    const historyDistance = distanceSteps.reduce((sum, distance) => sum + distance, 0);
    if (vehicle.odometer <= historyDistance) {
      throw new Error(
        `Cannot seed fuel demo records: vehicle ${vehicle.plateNumber} needs at least ${historyDistance} km to seed a year of history.`,
      );
    }
    const anomalyFixture = demoFuelAnomalyFixtures.get(vehicle.plateNumber);
    const station = stationByGarage.get(fleetFixture?.garageName ?? 'Marikina') ?? fuelStations[0];

    return Array.from({ length: fuelEventsPerVehicle }, (_, index) => {
      const dayOffset = dayOffsets[index]!;
      const odometer =
        vehicle.odometer -
        distanceSteps
          .slice(index + 1)
          .reduce((sum, distance) => sum + distance, 0);
      const previousOdometer = odometer - distanceSteps[index]!;
      const normalEfficiency = roundFuelValue(
        baseEfficiency *
          demoFuelEfficiencyFactors[
            (vehicleIndex * 5 + index * 7) % demoFuelEfficiencyFactors.length
          ],
      );
      const isAnomalousFillUp = anomalyFixture?.fillUpIndex === index;
      const targetEfficiency = isAnomalousFillUp ? normalEfficiency * 0.65 : normalEfficiency;
      const liters = roundFuelValue(distanceSteps[index]! / targetEfficiency);
      const monthsIntoHistory = Math.min(11, Math.floor((355 - dayOffset) / 30));
      const pricePerLiter = demoFuelPricePerLiter[monthsIntoHistory];
      const legacyTgdIdentity = vehicle.plateNumber === 'TGD 908' && index < 4;
      const identity = legacyTgdIdentity
        ? `fuel-fill-up:tgd-demo:${index + 1}`
        : `fuel-fill-up:demo:${vehicle.plateNumber.replace(/\s+/g, '-').toLowerCase()}:${String(index + 1).padStart(2, '0')}`;
      const createdAt = daysAgo(dayOffset);
      return {
        id: seedId(identity),
        vehicleId: vehicle.id,
        stationId: station.id,
        stationNameSnapshot: station.name,
        filledBy: demoFuelOperators[(vehicleIndex + index) % demoFuelOperators.length],
        enteredById: operations.authUserId,
        entryDate: dateOnlyDaysAgo(dayOffset),
        liters,
        pricePerLiter,
        totalCost: roundFuelValue(liters * pricePerLiter),
        poNumber: `FUEL-${manilaDateParts(createdAt).year}-${vehicle.plateNumber.replace(/\s+/g, '')}-${String(index + 1).padStart(2, '0')}`,
        siNumber: `SI-${vehicle.plateNumber.replace(/\s+/g, '')}-${String(index + 1).padStart(2, '0')}`,
        product: 'Diesel',
        odometer,
        isFullTank: true,
        isVoided: false,
        voidReason: null,
        voidedById: null,
        voidedAt: null,
        createdAt,
        demo: {
          vehiclePlate: vehicle.plateNumber,
          index,
          dayOffset,
          previousOdometer,
          normalEfficiency,
          anomalyFixture,
        },
      };
    });
  });

  const persistedFuelFillUps = fuelFillUps.map(({ demo: _demo, ...fillUp }) => fillUp);
  for (let offset = 0; offset < persistedFuelFillUps.length; offset += 50) {
    await Promise.all(
      persistedFuelFillUps.slice(offset, offset + 50).map(({ id, ...data }) =>
        prisma.fuelFillUp.upsert({
          where: { id },
          create: { id, ...data },
          update: data,
        }),
      ),
    );
  }

  const legacyTgdFillUpIds = new Set(
    [1, 2, 3, 4].map((index) => seedId(`fuel-fill-up:tgd-demo:${index}`)),
  );
  const fuelAuditRows = persistedFuelFillUps.map((fillUp) => ({
    id: legacyTgdFillUpIds.has(fillUp.id)
      ? seedId(`fuel-audit-log:tgd-demo:${[...legacyTgdFillUpIds].indexOf(fillUp.id) + 1}`)
      : seedId(`fuel-audit-log:demo:${fillUp.id}`),
    fillUpId: fillUp.id,
    actorId: operations.authUserId,
    actorEmail: operations.email.toLowerCase(),
    action: 'CREATED',
    createdAt: fillUp.createdAt,
  }));
  await prisma.fuelAuditLog.createMany({
    data: fuelAuditRows,
    skipDuplicates: true,
  });

  const editedFuelFixture = fuelFillUps.find(
    (fillUp) => fillUp.demo.vehiclePlate === 'TGD 908' && fillUp.demo.index === 15,
  );
  const rejectedVoidFixture = fuelFillUps.find(
    (fillUp) => fillUp.demo.vehiclePlate === 'NDG 5821' && fillUp.demo.index === 11,
  );
  const editedFuelEntry = persistedFuelFillUps.find(
    (fillUp) => fillUp.id === editedFuelFixture?.id,
  );
  const rejectedVoidEntry = persistedFuelFillUps.find(
    (fillUp) => fillUp.id === rejectedVoidFixture?.id,
  );
  if (!editedFuelFixture || !editedFuelEntry || !rejectedVoidFixture || !rejectedVoidEntry) {
    throw new Error('Cannot seed historical fuel audit examples without their fill-up records.');
  }
  const previousSiNumber = editedFuelEntry.siNumber;
  const correctedSiNumber = previousSiNumber?.replace(/-(\d{2})$/, '-0$1');
  if (!previousSiNumber || !correctedSiNumber || correctedSiNumber === previousSiNumber) {
    throw new Error('Cannot seed historical fuel audit example: expected a two-digit SI number.');
  }
  editedFuelEntry.siNumber = correctedSiNumber;

  const editReason = 'Corrected the SI number after matching the station receipt.';
  const editRequestId = seedId('fuel-change-request:audit-history:tgd-908:si-correction');
  const editRequestedAt = daysAgo(Math.max(4, editedFuelFixture.demo.dayOffset - 1));
  const editReviewedAt = new Date(editRequestedAt.getTime() + 18 * 60 * 60 * 1000);
  const editAppliedAt = new Date(editReviewedAt.getTime() + 30 * 60 * 1000);
  await prisma.fuelChangeRequest.upsert({
    where: { id: editRequestId },
    update: {
      fillUpId: editedFuelEntry.id,
      kind: 'EDIT',
      actorId: operations.authUserId,
      actorEmail: operations.email.toLowerCase(),
      actorRole: 'OPERATIONS',
      reason: editReason,
      reviewStatus: 'APPROVED',
      reviewedById: admin.authUserId,
      reviewedByEmail: admin.email.toLowerCase(),
      reviewReason: null,
      reviewedAt: editReviewedAt,
      activatedAt: editReviewedAt,
      consumedAt: editAppliedAt,
      createdAt: editRequestedAt,
    },
    create: {
      id: editRequestId,
      fillUpId: editedFuelEntry.id,
      kind: 'EDIT',
      actorId: operations.authUserId,
      actorEmail: operations.email.toLowerCase(),
      actorRole: 'OPERATIONS',
      reason: editReason,
      reviewStatus: 'APPROVED',
      reviewedById: admin.authUserId,
      reviewedByEmail: admin.email.toLowerCase(),
      reviewedAt: editReviewedAt,
      activatedAt: editReviewedAt,
      consumedAt: editAppliedAt,
      createdAt: editRequestedAt,
    },
  });

  const voidReason = 'Possible duplicate entry found during receipt reconciliation.';
  const voidReviewReason = 'The station receipt and odometer sequence confirm this is a separate fill-up.';
  const voidRequestId = seedId('fuel-change-request:audit-history:ndg-5821:void-rejected');
  const voidRequestedAt = daysAgo(Math.max(4, rejectedVoidFixture.demo.dayOffset - 1));
  const voidReviewedAt = new Date(voidRequestedAt.getTime() + 22 * 60 * 60 * 1000);
  await prisma.fuelChangeRequest.upsert({
    where: { id: voidRequestId },
    update: {
      fillUpId: rejectedVoidEntry.id,
      kind: 'VOID',
      actorId: operations.authUserId,
      actorEmail: operations.email.toLowerCase(),
      actorRole: 'OPERATIONS',
      reason: voidReason,
      reviewStatus: 'REJECTED',
      reviewedById: admin.authUserId,
      reviewedByEmail: admin.email.toLowerCase(),
      reviewReason: voidReviewReason,
      reviewedAt: voidReviewedAt,
      activatedAt: null,
      consumedAt: null,
      createdAt: voidRequestedAt,
    },
    create: {
      id: voidRequestId,
      fillUpId: rejectedVoidEntry.id,
      kind: 'VOID',
      actorId: operations.authUserId,
      actorEmail: operations.email.toLowerCase(),
      actorRole: 'OPERATIONS',
      reason: voidReason,
      reviewStatus: 'REJECTED',
      reviewedById: admin.authUserId,
      reviewedByEmail: admin.email.toLowerCase(),
      reviewReason: voidReviewReason,
      reviewedAt: voidReviewedAt,
      createdAt: voidRequestedAt,
    },
  });

  await prisma.fuelAuditLog.createMany({
    data: [
      {
        id: seedId('fuel-audit-log:audit-history:tgd-908:si-edit-requested'),
        fillUpId: editedFuelEntry.id,
        actorId: operations.authUserId,
        actorEmail: operations.email.toLowerCase(),
        action: 'EDIT_REQUESTED',
        reason: editReason,
        details: { requestId: editRequestId },
        createdAt: editRequestedAt,
      },
      {
        id: seedId('fuel-audit-log:audit-history:tgd-908:si-edit-approved'),
        fillUpId: editedFuelEntry.id,
        actorId: admin.authUserId,
        actorEmail: admin.email.toLowerCase(),
        action: 'EDIT_APPROVED',
        reason: editReason,
        details: { requestId: editRequestId, requesterId: operations.authUserId },
        createdAt: editReviewedAt,
      },
      {
        id: seedId('fuel-audit-log:audit-history:tgd-908:si-edited'),
        fillUpId: editedFuelEntry.id,
        actorId: operations.authUserId,
        actorEmail: operations.email.toLowerCase(),
        action: 'EDITED',
        reason: editReason,
        details: {
          requestId: editRequestId,
          before: { siNumber: previousSiNumber },
          after: { siNumber: correctedSiNumber },
        } satisfies Prisma.InputJsonValue,
        createdAt: editAppliedAt,
      },
      {
        id: seedId('fuel-audit-log:audit-history:ndg-5821:void-requested'),
        fillUpId: rejectedVoidEntry.id,
        actorId: operations.authUserId,
        actorEmail: operations.email.toLowerCase(),
        action: 'VOID_REQUESTED',
        reason: voidReason,
        details: { requestId: voidRequestId, actorRole: 'OPERATIONS' },
        createdAt: voidRequestedAt,
      },
      {
        id: seedId('fuel-audit-log:audit-history:ndg-5821:void-rejected'),
        fillUpId: rejectedVoidEntry.id,
        actorId: admin.authUserId,
        actorEmail: admin.email.toLowerCase(),
        action: 'VOID_REJECTED',
        reason: voidReviewReason,
        details: { requestId: voidRequestId, requesterId: operations.authUserId },
        createdAt: voidReviewedAt,
      },
    ],
    skipDuplicates: true,
  });

  const anomalyRows = [...demoFuelAnomalyFixtures.entries()].flatMap(
    ([plate, fixture]) => {
      const fillUpIndex = fuelFillUps.findIndex(
        (fillUp) =>
          fillUp.demo.vehiclePlate === plate &&
          fillUp.demo.index === fixture.fillUpIndex,
      );
      const anomalyFillUp = fuelFillUps[fillUpIndex];
      const persistedFillUp = persistedFuelFillUps[fillUpIndex];
      const priorFuelFillUps = fuelFillUps
        .filter(
          (fillUp) =>
            fillUp.demo.vehiclePlate === plate &&
            fillUp.demo.index > 0 &&
            fillUp.demo.index < fixture.fillUpIndex,
        )
        .slice(-5);
      const previousEfficiencies = priorFuelFillUps
        .map((fillUp) =>
          computeFuelEfficiency(
            fillUp.demo.previousOdometer,
            fillUp.odometer,
            fillUp.liters,
          ),
        )
        .filter((value): value is number => value !== null);
      const rollingAverage = roundFuelValue(
        previousEfficiencies.reduce((sum, value) => sum + value, 0) /
          previousEfficiencies.length,
      );
      const efficiency =
        computeFuelEfficiency(
          anomalyFillUp.demo.previousOdometer,
          anomalyFillUp.odometer,
          anomalyFillUp.liters,
        ) ?? 0;
      if (
        !persistedFillUp ||
        !isFuelEfficiencyAnomaly(
          efficiency,
          rollingAverage,
          Number(fuelAnomalySetting.thresholdPercent),
        )
      ) {
        throw new Error(
          `Cannot seed fuel anomaly for ${plate}: generated fill-up does not cross the persisted threshold.`,
        );
      }
      const dayOffset = anomalyFillUp.demo.dayOffset;
      const resolved = fixture.status === 'RESOLVED';
      const acknowledged = Boolean('acknowledged' in fixture && fixture.acknowledged);
      const anomalyId =
        plate === 'TGD 908'
          ? seedId('fuel-anomaly:tgd-demo')
          : seedId(`fuel-anomaly:demo:${plate.replace(/\s+/g, '-').toLowerCase()}`);
      const anomalyData = {
        fillUpId: persistedFillUp.id,
        vehicleId: persistedFillUp.vehicleId,
        efficiency,
        rollingAverage,
        thresholdPercent: Number(fuelAnomalySetting.thresholdPercent),
        baselineSamples: previousEfficiencies.length,
        status: fixture.status,
        note: resolved
          ? 'Injector return hose inspected; follow-up fill-ups returned to the expected range.'
          : null,
        notedAt: null,
        notedById: null,
        acknowledgedAt: acknowledged ? daysAgo(Math.max(0, dayOffset - 2)) : null,
        acknowledgedById: acknowledged ? admin.authUserId : null,
        acknowledgment: acknowledged
          ? 'Reviewed by the fleet Admin; monitor the next full-tank cycle.'
          : null,
        resolvedAt: resolved ? daysAgo(Math.max(0, dayOffset - 2)) : null,
        resolvedById: resolved ? operations.authUserId : null,
        notifiedDay1At: dayOffset >= 1 ? daysAgo(Math.max(0, dayOffset - 1)) : null,
        notifiedDay3At: dayOffset >= 3 ? daysAgo(Math.max(0, dayOffset - 3)) : null,
        notifiedDay7At: dayOffset >= 7 ? daysAgo(Math.max(0, dayOffset - 7)) : null,
        createdAt: persistedFillUp.createdAt,
      };
      return [{
        id: anomalyId,
        vehiclePlate: plate,
        fillUp: persistedFillUp,
        data: anomalyData,
        auditRows: [
          {
            id: seedId(`fuel-audit-log:demo-anomaly:${plate.replace(/\s+/g, '-').toLowerCase()}:detected`),
            fillUpId: persistedFillUp.id,
            actorId: operations.authUserId,
            actorEmail: operations.email.toLowerCase(),
            action: 'ANOMALY_DETECTED',
            details: { anomalyId, efficiency, rollingAverage, thresholdPercent: Number(fuelAnomalySetting.thresholdPercent), baselineSamples: previousEfficiencies.length } satisfies Prisma.InputJsonValue,
            createdAt: persistedFillUp.createdAt,
          },
          ...(acknowledged
            ? [{
                id: seedId(`fuel-audit-log:demo-anomaly:${plate.replace(/\s+/g, '-').toLowerCase()}:acknowledged`),
                fillUpId: persistedFillUp.id,
                actorId: admin.authUserId,
                actorEmail: admin.email.toLowerCase(),
                action: 'ANOMALY_ACKNOWLEDGED',
                details: { anomalyId } satisfies Prisma.InputJsonValue,
                createdAt: anomalyData.acknowledgedAt ?? persistedFillUp.createdAt,
              }]
            : []),
          ...(resolved
            ? [{
                id: seedId(`fuel-audit-log:demo-anomaly:${plate.replace(/\s+/g, '-').toLowerCase()}:resolved`),
                fillUpId: persistedFillUp.id,
                actorId: operations.authUserId,
                actorEmail: operations.email.toLowerCase(),
                action: 'ANOMALY_RESOLVED',
                details: { anomalyId, note: anomalyData.note } satisfies Prisma.InputJsonValue,
                createdAt: anomalyData.resolvedAt ?? persistedFillUp.createdAt,
              }]
            : []),
        ],
      }];
    },
  );

  for (const { id, data } of anomalyRows) {
    await prisma.fuelAnomaly.upsert({
      where: { id },
      create: { id, ...data },
      update: data,
    });
  }
  await prisma.workflowHistoryEvent.createMany({
    data: anomalyRows.flatMap(({ id, vehiclePlate, fillUp, data }) => [
      {
        id: seedId(`workflow-history:fuel-anomaly:${id}:detected`),
        subjectType: 'FUEL_ANOMALY',
        subjectId: id,
        eventType: 'DETECTED',
        source: 'VMMS',
        toStatus: 'OPEN',
        details: {
          fillUpId: fillUp.id,
          vehicleId: fillUp.vehicleId,
          vehiclePlate,
          efficiency: data.efficiency,
          rollingAverage: data.rollingAverage,
          thresholdPercent: data.thresholdPercent,
          baselineSamples: data.baselineSamples,
        } satisfies Prisma.InputJsonValue,
        createdAt: data.createdAt,
      },
      ...(data.acknowledgedAt
        ? [{
            id: seedId(`workflow-history:fuel-anomaly:${id}:acknowledged`),
            subjectType: 'FUEL_ANOMALY',
            subjectId: id,
            eventType: 'ACKNOWLEDGED',
            actorId: data.acknowledgedById,
            actorEmail: admin.email.toLowerCase(),
            actorRole: 'ADMIN',
            source: 'VMMS',
            toStatus: data.status,
            reason: data.acknowledgment,
            details: { acknowledgment: data.acknowledgment } satisfies Prisma.InputJsonValue,
            createdAt: data.acknowledgedAt,
          }]
        : []),
      ...(data.resolvedAt
        ? [{
            id: seedId(`workflow-history:fuel-anomaly:${id}:resolved`),
            subjectType: 'FUEL_ANOMALY',
            subjectId: id,
            eventType: 'RESOLVED',
            actorId: data.resolvedById,
            actorEmail: operations.email.toLowerCase(),
            actorRole: 'OPERATIONS',
            source: 'VMMS',
            fromStatus: 'OPEN',
            toStatus: 'RESOLVED',
            reason: data.note,
            createdAt: data.resolvedAt,
          }]
        : []),
    ]),
    skipDuplicates: true,
  });
  await prisma.fuelAuditLog.createMany({
    data: anomalyRows.flatMap((anomaly) => anomaly.auditRows),
    skipDuplicates: true,
  });
  const hasSyntheticFuelAnomaly = anomalyRows.some(
    (anomaly) => anomaly.id === seedId('fuel-anomaly:tgd-demo'),
  );

  await prisma.maintenanceCostingExportAudit.createMany({
    data: [
      {
        id: seedId('maintenance-costing-export-audit:demo'),
        actorId: admin.authUserId,
        actorEmail: admin.email.toLowerCase(),
        format: 'XLSX',
        fromDate: dateOnlyDaysAgo(90),
        toDate: dateOnlyDaysAgo(0),
        selectedTruckId: fuelVehicle.id,
        selectedTruckPlate: fuelVehicle.plateNumber,
        createdAt: daysAgo(1),
      },
    ],
    skipDuplicates: true,
  });

  const manila = manilaDateParts(new Date());
  const dailyPeriod = `${manila.year}-${manila.month}-${manila.day}`;
  const monthDate = new Date(
    Date.UTC(Number(manila.year), Number(manila.month) - 2, 1),
  );
  const monthlyPeriod = `${monthDate.getUTCFullYear()}-${String(
    monthDate.getUTCMonth() + 1,
  ).padStart(2, '0')}`;
  const [
    overdueWorkOrders,
    vehiclesUnderMaintenance,
    openFuelAnomalies,
    maintenanceCosts,
    fuelCosts,
  ] = await Promise.all([
    prisma.maintenanceSchedule.count({
      where: { deletedAt: null, status: MaintenanceStatus.OVERDUE },
    }),
    prisma.vehicle.count({
      where: {
        deletedAt: null,
        status: {
          in: [VehicleStatus.UNDER_MAINTENANCE, VehicleStatus.UNDER_REPAIR],
        },
      },
    }),
    prisma.fuelAnomaly.count({
      where: { status: 'OPEN', fillUp: { isVoided: false } },
    }),
    prisma.maintenanceSchedule.aggregate({
      where: {
        deletedAt: null,
        status: MaintenanceStatus.COMPLETED,
        completedAt: {
          gte: new Date(
            Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth(), 1),
          ),
          lt: new Date(
            Date.UTC(
              monthDate.getUTCFullYear(),
              monthDate.getUTCMonth() + 1,
              1,
            ),
          ),
        },
      },
      _sum: { partsCost: true, laborCost: true, totalCost: true },
    }),
    prisma.fuelFillUp.aggregate({
      where: {
        isVoided: false,
        entryDate: {
          gte: new Date(
            Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth(), 1),
          ),
          lt: new Date(
            Date.UTC(
              monthDate.getUTCFullYear(),
              monthDate.getUTCMonth() + 1,
              1,
            ),
          ),
        },
      },
      _sum: { totalCost: true },
    }),
  ]);
  const dailyData: Prisma.InputJsonValue = {
    overdueWorkOrders,
    vehiclesUnderMaintenance,
    openFuelAnomalies,
  };
  const monthlyData: Prisma.InputJsonValue = {
    period: monthlyPeriod,
    currency: 'PHP',
    maintenancePartsCost: maintenanceCosts._sum.partsCost?.toString() ?? '0.00',
    maintenanceLaborCost: maintenanceCosts._sum.laborCost?.toString() ?? '0.00',
    maintenanceTotalCost: maintenanceCosts._sum.totalCost?.toString() ?? '0.00',
    fuelTotalCost: fuelCosts._sum.totalCost?.toString() ?? '0.00',
  };
  const reportRows = [
    {
      id: seedId(`scheduled-fleet-report:daily:${dailyPeriod}`),
      reportType: 'daily-operations',
      periodKey: dailyPeriod,
      data: dailyData,
      generatedAt: daysAgo(0),
    },
    {
      id: seedId(`scheduled-fleet-report:monthly:${monthlyPeriod}`),
      reportType: 'monthly-costs',
      periodKey: monthlyPeriod,
      data: monthlyData,
      generatedAt: daysAgo(0),
    },
  ];
  // The report job may already own the same report type and period.
  await prisma.scheduledFleetReport.createMany({
    data: reportRows,
    skipDuplicates: true,
  });
  for (const { id, ...data } of reportRows) {
    await prisma.scheduledFleetReport.updateMany({ where: { id }, data });
  }

  const overdueSchedule = requiredSchedule(
    'wob-brake-inspection-odometer-overdue',
  );
  const overdueRecipients = [
    ...new Set(
      [overdueSchedule.chiefMechanicId, overdueSchedule.assignedMechanicId]
        .filter((userId): userId is string => Boolean(userId)),
    ),
  ];
  const overdueProgress =
    overdueSchedule.workOrderProgress &&
    typeof overdueSchedule.workOrderProgress === 'object' &&
    !Array.isArray(overdueSchedule.workOrderProgress)
      ? (overdueSchedule.workOrderProgress as Record<string, unknown>)
      : {};
  const overdueAt =
    typeof overdueProgress.overdueAt === 'string'
      ? Date.parse(overdueProgress.overdueAt)
      : overdueSchedule.updatedAt.getTime();
  const overdueDays = Number.isFinite(overdueAt)
    ? Math.max(1, Math.floor((Date.now() - overdueAt) / 86_400_000))
    : 1;
  const overdueStageDays = overdueDays >= 7 ? 7 : overdueDays >= 3 ? 3 : 1;
  const overdueTitle =
    overdueStageDays === 7
      ? 'Critical maintenance escalation'
      : overdueStageDays === 3
        ? 'Maintenance overdue escalation'
        : 'Maintenance overdue follow-up';
  const overdueNotificationRecipients = [
    ...new Set([
      ...overdueRecipients,
      ...(overdueStageDays >= 3 ? [admin.authUserId, operations.authUserId] : []),
    ]),
  ];
  const notifications = [
    ...(hasSyntheticFuelAnomaly
      ? [
          {
            id: seedId('notification:fuel-anomaly:demo'),
            userId: operations.authUserId,
            title: 'Fuel efficiency anomaly',
            message: `${fuelVehicle.plateNumber} fuel efficiency is below its recent average. Review the latest fill-ups.`,
            type: 'warning',
            dedupeKey: 'vmms-demo:fuel-anomaly',
          },
        ]
      : []),
    ...overdueNotificationRecipients.map((userId) => ({
      id:
        userId === overdueSchedule.chiefMechanicId
          ? seedId('notification:maintenance:overdue-demo')
          : userId === overdueSchedule.assignedMechanicId
            ? seedId('notification:maintenance:overdue-demo:mechanic')
            : seedId(`notification:maintenance:overdue-demo:${userId}`),
      userId,
      title: overdueTitle,
      message: `Work order ${overdueSchedule.workOrderNumber} is ${overdueDays} ${overdueDays === 1 ? 'day' : 'days'} overdue. Review its status and expected completion date.`,
      type: overdueStageDays === 7 ? 'critical' : 'warning',
      category: 'MAINTENANCE',
      eventCode: 'MAINTENANCE_ESCALATION',
      actionType: 'MAINTENANCE_SCHEDULE',
      actionTargetId: overdueSchedule.id,
      dedupeKey: `maintenance-escalation:${overdueSchedule.id}:day-${overdueStageDays}:${userId}`,
      maintenanceScheduleId: overdueSchedule.id,
    })),
  ];

  await Promise.all(
    notifications.map(({ id, ...data }) =>
      prisma.notification.upsert({
        where: { id },
        create: { id, ...data },
        update: { ...data, isRead: false },
      }),
    ),
  );
}
