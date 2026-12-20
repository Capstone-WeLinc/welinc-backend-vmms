import { stateForStorage } from '../../src/modules/vmms/maintenance-schedules/work-order-state';
import {
  addTimeInterval,
  getTimeInterval,
} from '../../src/modules/vmms/maintenance-schedules/time-interval';
import {
  Prisma,
  MaintenanceStatus,
  MaintenanceApprovalStatus,
  MaintenancePriority,
  AccountType,
  MaintenanceTriggerType,
  MaintenanceIntervalType,
} from '@prisma/client';
import { seedId } from './seed-id';
import { demoFleet } from './demo-fleet';
import { suiteSeedPeople } from './users.seed';
import { syncSeededVehicleStatuses } from './vehicle-status.seed';

export async function seedVmms(prisma: Prisma.TransactionClient) {
  console.log('Ensuring checklist templates for VMMS...');

  // Fetch relations from DB
  const garages = await prisma.garage.findMany({
    where: { isActive: true, deletedAt: null },
    orderBy: { name: 'asc' },
  });
  const seededVehiclePlates = demoFleet.map((truck) => truck.plateNumber);
  const vehicleRows = await prisma.vehicle.findMany({
    where: {
      plateNumber: { in: seededVehiclePlates },
      isActive: true,
      deletedAt: null,
    },
  });
  const vehiclesByPlate = new Map(
    vehicleRows.map((vehicle) => [vehicle.plateNumber, vehicle]),
  );
  const missingPlate = seededVehiclePlates.find(
    (plate) => !vehiclesByPlate.has(plate),
  );
  if (missingPlate) {
    throw new Error(
      `Cannot seed maintenance schedules: active sample vehicle "${missingPlate}" is missing.`,
    );
  }
  const vehicles = seededVehiclePlates.map((plate) =>
    vehiclesByPlate.get(plate)!,
  );
  const activeGarageIds = new Set(garages.map((garage) => garage.id));
  const vehicleWithoutActiveGarage = vehicles.find(
    (vehicle) => !vehicle.garageId || !activeGarageIds.has(vehicle.garageId),
  );
  if (vehicleWithoutActiveGarage) {
    throw new Error(
      `Cannot seed maintenance schedules: sample vehicle "${vehicleWithoutActiveGarage.plateNumber}" is not assigned to an active garage.`,
    );
  }
  const seededMechanics = suiteSeedPeople().filter(
    (person) =>
      person.state === 'active' &&
      person.roles.some(
        (role) => role.system === 'VMMS' && role.role === 'MECHANIC',
      ),
  );
  if (!seededMechanics.length) {
    throw new Error(
      'Cannot seed maintenance schedules: no active VMMS in-house mechanics are in the suite roster.',
    );
  }
  const seededMechanicIds = seededMechanics.map((person) => person.id);
  const mechanicRows = await prisma.mechanic.findMany({
    where: {
      userId: { in: seededMechanicIds },
      isActive: true,
      isOutsourced: false,
      role: 'MECHANIC',
    },
  });
  const mechanicsByUserId = new Map(
    mechanicRows.map((mechanic) => [mechanic.userId, mechanic]),
  );
  const missingMechanic = seededMechanics.find(
    (person) => !mechanicsByUserId.has(person.id),
  );
  if (missingMechanic) {
    throw new Error(
      `Cannot seed maintenance schedules: in-house mechanic "${missingMechanic.name}" is missing.`,
    );
  }
  const mechanics = seededMechanicIds.map((userId) =>
    mechanicsByUserId.get(userId)!,
  );
  const sampleTargetDueDate = (schedule: any) => {
    const baseDate = new Date(
      schedule.startReferenceDate ??
        schedule.startDate ??
        schedule.createdAt ??
        new Date(),
    );
    const interval = getTimeInterval(schedule);
    return schedule.triggerType === MaintenanceTriggerType.TIME && interval
      ? addTimeInterval(baseDate, interval)
      : new Date(baseDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  };
  const chiefMechanics = await prisma.mechanic.findMany({
    where: {
      isActive: true,
      role: 'CHIEF_MECHANIC',
      isOutsourced: false,
      userId: { not: null },
    },
    orderBy: { email: 'asc' },
    select: { userId: true, name: true, email: true },
  });
  if (!chiefMechanics.length) {
    throw new Error(
      'Cannot seed maintenance schedules: no active VMMS Chief Mechanic directory rows exist.',
    );
  }
  const chiefEmailByBranch: Record<string, string> = {
    'Sta. Rosa': 'vmms.chief@welinc.com',
    Marikina: 'vmms.chief2@welinc.com',
    Pulilan: 'vmms.chief3@welinc.com',
  };
  const chiefByGarageId = new Map(
    garages.map((garage, index) => [
      garage.id,
      chiefMechanics.find(
        (chief) =>
          chief.email?.toLowerCase() === chiefEmailByBranch[garage.name],
      ) ?? chiefMechanics[index % chiefMechanics.length],
    ]),
  );

  const checklistTemplatesData = [
    {
      type: 'Oil Change',
      items: [
        'Drain old engine oil',
        'Replace oil filter',
        'Fill with new engine oil',
        'Check for oil leaks',
        'Reset maintenance light',
      ],
    },
    {
      type: 'Brake Inspection',
      items: [
        'Check brake pad thickness',
        'Inspect brake rotors for wear',
        'Check brake fluid level and condition',
        'Inspect brake lines for leaks',
        'Test brake pedal feel',
      ],
    },
    {
      type: 'Tire Rotation',
      items: [
        'Check tire pressure on all tires',
        'Inspect tire tread depth',
        'Rotate tires according to pattern',
        'Torque lug nuts to specification',
        'Check alignment if irregular wear found',
      ],
    },
    {
      type: 'Engine Tune-up',
      items: [
        'Inspect diesel fuel filters and water separator',
        'Test and service diesel injectors',
        'Replace engine air filter if restricted',
        'Check turbocharger and intake connections',
        'Record engine fault codes and idle condition',
      ],
    },
    {
      type: 'General Inspection',
      items: [
        'Check engine, brake, coolant, washer, and power-steering fluid levels',
        'Inspect belts, hoses, and visible fluid leaks',
        'Test battery, charging system, and electrical connections',
        'Check exterior and interior lights and horn operation',
        'Inspect wiper blades, mirrors, and seat belts',
        'Inspect steering, suspension, and undercarriage',
        'Check exhaust condition and listen for leaks',
        'Inspect tires for tread wear, damage, and correct pressure',
        'Check cabin and engine air filters for restriction',
      ],
    },
    {
      type: 'Mileage-Based Preventive Maintenance',
      items: [
        'Change engine oil and replace the oil filter',
        'Lubricate chassis, steering, suspension, and driveline points',
        'Inspect belts, hoses, and fluid levels',
        'Drain diesel fuel filter and water separator',
        'Rotate tires and adjust cold pressure to specification',
        'Inspect brake pads, rotors, shoes, drums, and brake lines',
        'Check engine air-filter restriction and replace if required',
        'Inspect cabin air filter and replace if restricted',
        'Check front and rear differential and transfer-case fluid',
        'Inspect transmission fluid condition and service interval',
        'Check coolant condition and replacement interval',
      ],
    },
    {
      type: 'Wet-Season Readiness Inspection',
      items: [
        'Inspect tire tread, sidewalls, and cold pressure',
        'Test headlights, brake lamps, hazard lamps, and horn',
        'Inspect windshield, wiper blades, and washer operation',
        'Check brake response and inspect pads, rotors, shoes, and drums',
        'Inspect steering and suspension for looseness or damage',
        'Check door seals, cab floor, and visible water entry points',
        'Inspect battery terminals and secure electrical connections',
        'Verify emergency kit and warning devices are present',
      ],
    },
    {
      type: 'Hot-Weather Cooling Inspection',
      items: [
        'Inspect drive belts for wear and correct tension',
        'Pressure-test the cooling system and radiator cap',
        'Clean radiator and air-conditioning condenser surfaces',
        'Inspect radiator core for blockage, corrosion, and damage',
        'Inspect radiator and heater hoses, clamps, and water-pump area',
        'Check coolant concentration, condition, and service interval',
        'Test battery condition and charging output',
        'Check air-conditioning vent temperature and compressor operation',
      ],
    },
    {
      type: 'Fuel Injection Service',
      items: [
        'Test injection pump pressure and timing',
        'Bench-test injectors and record results',
        'Replace fuel filters and injector seals as needed',
        'Inspect fuel lines for leaks',
        'Verify engine start and idle after service',
      ],
    },
    {
      type: 'Body and Paint Repair',
      items: [
        'Inspect damaged panels and cab mounts',
        'Straighten or replace damaged body panels',
        'Prepare, prime, and refinish repaired panels',
        'Verify lamps, reflectors, and safety markings',
        'Inspect finish and repair workmanship',
      ],
    },
    {
      type: 'Cooling System and Aircon Service',
      items: [
        'Pressure-test radiator and cooling system',
        'Inspect radiator core, cap, hoses, and clamps',
        'Flush system and refill with correct coolant',
        'Inspect compressor, condenser, belt, and fan',
        'Verify operating temperature and cabin vent output',
      ],
    },
  ];

  // These are illustrative demo limits, not vehicle-manufacturer or legal
  // specifications. Operations should confirm truck-specific limits before
  // using a checklist operationally.
  const checklistControlsFor = (text: string) => {
    if (text === 'Check brake pad thickness') {
      return {
        measurementLabel: 'Brake pad lining thickness',
        measurementUnit: 'mm',
        measurementMinimum: 3,
        measurementMaximum: null,
      };
    }
    if (text === 'Inspect tire tread depth') {
      return {
        measurementLabel: 'Tire tread depth',
        measurementUnit: 'mm',
        measurementMinimum: 3,
        measurementMaximum: null,
      };
    }
    return {
      measurementLabel: null,
      measurementUnit: null,
      measurementMinimum: null,
      measurementMaximum: null,
    };
  };

  const seededChecklistItem = (text: string, order: number) => {
    const controls = checklistControlsFor(text);
    return {
      text,
      order,
      instruction: `Follow the fleet maintenance procedure for: ${text.toLowerCase()}.`,
      expectedResult: controls.measurementLabel
        ? 'Record the measurement and compare it with the configured service range.'
        : 'Confirm the item is serviceable and record any exception.',
      requiresNote: /record|pressure|thickness|condition|fault code|timing/i.test(text),
      requiresPhoto: /inspect|leak|wear|damage|rotor|line|hose|panel/i.test(text),
      ...controls,
    };
  };

  const seededTemplates: any[] = [];
  const seededChecklistItemsByType = new Map<
    string,
    {
      id: string;
      text: string;
      measurementLabel: string | null;
      measurementUnit: string | null;
      measurementMinimum: Prisma.Decimal | null;
      measurementMaximum: Prisma.Decimal | null;
    }[]
  >();
  for (const templateData of checklistTemplatesData) {
    let t = await prisma.checklistTemplate.findFirst({
      where: { type: templateData.type, isActive: true, deletedAt: null },
    });
    const createdNewTemplate = !t;
    if (!t) {
      const latest = await prisma.checklistTemplate.findFirst({
        where: { type: templateData.type }, orderBy: { version: 'desc' }, select: { version: true },
      });
      t = await prisma.checklistTemplate.create({
        data: { type: templateData.type, version: (latest?.version ?? 0) + 1, activeType: templateData.type },
      });
    }

    const existingItems = await prisma.checklistItem.findMany({
      where: { checklistTemplateId: t.id, deletedAt: null },
      select: {
        id: true,
        text: true,
        instruction: true,
        expectedResult: true,
        requiresNote: true,
        requiresPhoto: true,
        measurementLabel: true,
        measurementUnit: true,
        measurementMinimum: true,
        measurementMaximum: true,
        order: true,
      },
    });
    const existingTexts = new Set(existingItems.map((item) => item.text));
    const missingItems = templateData.items.filter(
      (text) => !existingTexts.has(text),
    );
    const needsGuidance = existingItems.some((item) => !item.instruction || !item.expectedResult);
    const needsMeasurementControls = existingItems.some((item) => {
      const controls = checklistControlsFor(item.text);
      return (
        (controls.measurementLabel &&
          (!item.measurementLabel ||
            !item.measurementUnit ||
            (item.measurementMinimum == null && item.measurementMaximum == null)))
      );
    });
    if (missingItems.length || needsGuidance || needsMeasurementControls) {
      if (createdNewTemplate) {
        await prisma.checklistItem.createMany({
          data: templateData.items.map((text, index) => ({
            ...seededChecklistItem(text, index), checklistTemplateId: t!.id,
          })),
          skipDuplicates: true,
        });
      } else {
        await prisma.checklistTemplate.update({ where: { id: t.id }, data: { isActive: false, activeType: null } });
        const latest = await prisma.checklistTemplate.findFirst({
          where: { type: templateData.type }, orderBy: { version: 'desc' }, select: { version: true },
        });
        const defaults = await prisma.vehicleMaintenanceDefault.findMany({ where: { checklistTemplateId: t.id } });
        const next = await prisma.checklistTemplate.create({
          data: {
            type: templateData.type,
            version: (latest?.version ?? 0) + 1,
            activeType: templateData.type,
            items: {
              create: [
                ...existingItems.map((item) => {
                  const defaults = seededChecklistItem(item.text, item.order);
                  return {
                    ...defaults,
                    instruction: item.instruction || defaults.instruction,
                    expectedResult: item.expectedResult || defaults.expectedResult,
                    requiresNote: item.requiresNote,
                    requiresPhoto: item.requiresPhoto,
                    measurementLabel: item.measurementLabel ?? defaults.measurementLabel,
                    measurementUnit: item.measurementUnit ?? defaults.measurementUnit,
                    measurementMinimum: item.measurementMinimum ?? defaults.measurementMinimum,
                    measurementMaximum: item.measurementMaximum ?? defaults.measurementMaximum,
                  };
                }),
                ...missingItems.map((text) =>
                  seededChecklistItem(text, templateData.items.indexOf(text)),
                ),
              ],
            },
          },
        });
        for (const entry of defaults) await prisma.vehicleMaintenanceDefault.create({
          data: { vehicleId: entry.vehicleId, checklistTemplateId: next.id, intervalKm: entry.intervalKm, bufferDistanceKm: entry.bufferDistanceKm },
        });
        t = next;
      }
    }

    const persistedItems = await prisma.checklistItem.findMany({
      where: { checklistTemplateId: t.id, deletedAt: null },
      select: {
        id: true,
        text: true,
        measurementLabel: true,
        measurementUnit: true,
        measurementMinimum: true,
        measurementMaximum: true,
      },
      orderBy: { order: 'asc' },
    });
    const persistedItemsByText = new Map(
      persistedItems.map((item) => [item.text, item]),
    );
    const missingPersistedItem = templateData.items.find((text) => !persistedItemsByText.has(text));
    if (missingPersistedItem) {
      throw new Error(
        `Cannot seed checklist "${templateData.type}": a configured item was not persisted.`,
      );
    }
    seededChecklistItemsByType.set(
      templateData.type,
      persistedItems,
    );

    seededTemplates.push(t);
  }

  console.log(
    `  Processed ${seededTemplates.length} checklist templates for VMMS\n`,
  );

  console.log('Seeding VMMS maintenance schedules...');

  const resolveSeedMechanicId = (
    assignedMechanic: string,
    accountType: AccountType,
  ): string | null => {
    if (accountType === AccountType.OUTSOURCED) return null;

    const normalizedName = assignedMechanic.trim().toLowerCase();
    const matches = mechanics.filter(
      (mechanic) =>
        mechanic.name.trim().toLowerCase() === normalizedName &&
        !mechanic.isOutsourced &&
        mechanic.userId,
    );
    const userId = matches.length === 1 ? matches[0].userId : null;
    if (!userId) {
      throw new Error(
        `Seeded work order mechanic "${assignedMechanic}" must match exactly one in-house mechanic user.`,
      );
    }
    return userId;
  };

  const manilaCalendarDate = (date: Date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((part) => part.type === 'year')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    const day = parts.find((part) => part.type === 'day')?.value;
    if (!year || !month || !day) {
      throw new Error(
        'Cannot determine the Manila calendar date for maintenance fixtures.',
      );
    }
    return new Date(`${year}-${month}-${day}T00:00:00.000Z`);
  };
  const maintenanceFixtureAnchor = manilaCalendarDate(new Date());

  const templateByType = new Map(
    seededTemplates.map((template) => [template.type, template]),
  );
  const checklistItemsByType = seededChecklistItemsByType;

  const demoProviderName = 'Laguna Truck Service Center';
  const demoProviders = [
    {
      key: 'vmms-demo-workshop',
      name: demoProviderName,
      contactPerson: 'Ramon Dela Cruz',
      technicianName: 'Arnel Villanueva',
      phone: '+63 49 530 2486',
      address: '45 Service Road, Brgy. Balibago, Santa Rosa, Laguna',
    },
    {
      key: 'truck-dealer-service-center',
      name: 'South Luzon Truck Center (Casa)',
      contactPerson: 'Liza Mendoza',
      technicianName: 'Mario Castillo',
      phone: '+63 49 531 6842',
      address: 'National Highway, Brgy. Canlalay, Biñan, Laguna',
    },
    {
      key: 'engine-machine-shop',
      name: 'Precision Diesel Engine Machine Shop',
      contactPerson: 'Eduardo Reyes',
      technicianName: 'Rogelio Navarro',
      phone: '+63 2 8736 4192',
      address: '19 J.P. Rizal Street, Brgy. San Roque, Marikina City',
    },
    {
      key: 'fuel-injection-shop',
      name: 'Common Rail Fuel Injection Center',
      contactPerson: 'Maricel Santos',
      technicianName: 'Danilo Ramos',
      phone: '+63 2 8294 7315',
      address: '106 McArthur Highway, Brgy. Potrero, Malabon City',
    },
    {
      key: 'body-and-paint-shop',
      name: 'Fleetline Truck Body and Paint Shop',
      contactPerson: 'Joel Bautista',
      technicianName: 'Renato Garcia',
      phone: '+63 44 7953 1862',
      address: 'Industrial Road, Brgy. Tabang, Guiguinto, Bulacan',
    },
    {
      key: 'aircon-and-radiator-shop',
      name: 'Coolway Truck Aircon and Radiator Shop',
      contactPerson: 'Nina Garcia',
      technicianName: 'Jun Villareal',
      phone: '+63 2 8641 5729',
      address: '72 Marcos Highway, Brgy. Mayamot, Antipolo, Rizal',
    },
  ];
  const existingDemoProviders = await prisma.outsourcedProvider.findMany({
    where: {
      OR: [
        ...demoProviders.map(({ name }) => ({
          name: { equals: name, mode: 'insensitive' as const },
        })),
        ...demoProviders.map(({ key }) => ({
          id: seedId(`outsourced-provider:${key}`),
        })),
      ],
    },
    orderBy: { name: 'asc' },
  });
  const existingDemoProviderByName = new Map<
    string,
    (typeof existingDemoProviders)[number]
  >();
  const existingDemoProviderById = new Map(
    existingDemoProviders.map((provider) => [provider.id, provider]),
  );
  for (const provider of existingDemoProviders) {
    const normalizedName = provider.name.toLowerCase();
    if (existingDemoProviderByName.has(normalizedName)) {
      throw new Error(
        `Cannot seed VMMS schedules: multiple providers match "${provider.name}".`,
      );
    }
    existingDemoProviderByName.set(normalizedName, provider);
  }
  for (const provider of demoProviders) {
    const providerId = seedId(`outsourced-provider:${provider.key}`);
    const existingById = existingDemoProviderById.get(providerId);
    const existingByName = existingDemoProviderByName.get(provider.name.toLowerCase());
    const existing = existingById ?? existingByName;
    if (existingById && existingByName && existingByName.id !== existingById.id) {
      throw new Error(
        `Cannot seed VMMS schedules: provider name "${provider.name}" is already used by another record.`,
      );
    }
    if (existing && (!existing.isActive || existing.deletedAt)) {
      throw new Error(
        `Cannot seed VMMS schedules: provider "${provider.name}" is inactive.`,
      );
    }
    if (existingById) {
      await prisma.outsourcedProvider.update({
        where: { id: providerId },
        data: {
          name: provider.name,
          contactPerson: provider.contactPerson,
          phone: provider.phone,
          address: provider.address,
        },
      });
    } else if (!existingByName) {
      await prisma.outsourcedProvider.create({
        data: {
          id: providerId,
          name: provider.name,
          contactPerson: provider.contactPerson,
          phone: provider.phone,
          address: provider.address,
          isActive: true,
        },
      });
    }
  }

  type SeedScheduleFixture = {
    identity: string;
    vehiclePlate: string;
    title: string;
    status: MaintenanceStatus;
    priority: MaintenancePriority;
    createdDaysAgo: number;
    mechanicIndex: number;
    accountType: AccountType;
    triggerType: MaintenanceTriggerType;
    intervalKm?: number;
    bufferDistanceKm?: number;
    intervalType?: MaintenanceIntervalType;
    dueOffsetKm?: number;
    timeDueInDays?: number;
    maintenanceClass?: 'REPAIR' | 'PREVENTIVE';
    progressState?: 'IN_PROGRESS' | 'SUBMITTED';
    progressItemsCompleted?: number;
    manualTriggerReason?: string;
    maintenanceRemarks?: string;
    overdueFromStatus?: MaintenanceStatus;
    overdueDaysAgo?: number;
    partsCost?: number;
    laborCost?: number;
    parts?: {
      checklistItem: string;
      partsUsed: string;
      quantity: number;
      materialCost: number;
    }[];
    outsourcedProvider?: string;
  };

  const scheduleFixtures: SeedScheduleFixture[] = [
    {
      identity: 'ndg-oil-change-history',
      vehiclePlate: 'NDG 5821',
      title: 'Oil Change',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 45,
      mechanicIndex: 0,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 5000,
      bufferDistanceKm: 500,
      maintenanceClass: 'PREVENTIVE',
      partsCost: 1200,
      laborCost: 450,
      parts: [
        {
          checklistItem: 'Replace oil filter',
          partsUsed: 'Engine oil and oil filter',
          quantity: 1,
          materialCost: 1200,
        },
      ],
    },
    {
      identity: 'cak-engine-tune-up-history',
      vehiclePlate: 'CAK 9043',
      title: 'Engine Tune-up',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 60,
      mechanicIndex: 1,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 15000,
      bufferDistanceKm: 1000,
      maintenanceClass: 'PREVENTIVE',
      partsCost: 2400,
      laborCost: 900,
      parts: [
        {
          checklistItem: 'Inspect diesel fuel filters and water separator',
          partsUsed: 'Diesel fuel filter set',
          quantity: 1,
          materialCost: 2400,
        },
      ],
    },
    {
      identity: 'wob-oil-change-history',
      vehiclePlate: 'WOB 2947',
      title: 'Oil Change',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 35,
      mechanicIndex: 2,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 4000,
      bufferDistanceKm: 400,
      maintenanceClass: 'PREVENTIVE',
      partsCost: 1100,
      laborCost: 450,
      parts: [
        {
          checklistItem: 'Replace oil filter',
          partsUsed: 'Engine oil and oil filter',
          quantity: 1,
          materialCost: 1100,
        },
      ],
    },
    {
      identity: 'pxw-tire-rotation-history',
      vehiclePlate: 'PXW 382',
      title: 'Tire Rotation',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.LOW,
      createdDaysAgo: 90,
      mechanicIndex: 3,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.QUARTERLY,
      maintenanceClass: 'PREVENTIVE',
      partsCost: 400,
      laborCost: 350,
      parts: [
        {
          checklistItem: 'Rotate tires according to pattern',
          partsUsed: 'Wheel balancing weights',
          quantity: 4,
          materialCost: 100,
        },
      ],
    },
    {
      identity: 'tgd-engine-tune-up-history',
      vehiclePlate: 'TGD 908',
      title: 'Engine Tune-up',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 0,
      mechanicIndex: 0,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 20000,
      bufferDistanceKm: 1000,
      maintenanceClass: 'PREVENTIVE',
      partsCost: 12800,
      laborCost: 1200,
      parts: [
        {
          checklistItem: 'Replace engine air filter if restricted',
          partsUsed: 'Heavy-duty engine air filter',
          quantity: 1,
          materialCost: 12800,
        },
      ],
    },
    {
      identity: 'nre-general-inspection-history',
      vehiclePlate: 'NRE 471',
      title: 'General Inspection',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 150,
      mechanicIndex: 4,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.SEMI_ANNUALLY,
      maintenanceClass: 'PREVENTIVE',
      partsCost: 1800,
      laborCost: 650,
      parts: [
        {
          checklistItem: 'Inspect wiper blades, mirrors, and seat belts',
          partsUsed: 'Wiper blades',
          quantity: 2,
          materialCost: 900,
        },
      ],
    },
    {
      identity: 'tgd-outsourced-brake-repair',
      vehiclePlate: 'TGD 908',
      title: 'Brake Inspection',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 60,
      mechanicIndex: 0,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.MANUAL,
      maintenanceClass: 'REPAIR',
      partsCost: 4500,
      laborCost: 1600,
      parts: [
        {
          checklistItem: 'Check brake pad thickness',
          partsUsed: 'Brake pads',
          quantity: 1,
          materialCost: 4500,
        },
      ],
      outsourcedProvider: 'South Luzon Truck Center (Casa)',
    },
    {
      identity: 'nre-outsourced-diesel-engine-service',
      vehiclePlate: 'NRE 471',
      title: 'Engine Tune-up',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 42,
      mechanicIndex: 1,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.MANUAL,
      maintenanceClass: 'REPAIR',
      partsCost: 8400,
      laborCost: 6200,
      parts: [
        {
          checklistItem: 'Test and service diesel injectors',
          partsUsed: 'Reconditioned diesel injector nozzle',
          quantity: 1,
          materialCost: 8400,
        },
      ],
      outsourcedProvider: 'Precision Diesel Engine Machine Shop',
    },
    {
      identity: 'cak-outsourced-fuel-injection-service',
      vehiclePlate: 'CAK 9043',
      title: 'Fuel Injection Service',
      status: MaintenanceStatus.IN_PROGRESS,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 3,
      mechanicIndex: 2,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.MANUAL,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 2,
      manualTriggerReason:
        'Driver reported hard starting and uneven idle during the morning vehicle check.',
      maintenanceRemarks:
        'Initial inspection is complete; fuel pressure and injector return-flow checks are in progress.',
      outsourcedProvider: 'Common Rail Fuel Injection Center',
    },
    {
      identity: 'wob-outsourced-body-and-paint-repair',
      vehiclePlate: 'WOB 2947',
      title: 'Body and Paint Repair',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 1,
      mechanicIndex: 3,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.MANUAL,
      outsourcedProvider: 'Fleetline Truck Body and Paint Shop',
    },
    {
      identity: 'pxw-outsourced-cooling-and-aircon-service',
      vehiclePlate: 'PXW 382',
      title: 'Cooling System and Aircon Service',
      status: MaintenanceStatus.DUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 4,
      mechanicIndex: 4,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 30000,
      bufferDistanceKm: 1000,
      dueOffsetKm: 0,
      outsourcedProvider: 'Coolway Truck Aircon and Radiator Shop',
    },
    {
      identity: 'ndg-tire-rotation-upcoming',
      vehiclePlate: 'NDG 5821',
      title: 'Tire Rotation',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.LOW,
      createdDaysAgo: 2,
      mechanicIndex: 2,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 8000,
      bufferDistanceKm: 500,
      dueOffsetKm: 2500,
    },
    {
      identity: 'cak-brake-inspection-queued',
      vehiclePlate: 'CAK 9043',
      title: 'Brake Inspection',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 5,
      mechanicIndex: 1,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.MONTHLY,
      timeDueInDays: 10,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 3,
    },
    {
      identity: 'wob-brake-inspection-odometer-overdue',
      vehiclePlate: 'WOB 2947',
      title: 'Brake Inspection',
      status: MaintenanceStatus.OVERDUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 20,
      mechanicIndex: 2,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 5000,
      bufferDistanceKm: 500,
      dueOffsetKm: -750,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 2,
      overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
      overdueDaysAgo: 12,
    },
    {
      identity: 'pxw-oil-change-due',
      vehiclePlate: 'PXW 382',
      title: 'Oil Change',
      status: MaintenanceStatus.DUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 5,
      mechanicIndex: 3,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 5000,
      bufferDistanceKm: 500,
      dueOffsetKm: 0,
    },
    {
      identity: 'tgd-general-inspection-submitted',
      vehiclePlate: 'TGD 908',
      title: 'General Inspection',
      status: MaintenanceStatus.DONE,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 5,
      mechanicIndex: 4,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.QUARTERLY,
      timeDueInDays: 14,
      maintenanceClass: 'PREVENTIVE',
      progressState: 'SUBMITTED',
      partsCost: 150,
      laborCost: 400,
      parts: [
        {
          checklistItem:
            'Check engine, brake, coolant, washer, and power-steering fluid levels',
          partsUsed: 'Coolant',
          quantity: 1,
          materialCost: 150,
        },
      ],
    },
    {
      identity: 'tgd-oil-change-time-overdue',
      vehiclePlate: 'TGD 908',
      title: 'Oil Change',
      status: MaintenanceStatus.OVERDUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 20,
      mechanicIndex: 1,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.QUARTERLY,
      timeDueInDays: -7,
      overdueDaysAgo: 7,
      outsourcedProvider: demoProviderName,
    },
    {
      identity: 'nre-brake-inspection-upcoming',
      vehiclePlate: 'NRE 471',
      title: 'Brake Inspection',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 1,
      mechanicIndex: 3,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 18000,
      bufferDistanceKm: 800,
      dueOffsetKm: 4000,
      outsourcedProvider: 'South Luzon Truck Center (Casa)',
    },
    {
      // Keep a real mechanic and Chief assigned so role-scoped lists exercise
      // the rule that cancelled work orders stay out of field views.
      identity: 'pxw-general-inspection-cancelled',
      vehiclePlate: 'PXW 382',
      title: 'General Inspection',
      status: MaintenanceStatus.CANCELLED,
      priority: MaintenancePriority.LOW,
      createdDaysAgo: 30,
      mechanicIndex: 4,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.MANUAL,
    },
  ];

  const additionalWorkOrders: SeedScheduleFixture[] = [
    {
      identity: 'active-oil-change-ncx',
      vehiclePlate: 'NCX 3359',
      title: 'Oil Change',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 4,
      mechanicIndex: 5,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 5000,
      bufferDistanceKm: 500,
      dueOffsetKm: 1800,
    },
    {
      identity: 'active-cooling-service-nfh',
      vehiclePlate: 'NFH 8814',
      title: 'Cooling System and Aircon Service',
      status: MaintenanceStatus.IN_PROGRESS,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 7,
      mechanicIndex: 6,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.QUARTERLY,
      timeDueInDays: 12,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 3,
      maintenanceRemarks:
        'Coolant leak inspection is complete; pressure testing and airflow checks are in progress.',
    },
    {
      identity: 'active-fuel-injection-ngt',
      vehiclePlate: 'NGT 2731',
      title: 'Fuel Injection Service',
      status: MaintenanceStatus.IN_PROGRESS,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 3,
      mechanicIndex: 7,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.MANUAL,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 2,
      manualTriggerReason:
        'Garage inspection found a diesel odor near the injector lines and intermittent rough idle.',
      maintenanceRemarks:
        'Injector-line connections are being inspected; idle diagnostics are in progress.',
      outsourcedProvider: 'Common Rail Fuel Injection Center',
    },
    {
      identity: 'active-brake-inspection-nja',
      vehiclePlate: 'NJA 9468',
      title: 'Brake Inspection',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 6,
      mechanicIndex: 8,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 10000,
      bufferDistanceKm: 750,
      dueOffsetKm: 900,
    },
    {
      identity: 'active-general-inspection-nkp',
      vehiclePlate: 'NKP 4027',
      title: 'General Inspection',
      status: MaintenanceStatus.IN_PROGRESS,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 2,
      mechanicIndex: 9,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.SEMI_ANNUALLY,
      timeDueInDays: 18,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 2,
    },
    {
      identity: 'upcoming-mileage-pms-dak',
      vehiclePlate: 'DAK 2917',
      title: 'Mileage-Based Preventive Maintenance',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 2,
      mechanicIndex: 2,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 15000,
      bufferDistanceKm: 1000,
      dueOffsetKm: 700,
    },
    {
      identity: 'upcoming-wet-season-readiness-nie',
      vehiclePlate: 'NIE 4482',
      title: 'Wet-Season Readiness Inspection',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 3,
      mechanicIndex: 3,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.ANNUALLY,
      timeDueInDays: 24,
    },
    {
      identity: 'upcoming-hot-weather-cooling-tgd',
      vehiclePlate: 'TGD 908',
      title: 'Hot-Weather Cooling Inspection',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 4,
      mechanicIndex: 1,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.TIME,
      intervalType: MaintenanceIntervalType.SEMI_ANNUALLY,
      timeDueInDays: 16,
    },
    {
      identity: 'active-tire-rotation-nhc',
      vehiclePlate: 'NHC 8820',
      title: 'Tire Rotation',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.LOW,
      createdDaysAgo: 5,
      mechanicIndex: 10,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 8000,
      bufferDistanceKm: 500,
      dueOffsetKm: 1200,
    },
    {
      identity: 'due-oil-change-ncl',
      vehiclePlate: 'NCL 7084',
      title: 'Oil Change',
      status: MaintenanceStatus.DUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 2,
      mechanicIndex: 11,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 5000,
      bufferDistanceKm: 500,
      dueOffsetKm: 0,
    },
    {
      identity: 'due-brake-inspection-nie',
      vehiclePlate: 'NIE 4482',
      title: 'Brake Inspection',
      status: MaintenanceStatus.DUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 3,
      mechanicIndex: 12,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 12000,
      bufferDistanceKm: 800,
      dueOffsetKm: 0,
      outsourcedProvider: 'South Luzon Truck Center (Casa)',
    },
    {
      identity: 'due-tire-rotation-nms',
      vehiclePlate: 'NMS 3384',
      title: 'Tire Rotation',
      status: MaintenanceStatus.DUE,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 1,
      mechanicIndex: 13,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 8000,
      bufferDistanceKm: 500,
      dueOffsetKm: 0,
    },
    {
      identity: 'overdue-oil-change-npw',
      vehiclePlate: 'NPW 5213',
      title: 'Oil Change',
      status: MaintenanceStatus.OVERDUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 15,
      mechanicIndex: 14,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 5000,
      bufferDistanceKm: 500,
      dueOffsetKm: -900,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 2,
      overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
      overdueDaysAgo: 14,
    },
    {
      identity: 'overdue-brake-inspection-nqz',
      vehiclePlate: 'NQZ 8045',
      title: 'Brake Inspection',
      status: MaintenanceStatus.OVERDUE,
      priority: MaintenancePriority.HIGH,
      createdDaysAgo: 18,
      mechanicIndex: 15,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 12000,
      bufferDistanceKm: 800,
      dueOffsetKm: -650,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 3,
      overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
      overdueDaysAgo: 10,
    },
    {
      identity: 'overdue-body-repair-npc',
      vehiclePlate: 'NPC 5967',
      title: 'Body and Paint Repair',
      status: MaintenanceStatus.IN_PROGRESS,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 12,
      mechanicIndex: 4,
      accountType: AccountType.OUTSOURCED,
      triggerType: MaintenanceTriggerType.MANUAL,
      progressState: 'IN_PROGRESS',
      progressItemsCompleted: 2,
      manualTriggerReason:
        'Driver reported cab-side panel damage and a loose lamp bracket after a loading-bay scrape.',
      outsourcedProvider: 'Fleetline Truck Body and Paint Shop',
    },
  ];
  scheduleFixtures.push(...additionalWorkOrders);

  const vehiclesWithEngineTuneupHistory = new Set(
    scheduleFixtures
      .filter(
        (fixture) =>
          fixture.title === 'Engine Tune-up' &&
          fixture.status === MaintenanceStatus.COMPLETED,
      )
      .map((fixture) => fixture.vehiclePlate),
  );
  for (const [index, truck] of demoFleet.entries()) {
    if (vehiclesWithEngineTuneupHistory.has(truck.plateNumber)) continue;

    const serviceParts = [
      {
        checklistItem: 'Inspect diesel fuel filters and water separator',
        partsUsed: 'Primary and secondary diesel fuel filters',
        quantity: 1,
        materialCost: 2850,
      },
      {
        checklistItem: 'Replace engine air filter if restricted',
        partsUsed: 'Heavy-duty engine air filter',
        quantity: 1,
        materialCost: 1950,
      },
      {
        checklistItem: 'Test and service diesel injectors',
        partsUsed: 'Injector return-line seal set',
        quantity: 1,
        materialCost: 4800,
      },
    ][index % 3];

    scheduleFixtures.push({
      identity: `engine-tuneup-history:${truck.plateNumber}`,
      vehiclePlate: truck.plateNumber,
      title: 'Engine Tune-up',
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 155 + ((index * 17) % 86),
      mechanicIndex: (index * 3 + 5) % mechanics.length,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 15000,
      bufferDistanceKm: 1200,
      maintenanceClass: 'PREVENTIVE',
      partsCost: serviceParts.materialCost,
      laborCost: 850 + (index % 5) * 100,
      parts: [serviceParts],
    });
  }

  // Add one dated service visit per truck, rotating service types across the
  // fleet to keep history representative without flooding each vehicle record.
  for (const [index, truck] of demoFleet.entries()) {
    const history = [
      {
        identity: `history-oil-change:${truck.plateNumber}`,
        title: 'Oil Change',
        createdDaysAgo: 82 + (index % 23),
        priority: MaintenancePriority.MEDIUM,
        mechanicIndex: index % mechanics.length,
        accountType: AccountType.IN_HOUSE,
        triggerType: MaintenanceTriggerType.ODOMETER,
        intervalKm: 5000,
        bufferDistanceKm: 500,
        maintenanceClass: 'PREVENTIVE' as const,
        partsCost: 1850 + (index % 5) * 75,
        laborCost: 450 + (index % 3) * 100,
        parts: [
          {
            checklistItem: 'Replace oil filter',
            partsUsed: '15W-40 diesel oil and engine oil filter',
            quantity: 1,
            materialCost: 1850 + (index % 5) * 75,
          },
        ],
      },
      {
        identity: `history-brake-service:${truck.plateNumber}`,
        title: 'Brake Inspection',
        createdDaysAgo: 205 + (index % 41),
        priority: MaintenancePriority.HIGH,
        mechanicIndex: (index + 4) % mechanics.length,
        accountType:
          index % 6 === 0 ? AccountType.OUTSOURCED : AccountType.IN_HOUSE,
        triggerType: MaintenanceTriggerType.ODOMETER,
        intervalKm: truck.truckSizeCategory === 'Heavy Duty' ? 15000 : 12000,
        bufferDistanceKm: 800,
        maintenanceClass: 'REPAIR' as const,
        partsCost: 3200 + (index % 4) * 250,
        laborCost: 900 + (index % 3) * 150,
        parts: [
          {
            checklistItem: 'Check brake pad thickness',
            partsUsed: 'Heavy-duty brake pad set',
            quantity: 1,
            materialCost: 3200 + (index % 4) * 250,
          },
        ],
        outsourcedProvider: 'South Luzon Truck Center (Casa)',
      },
      {
        identity: `history-tire-rotation:${truck.plateNumber}`,
        title: 'Tire Rotation',
        createdDaysAgo: 355 + (index % 53),
        priority: MaintenancePriority.LOW,
        mechanicIndex: (index + 8) % mechanics.length,
        accountType: AccountType.IN_HOUSE,
        triggerType: MaintenanceTriggerType.ODOMETER,
        intervalKm: 8000,
        bufferDistanceKm: 500,
        maintenanceClass: 'PREVENTIVE' as const,
        partsCost: 360,
        laborCost: 350,
        parts: [
          {
            checklistItem: 'Rotate tires according to pattern',
            partsUsed: 'Wheel balancing weights',
            quantity: 4,
            materialCost: 90,
          },
        ],
      },
    ];

    const fixture = history[index % history.length];
    scheduleFixtures.push({
      ...fixture,
      vehiclePlate: truck.plateNumber,
      status: MaintenanceStatus.COMPLETED,
    });
  }

  // Keep an upcoming odometer-triggered inspection on each truck so the
  // estimated-due-date workflow has eligible work orders with a future
  // odometer threshold. The estimate itself is calculated from recent fuel
  // and odometer history by MaintenancePredictionsService.
  for (const [index, truck] of demoFleet.entries()) {
    scheduleFixtures.push({
      identity: `upcoming-estimated-inspection:${truck.plateNumber}`,
      vehiclePlate: truck.plateNumber,
      title: 'General Inspection',
      status: MaintenanceStatus.UPCOMING,
      priority: MaintenancePriority.MEDIUM,
      createdDaysAgo: 1 + (index % 7),
      mechanicIndex: (index + 6) % mechanics.length,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.ODOMETER,
      intervalKm: 12000,
      bufferDistanceKm: 1000,
      dueOffsetKm: 1800 + (index % 7) * 500,
    });
  }

  const dayMilliseconds = 24 * 60 * 60 * 1000;
  const fixtureDate = (daysFromAnchor: number) =>
    new Date(
      maintenanceFixtureAnchor.getTime() + daysFromAnchor * dayMilliseconds,
    );
  const subtractTimeInterval = (
    date: Date,
    interval: { value: number; unit: 'DAYS' | 'MONTHS' },
  ) => {
    const previous = new Date(date);
    if (interval.unit === 'DAYS') {
      previous.setUTCDate(previous.getUTCDate() - interval.value);
    } else {
      const day = previous.getUTCDate();
      previous.setUTCDate(1);
      previous.setUTCMonth(previous.getUTCMonth() - interval.value);
      const lastDay = new Date(
        Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth() + 1, 0),
      ).getUTCDate();
      previous.setUTCDate(Math.min(day, lastDay));
    }
    return previous;
  };

  const windowStart = subtractTimeInterval(maintenanceFixtureAnchor, {
    value: 12,
    unit: 'MONTHS',
  });
  const windowDays =
    (maintenanceFixtureAnchor.getTime() - windowStart.getTime()) /
    dayMilliseconds;
  const services = [
    'Oil Change',
    'Brake Inspection',
    'Tire Rotation',
    'General Inspection',
  ];
  for (const [index, truck] of demoFleet.entries()) {
    const quarter = index % services.length;
    const title = services[quarter];
    // Spread completed preventive visits through the year across the fleet.
    const createdDaysAgo =
      Math.floor((windowDays * (4 - quarter)) / 4) - ((index * 7) % 83);
    scheduleFixtures.push({
      identity: `annual-pms:${truck.plateNumber}:${quarter + 1}`,
      vehiclePlate: truck.plateNumber,
      title,
      createdDaysAgo,
      status: MaintenanceStatus.COMPLETED,
      priority: MaintenancePriority.MEDIUM,
      mechanicIndex: (index + quarter) % mechanics.length,
      accountType: AccountType.IN_HOUSE,
      triggerType: MaintenanceTriggerType.MANUAL,
      maintenanceClass: 'PREVENTIVE',
      laborCost: [450, 650, 350, 500][quarter],
      partsCost: quarter === 0 ? 750 : quarter === 2 ? 360 : undefined,
      parts:
        quarter === 0
          ? [
              {
                checklistItem: 'Replace oil filter',
                partsUsed: 'Diesel oil filter',
                quantity: 1,
                materialCost: 750,
              },
            ]
          : quarter === 2
            ? [
                {
                  checklistItem: 'Rotate tires according to pattern',
                  partsUsed: 'Wheel balancing weights',
                  quantity: 4,
                  materialCost: 90,
                },
              ]
            : undefined,
    });
    const alreadyHasActiveWorkOrder = scheduleFixtures.some(
      (fixture) =>
        fixture.vehiclePlate === truck.plateNumber &&
        (fixture.status === MaintenanceStatus.IN_PROGRESS ||
          (fixture.status === MaintenanceStatus.OVERDUE &&
            fixture.overdueFromStatus === MaintenanceStatus.IN_PROGRESS)),
    );
    if (truck.status === 'UNDER_MAINTENANCE' && !alreadyHasActiveWorkOrder) {
      scheduleFixtures.push({
        identity: `active-pms:${truck.plateNumber}`,
        vehiclePlate: truck.plateNumber,
        title: 'General Inspection',
        createdDaysAgo: 1,
        status: MaintenanceStatus.IN_PROGRESS,
        priority: MaintenancePriority.MEDIUM,
        mechanicIndex: index % mechanics.length,
        accountType: AccountType.IN_HOUSE,
        triggerType: MaintenanceTriggerType.MANUAL,
        progressState: 'IN_PROGRESS',
        progressItemsCompleted: 1,
      });
    }
  }

  const inspectionObservations: Record<string, string> = {
    'Drain old engine oil': 'Oil drained at service bay; no metallic debris observed.',
    'Replace oil filter': 'Filter sealing surface cleaned and new filter seated securely.',
    'Fill with new engine oil': 'Oil level verified at the upper dipstick mark.',
    'Check for oil leaks': 'No seepage observed after the engine reached operating temperature.',
    'Reset maintenance light': 'Service interval reset and warning light cleared.',
    'Check brake pad thickness': 'Pad thickness measured on each axle; condition recorded for the service decision.',
    'Inspect brake rotors for wear': 'Rotor faces show no cracks or abnormal scoring.',
    'Check brake fluid level and condition': 'Fluid level is within range; no visible contamination.',
    'Inspect brake lines for leaks': 'No leaks observed at lines, hoses, or fittings.',
    'Test brake pedal feel': 'Pedal feel firm with no abnormal travel.',
    'Check tire pressure on all tires': 'Cold tire pressures checked against the vehicle placard.',
    'Inspect tire tread depth': 'Tread depth is serviceable with no cuts or bulges found.',
    'Rotate tires according to pattern': 'Tires rotated according to the fleet rotation pattern.',
    'Torque lug nuts to specification': 'Wheel fasteners checked to the manufacturer specification.',
    'Check alignment if irregular wear found': 'No irregular wear found; alignment service not required.',
    'Inspect diesel fuel filters and water separator': 'Fuel filters and separator checked; no water contamination found.',
    'Test and service diesel injectors': 'Injector balance checked; idle remains stable after service.',
    'Replace engine air filter if restricted': 'Air filter restriction checked and intake housing secured.',
    'Check turbocharger and intake connections': 'Intake clamps secure with no visible boost leaks.',
    'Record engine fault codes and idle condition': 'No active fault codes; idle stable at operating temperature.',
    'Check all fluid levels': 'Engine oil, coolant, brake, and washer fluid levels verified.',
    'Inspect belts and hoses': 'Belts and hoses show no cracking, swelling, or fluid seepage.',
    'Test battery and charging system': 'Battery and charging output within normal operating range.',
    'Check exterior and interior lights': 'All inspected lamps and indicators operational.',
    'Inspect wiper blades': 'Wiper blades clear the windshield without streaking.',
    'Check engine, brake, coolant, washer, and power-steering fluid levels': 'Fluid levels checked against service marks; no top-up or leak repair required.',
    'Inspect belts, hoses, and visible fluid leaks': 'Belts show no fraying; hoses are secure with no visible seepage.',
    'Test battery, charging system, and electrical connections': 'Battery terminals secure and charging output within the vehicle service range.',
    'Check exterior and interior lights and horn operation': 'Headlamps, signals, brake lamps, cabin lights, and horn operated during the check.',
    'Inspect wiper blades, mirrors, and seat belts': 'Mirrors secure, belts latch and retract, and wipers clear the swept area.',
    'Inspect steering, suspension, and undercarriage': 'No loose steering joints, damaged suspension mounts, or fresh undercarriage leaks observed.',
    'Check exhaust condition and listen for leaks': 'Exhaust supports secure with no audible leak at idle.',
    'Inspect tires for tread wear, damage, and correct pressure': 'Tread and sidewalls serviceable; cold pressures recorded against the vehicle placard.',
    'Check cabin and engine air filters for restriction': 'Filters checked for restriction; housings and intake seals secure.',
    'Change engine oil and replace the oil filter': 'Oil and filter changed at the scheduled interval; level verified after warm-up.',
    'Lubricate chassis, steering, suspension, and driveline points': 'Serviceable grease points lubricated; excess grease wiped from fittings.',
    'Inspect belts, hoses, and fluid levels': 'Drive belts and hoses inspected; engine, brake, and coolant levels recorded.',
    'Drain diesel fuel filter and water separator': 'Separator drained with no water contamination or debris observed.',
    'Rotate tires and adjust cold pressure to specification': 'Rotation pattern and final cold pressures recorded; wheel fasteners torqued to specification.',
    'Inspect brake pads, rotors, shoes, drums, and brake lines': 'Brake lining measurements recorded by axle; no leaks or cracks observed.',
    'Check engine air-filter restriction and replace if required': 'Restriction indicator checked; filter replaced only if it exceeded the service limit.',
    'Inspect cabin air filter and replace if restricted': 'Cabin filter checked for blockage and replaced only if airflow was restricted.',
    'Check front and rear differential and transfer-case fluid': 'Fluid levels checked at service plugs; no metal debris or leakage observed.',
    'Inspect transmission fluid condition and service interval': 'Fluid condition and service history reviewed; no interval-based change was due.',
    'Check coolant condition and replacement interval': 'Coolant level and condition recorded; replacement interval checked against service history.',
    'Inspect tire tread, sidewalls, and cold pressure': 'Tires checked for cuts, bulges, and adequate tread; cold pressures recorded.',
    'Test headlights, brake lamps, hazard lamps, and horn': 'All tested lamps illuminated and horn sounded correctly.',
    'Inspect windshield, wiper blades, and washer operation': 'Windshield clear of obstructing damage; wipers and washer jets operated correctly.',
    'Check brake response and inspect pads, rotors, shoes, and drums': 'Roadside brake response normal; lining condition and any wear noted for follow-up.',
    'Inspect steering and suspension for looseness or damage': 'Steering joints and suspension mounts checked with no abnormal play observed.',
    'Check door seals, cab floor, and visible water entry points': 'Door seals seated and cab floor dry; no visible water entry points found.',
    'Inspect battery terminals and secure electrical connections': 'Battery terminals clean and tight; accessible electrical connectors secure.',
    'Verify emergency kit and warning devices are present': 'Warning triangle, wheel chock, and assigned emergency kit checked against fleet inventory.',
    'Inspect drive belts for wear and correct tension': 'Belt condition and tension checked against the service specification.',
    'Pressure-test the cooling system and radiator cap': 'Cooling system held test pressure; cap relief function within specification.',
    'Clean radiator and air-conditioning condenser surfaces': 'Debris removed from cooling fins without bending the core.',
    'Inspect radiator core for blockage, corrosion, and damage': 'Core surfaces clear with no significant corrosion or impact damage observed.',
    'Inspect radiator and heater hoses, clamps, and water-pump area': 'Hoses and clamps secure; no coolant trace or water-pump seepage observed.',
    'Check coolant concentration, condition, and service interval': 'Coolant concentration recorded and condition checked against the scheduled replacement interval.',
    'Test battery condition and charging output': 'Battery test passed and alternator output remained within service range.',
    'Check air-conditioning vent temperature and compressor operation': 'Vent temperature and compressor cycling checked; no abnormal noise observed.',
    'Test injection pump pressure and timing': 'Pump timing and delivery checked against service specifications.',
    'Bench-test injectors and record results': 'Injector test results recorded; spray pattern even.',
    'Replace fuel filters and injector seals as needed': 'Fuel filter and injector seal condition checked for leaks.',
    'Inspect fuel lines for leaks': 'Fuel lines and connections dry at idle and under load.',
    'Verify engine start and idle after service': 'Engine starts promptly and holds a steady idle.',
    'Inspect damaged panels and cab mounts': 'Panel and cab mount inspection completed; no loose mounts found.',
    'Straighten or replace damaged body panels': 'Panel fit checked; repaired edges align with adjacent panels.',
    'Prepare, prime, and refinish repaired panels': 'Refinish coverage even with no exposed primer at panel edges.',
    'Verify lamps, reflectors, and safety markings': 'Safety markings, lamps, and reflectors visible and secure.',
    'Inspect finish and repair workmanship': 'Finish inspected for runs, bare spots, and loose trim.',
    'Pressure-test radiator and cooling system': 'Cooling system held pressure with no visible loss.',
    'Inspect radiator core, cap, hoses, and clamps': 'Radiator core clear; cap, hoses, and clamps secure.',
    'Flush system and refill with correct coolant': 'System refilled with the specified coolant mixture.',
    'Inspect compressor, condenser, belt, and fan': 'Air-conditioning drive components secure with no abnormal noise.',
    'Verify operating temperature and cabin vent output': 'Operating temperature stable; cabin vent output checked.',
  };
  const inspectionObservation = (itemText: string) =>
    inspectionObservations[itemText] ?? `${itemText} checked; no service issue found.`;
  const fixtureInspectionObservation = (
    fixture: SeedScheduleFixture,
    itemText: string,
    index: number,
  ) => {
    const observation = inspectionObservation(itemText);
    if (
      fixture.triggerType !== MaintenanceTriggerType.MANUAL ||
      index !== 0 ||
      !fixture.manualTriggerReason
    ) {
      return observation;
    }
    return `Reported issue: ${fixture.manualTriggerReason} Initial check: ${observation}`;
  };
  const maintenanceRemarksByTitle: Record<string, string> = {
    'Oil Change': 'Engine oil and filter replaced; level checked and no leaks found after warm-up.',
    'Brake Inspection': 'Brake pads, rotors, hydraulic lines, and pedal response inspected; service work verified.',
    'Tire Rotation': 'Tires inspected and rotated; pressures and wheel fasteners checked.',
    'Engine Tune-up': 'Fuel and intake systems serviced; engine fault scan and idle checked after work.',
    'General Inspection': 'Scheduled vehicle inspection completed; fluids, safety equipment, lights, and belts checked.',
    'Mileage-Based Preventive Maintenance': 'Mileage interval service completed; lubricated chassis points, replaced due filters, and recorded fluid and brake checks.',
    'Wet-Season Readiness Inspection': 'Wet-season checks completed; tires, visibility, braking, electrical connections, and emergency equipment inspected.',
    'Hot-Weather Cooling Inspection': 'Cooling and air-conditioning checks completed; system pressure, coolant condition, airflow, and belt condition recorded.',
    'Fuel Injection Service': 'Fuel delivery components serviced; connections checked and engine idle verified.',
    'Body and Paint Repair': 'Panel repair and refinishing completed; fit, finish, lamps, and safety markings inspected.',
    'Cooling System and Aircon Service': 'Cooling and air-conditioning systems serviced; pressure and operating temperature checked.',
  };
  const maintenanceRemarksFor = (title: string) =>
    maintenanceRemarksByTitle[title] ?? `${title} completed; post-service inspection passed.`;

  const maintenanceSchedulesData = scheduleFixtures.map((fixture) => {
    const vehicle = vehicles.find(
      (entry) => entry.plateNumber === fixture.vehiclePlate,
    );
    if (!vehicle?.garageId) {
      throw new Error(
        `Cannot seed schedule "${fixture.identity}": active vehicle or garage assignment is missing.`,
      );
    }
    const mechanic = mechanics[fixture.mechanicIndex];
    const chiefMechanic = chiefByGarageId.get(vehicle.garageId);
    const checklistTemplate = templateByType.get(fixture.title);
    const checklistItems = checklistItemsByType.get(fixture.title);
    if (!checklistTemplate || !checklistItems?.length) {
      throw new Error(
        `Cannot seed schedule "${fixture.identity}": checklist template "${fixture.title}" or its active items are missing.`,
      );
    }
    if (
      (fixture.accountType === AccountType.IN_HOUSE && !mechanic) ||
      !chiefMechanic?.userId
    ) {
      throw new Error(
        `Cannot seed schedule "${fixture.identity}": assigned or chief mechanic identity is missing.`,
      );
    }

    const createdAt = fixtureDate(-fixture.createdDaysAgo);
    const isCompleted = fixture.status === MaintenanceStatus.COMPLETED;
    const hasStarted =
      fixture.status === MaintenanceStatus.IN_PROGRESS ||
      fixture.status === MaintenanceStatus.DONE ||
      isCompleted ||
      (fixture.status === MaintenanceStatus.OVERDUE &&
        fixture.overdueFromStatus === MaintenanceStatus.IN_PROGRESS);
    const startedAt = hasStarted ? createdAt : null;
    const truck = demoFleet.find(
      (entry) => entry.plateNumber === fixture.vehiclePlate,
    )!;
    const distanceSinceService = Math.round(
      ((truck.odometer - truck.startOdometer) * fixture.createdDaysAgo) /
        windowDays,
    );
    const odometerReading = isCompleted
      ? Math.max(1, vehicle.odometer - distanceSinceService)
      : vehicle.odometer;
    let startingReferenceReadingKm: number | null = null;
    if (fixture.triggerType === MaintenanceTriggerType.ODOMETER) {
      const intervalKm = fixture.intervalKm;
      if (
        intervalKm == null ||
        !Number.isSafeInteger(intervalKm) ||
        intervalKm <= 0
      ) {
        throw new Error(
          `Cannot seed schedule "${fixture.identity}": odometer interval must be a positive whole number.`,
        );
      }
      if (isCompleted) {
        startingReferenceReadingKm = odometerReading - intervalKm;
      } else {
        const dueOffsetKm = fixture.dueOffsetKm ?? 0;
        startingReferenceReadingKm =
          vehicle.odometer + dueOffsetKm - intervalKm;
      }
      // A truck whose live reading is below one interval (a reading typed in
      // on a hosted database the seed does not own) is on its first service
      // interval: count it from 0 km instead of failing the whole seed.
      startingReferenceReadingKm = Math.max(0, startingReferenceReadingKm);
      if (
        startingReferenceReadingKm > odometerReading ||
        odometerReading > vehicle.odometer
      ) {
        throw new Error(
          `Cannot seed schedule "${fixture.identity}": odometer values do not fit the current vehicle reading.`,
        );
      }
    }

    let startReferenceDate: Date | null = null;
    if (fixture.triggerType === MaintenanceTriggerType.TIME) {
      const interval = getTimeInterval({ intervalType: fixture.intervalType });
      if (!interval) {
        throw new Error(
          `Cannot seed time-based schedule "${fixture.identity}": interval preset is missing.`,
        );
      }
      const targetDueFixtureDate = isCompleted
        ? createdAt
        : fixtureDate(fixture.timeDueInDays ?? 30);
      if (targetDueFixtureDate < createdAt) {
        throw new Error(
          `Cannot seed schedule "${fixture.identity}": target due date precedes its creation date.`,
        );
      }
      startReferenceDate = subtractTimeInterval(targetDueFixtureDate, interval);
    }

    const progressState = fixture.progressState;
    const hasWorkProgress =
      isCompleted ||
      fixture.status === MaintenanceStatus.DONE ||
      progressState != null;
    const checklistComplete =
      isCompleted ||
      fixture.status === MaintenanceStatus.DONE ||
      progressState === 'SUBMITTED';
    const checklistItemTexts = checklistItems.map(({ text }) => text);
    const parts = fixture.parts ?? [];
    const itemizedPartsCost = Math.round(
      parts.reduce((total, part) => total + part.quantity * part.materialCost, 0) * 100,
    ) / 100;
    const invalidPart = parts.find(
      (part) =>
        !checklistItemTexts.includes(part.checklistItem) ||
        !part.partsUsed.trim() ||
        !Number.isSafeInteger(part.quantity) ||
        part.quantity <= 0 ||
        !Number.isFinite(part.materialCost) ||
        part.materialCost < 0,
    );
    if (
      itemizedPartsCost !== (fixture.partsCost ?? 0) ||
      (parts.length > 0 && !checklistComplete) ||
      invalidPart
    ) {
      throw new Error(
        `Seeded parts for "${fixture.identity}" must match its parts cost and completed checklist items.`,
      );
    }
    const partsByChecklistItem = new Map(
      parts.map((part) => [part.checklistItem, part]),
    );
    if (partsByChecklistItem.size !== parts.length) {
      throw new Error(
        `Seeded parts for "${fixture.identity}" must use distinct checklist items.`,
      );
    }
    const executionItems = checklistItems.map((item, index) => {
      const part = partsByChecklistItem.get(item.text);
      const completed =
        checklistComplete || index < (fixture.progressItemsCompleted ?? 0);
      return {
        id: item.id,
        label: item.text,
        status: part ? 'changed' : completed ? 'checked' : 'pending',
        note: part
          ? `Installed ${part.quantity} ${part.partsUsed}; fitment checked after installation.`
          : completed
            ? fixtureInspectionObservation(fixture, item.text, index)
            : '',
        ...(part
          ? {
              partsUsed: part.partsUsed,
              partsCost: part.materialCost,
              quantity: part.quantity,
            }
          : {}),
        ...(completed && item.text === 'Check brake pad thickness'
          ? { measurementValue: part ? 10 : 7.2 }
          : {}),
        ...(completed && item.text === 'Inspect tire tread depth'
          ? { measurementValue: 5.4 }
          : {}),
      };
    });
    const partDetails: Record<
      string,
      {
        partsUsed: string;
        quantity: number;
        materialCost: number;
        attachments: never[];
      }
    > = {};
    for (const item of checklistItems) {
      const part = partsByChecklistItem.get(item.text);
      if (!part) continue;
      partDetails[item.id] = {
        partsUsed: part.partsUsed,
        quantity: part.quantity,
        materialCost: part.materialCost,
        attachments: [],
      };
    }
    const workOrderProgress = hasWorkProgress
      ? {
          chiefMechanic: chiefMechanic.name,
          inspectionItems: checklistItems.map((item, index) => {
            const completed =
              checklistComplete || index < (fixture.progressItemsCompleted ?? 0);
            const note = fixtureInspectionObservation(fixture, item.text, index);
            return {
              id: item.id,
              label: item.text,
              completed,
              status: completed ? 'pass' : 'pending',
              note: completed ? note : '',
              ...(completed
                ? {
                    notes: note,
                    selectedOption: 'yes',
                  }
                : {}),
            };
          }),
          executionItems,
          ...(parts.length > 0 ? { partDetails } : {}),
          ...(fixture.overdueFromStatus
            ? { overdueFromStatus: fixture.overdueFromStatus }
            : {}),
          ...(fixture.status === MaintenanceStatus.OVERDUE
            ? {
                overdueAt: fixtureDate(
                  -(fixture.overdueDaysAgo ?? 1),
                ).toISOString(),
              }
            : {}),
          ...(fixture.maintenanceRemarks
            ? { maintenanceRemarks: fixture.maintenanceRemarks }
            : {}),
          ...(checklistComplete
            ? {
                maintenanceClass: fixture.maintenanceClass ?? 'PREVENTIVE',
                maintenanceRemarks: maintenanceRemarksFor(fixture.title),
                serviceOdometerReading: odometerReading,
                workCompletedAt: createdAt.toISOString(),
                ...(fixture.status === MaintenanceStatus.DONE
                  ? { laborCost: fixture.laborCost ?? 0 }
                  : {}),
              }
            : {}),
        }
      : fixture.status === MaintenanceStatus.OVERDUE &&
          fixture.overdueDaysAgo != null
        ? { overdueAt: fixtureDate(-fixture.overdueDaysAgo).toISOString() }
        : undefined;

    if (isCompleted && !fixture.maintenanceClass) {
      throw new Error(
        `Completed schedule "${fixture.identity}" needs a maintenance classification.`,
      );
    }
    const outsourcedProvider = demoProviders.find(
      ({ name }) => name === (fixture.outsourcedProvider ?? demoProviderName),
    );
    const assignedMechanic =
      fixture.accountType === AccountType.OUTSOURCED
        ? outsourcedProvider?.technicianName
        : mechanic?.name;
    if (!assignedMechanic) {
      throw new Error(
        `Cannot seed schedule "${fixture.identity}": assigned mechanic identity is missing.`,
      );
    }
    const assignedMechanicId = resolveSeedMechanicId(
      assignedMechanic,
      fixture.accountType,
    );
    const partsCost = fixture.partsCost;
    const laborCost = fixture.laborCost;

    return {
      seedIdentity: fixture.identity,
      vehicleId: vehicle.plateNumber,
      title: fixture.title,
      status: fixture.status,
      priority: fixture.priority,
      createdAt,
      assignedMechanic,
      accountType: fixture.accountType,
      outsourcedProvider:
        fixture.accountType === AccountType.OUTSOURCED
          ? (fixture.outsourcedProvider ?? demoProviderName)
          : null,
      checklistTemplateId: checklistTemplate.id,
      garageId: vehicle.garageId,
      odometerReading,
      triggerType: fixture.triggerType,
      intervalKm: fixture.intervalKm,
      bufferDistanceKm: fixture.bufferDistanceKm,
      startingReferenceReadingKm: startingReferenceReadingKm ?? undefined,
      intervalType: fixture.intervalType,
      startReferenceDate: startReferenceDate ?? undefined,
      startDate: createdAt,
      targetDueDate:
        fixture.triggerType === MaintenanceTriggerType.ODOMETER
          ? null
          : isCompleted
            ? createdAt
            : undefined,
      expectedReturnDate: null,
      startedAt,
      chiefMechanicId: chiefMechanic.userId,
      chiefMechanic: chiefMechanic.name,
      assignedMechanicId,
      ...(fixture.maintenanceClass
        ? { maintenanceClass: fixture.maintenanceClass }
        : {}),
      ...(workOrderProgress ? { workOrderProgress } : {}),
      ...(partsCost !== undefined ? { partsCost } : {}),
      ...(laborCost !== undefined ? { laborCost } : {}),
      ...(partsCost !== undefined || laborCost !== undefined
        ? { totalCost: (partsCost ?? 0) + (laborCost ?? 0) }
        : {}),
    };
  });

  const assertCompletedScheduleHasProgress = (schedule: any) => {
    if (schedule.status !== MaintenanceStatus.COMPLETED) return;
    const expectedItems = checklistItemsByType.get(schedule.title) ?? [];
    const expectedItemIds = new Set(expectedItems.map(({ id }) => id));
    const progress = schedule.workOrderProgress as
      | Record<string, any>
      | null
      | undefined;
    if (
      !progress ||
      !Array.isArray(progress.executionItems) ||
      !progress.executionItems.length ||
      !Array.isArray(progress.inspectionItems) ||
      !progress.inspectionItems.length ||
      progress.executionItems.length !== expectedItems.length ||
      progress.inspectionItems.length !== expectedItems.length ||
      progress.executionItems.some(
        (item: { id?: unknown }) =>
          typeof item.id !== 'string' ||
          !expectedItemIds.has(item.id),
      ) ||
      progress.inspectionItems.some(
        (item: { id?: unknown }) =>
          typeof item.id !== 'string' ||
          !expectedItemIds.has(item.id),
      ) ||
      Object.keys(progress.partDetails ?? {}).some(
        (itemId) => !expectedItemIds.has(itemId),
      )
    ) {
      throw new Error(
        `Completed maintenance schedule for vehicle ${schedule.vehicleId} must use persisted checklist item IDs for execution, inspection, and parts progress.`,
      );
    }
  };

  const pendingScheduleKey = (schedule: { vehicleId: string; title: string }) =>
    JSON.stringify(
      [schedule.vehicleId, schedule.title].map((value) =>
        value.replace(/^ +| +$/g, '').toLowerCase(),
      ),
    );
  const fixturePendingKeys = new Set<string>();
  for (const schedule of maintenanceSchedulesData) {
    if (schedule.status !== MaintenanceStatus.UPCOMING) continue;
    const key = pendingScheduleKey(schedule);
    if (fixturePendingKeys.has(key)) {
      throw new Error(
        `Cannot seed duplicate pending schedule for ${schedule.vehicleId}: ${schedule.title}.`,
      );
    }
    fixturePendingKeys.add(key);
  }

  const existingPending = await prisma.maintenanceSchedule.findMany({
    where: { status: MaintenanceStatus.UPCOMING, deletedAt: null },
    select: { id: true, vehicleId: true, title: true },
  });
  const pendingScheduleIdsByKey = new Map<string, Set<string>>();
  const registerPendingSchedule = (schedule: {
    id: string;
    vehicleId: string;
    title: string;
  }) => {
    const key = pendingScheduleKey(schedule);
    const ids = pendingScheduleIdsByKey.get(key) ?? new Set<string>();
    ids.add(schedule.id);
    pendingScheduleIdsByKey.set(key, ids);
  };
  const hasPendingScheduleConflict = (key: string, exceptId: string) =>
    [...(pendingScheduleIdsByKey.get(key) ?? [])].some((id) => id !== exceptId);
  existingPending.forEach(registerPendingSchedule);
  const existingPendingIds = new Set(existingPending.map(({ id }) => id));

  const dateBasedWorkOrderNumber = (
    workOrderNumber: string,
    createdAt: Date,
  ) => {
    if (/^WO-\d{8}-\d{6}$/.test(workOrderNumber)) return workOrderNumber;
    const suffix = workOrderNumber?.match(/^WO-(\d+)$/)?.[1];
    if (!suffix) return workOrderNumber;
    const date = manilaCalendarDate(createdAt)
      .toISOString()
      .slice(0, 10)
      .replaceAll('-', '');
    return `WO-${date}-${suffix.padStart(6, '0')}`;
  };

  async function newWorkOrderNumber(createdAt: Date) {
    const [row] = await prisma.$queryRaw<Array<{ suffix: string }>>`
      SELECT nextval('maintenance_schedule_work_order_number_seq')::text AS suffix
    `;
    return dateBasedWorkOrderNumber(`WO-${row.suffix}`, createdAt);
  }

  const createNextSeedMaintenanceSchedule = async (completedSchedule: any) => {
    const triggerType = completedSchedule.triggerType;
    const isOdometerRecurring = triggerType === MaintenanceTriggerType.ODOMETER;
    const isTimeRecurring = triggerType === MaintenanceTriggerType.TIME;

    if (!isOdometerRecurring && !isTimeRecurring) return null;
    if (
      isOdometerRecurring &&
      (!Number.isSafeInteger(completedSchedule.intervalKm) ||
        completedSchedule.intervalKm <= 0)
    ) {
      throw new Error(
        `Cannot seed recurring maintenance for ${completedSchedule.vehicleId}: odometer interval must be a positive whole number.`,
      );
    }

    const progress = (completedSchedule.workOrderProgress ?? {}) as Record<
      string,
      unknown
    >;
    const completionOdometer =
      progress.serviceOdometerReading ?? completedSchedule.odometerReading;
    const rawCompletionDate = progress.workCompletedAt;
    const completionDate =
      typeof rawCompletionDate === 'string' &&
      Number.isFinite(Date.parse(rawCompletionDate))
        ? new Date(rawCompletionDate)
        : (completedSchedule.completedAt ?? completedSchedule.createdAt);
    const referenceDate = manilaCalendarDate(completionDate);
    const timeInterval = getTimeInterval(completedSchedule) ?? {
      value: 3,
      unit: 'MONTHS' as const,
    };
    const recurrenceIntervalType = isTimeRecurring
      ? (Object.values(MaintenanceIntervalType).find((intervalType) => {
          const preset = getTimeInterval({ intervalType });
          return (
            preset?.value === timeInterval.value &&
            preset.unit === timeInterval.unit
          );
        }) ?? null)
      : completedSchedule.intervalType;
    const vehicle = vehicles.find(
      (entry) => entry.plateNumber === completedSchedule.vehicleId,
    );
    if (!vehicle?.garageId) {
      throw new Error(
        `Cannot seed recurring maintenance for ${completedSchedule.vehicleId}: active vehicle garage assignment is missing.`,
      );
    }
    if (
      isOdometerRecurring &&
      (typeof completionOdometer !== 'number' ||
        !Number.isSafeInteger(completionOdometer) ||
        completionOdometer <= 0 ||
        completionOdometer + completedSchedule.intervalKm > 2147483647)
    ) {
      throw new Error(
        `Cannot seed recurring maintenance for ${completedSchedule.vehicleId}: service odometer or next threshold is invalid.`,
      );
    }
    if (
      isOdometerRecurring &&
      vehicle.odometer < (completionOdometer as number)
    ) {
      throw new Error(
        `Cannot seed recurring maintenance for ${completedSchedule.vehicleId}: vehicle odometer is behind the completed service reading.`,
      );
    }

    const pendingKey = pendingScheduleKey(completedSchedule);
    const recurrenceId = seedId(`recurrence:${completedSchedule.id}`);
    const existingSuccessor = await prisma.maintenanceSchedule.findUnique({
      where: { previousScheduleId: completedSchedule.id },
      select: {
        id: true,
        vehicleId: true,
        title: true,
        status: true,
        workOrderNumber: true,
        startedAt: true,
        deletedAt: true,
        workOrderProgress: true,
      },
    });
    if (existingSuccessor && existingSuccessor.id !== recurrenceId) {
      console.log(
        `  Skipped duplicate recurrence for ${completedSchedule.vehicleId}: ${completedSchedule.title}; a successor already exists in this seed.`,
      );
      return existingSuccessor;
    }
    const completionAgeDays = Math.floor(
      (maintenanceFixtureAnchor.getTime() - referenceDate.getTime()) /
        dayMilliseconds,
    );
    if (completionAgeDays > 60) {
      const progress =
        existingSuccessor?.workOrderProgress &&
        typeof existingSuccessor.workOrderProgress === 'object' &&
        !Array.isArray(existingSuccessor.workOrderProgress)
          ? (existingSuccessor.workOrderProgress as Record<string, unknown>)
          : {};
      const hasStartedWork =
        existingSuccessor?.startedAt != null ||
        Array.isArray(progress.executionItems) ||
        Array.isArray(progress.inspectionItems);
      if (
        existingSuccessor?.id === recurrenceId &&
        existingSuccessor.deletedAt == null &&
        !hasStartedWork
      ) {
        await prisma.maintenanceSchedule.updateMany({
          where: {
            id: recurrenceId,
            previousScheduleId: completedSchedule.id,
            deletedAt: null,
            startedAt: null,
            status: {
              in: [
                MaintenanceStatus.UPCOMING,
                MaintenanceStatus.DUE,
                MaintenanceStatus.OVERDUE,
              ],
            },
          },
          data: { deletedAt: maintenanceFixtureAnchor },
        });
      }
      return null;
    }
    if (hasPendingScheduleConflict(pendingKey, recurrenceId)) {
      console.log(
        `  Skipped duplicate recurrence for ${completedSchedule.vehicleId}: ${completedSchedule.title}; a matching pending order already exists in this seed.`,
      );
      return null;
    }

    const nextScheduleData = {
      vehicleId: completedSchedule.vehicleId,
      startDate: referenceDate,
      targetDueDate: isOdometerRecurring
        ? null
        : sampleTargetDueDate({
            ...completedSchedule,
            startReferenceDate: referenceDate,
            startDate: referenceDate,
            createdAt: referenceDate,
            timeIntervalValue: isTimeRecurring ? timeInterval.value : null,
            timeIntervalUnit: isTimeRecurring ? timeInterval.unit : null,
          }),
      title: completedSchedule.title,
      status: MaintenanceStatus.UPCOMING,
      approvalStatus: MaintenanceApprovalStatus.UNVERIFIED,
      assignedMechanic: completedSchedule.assignedMechanic,
      assignedMechanicId: completedSchedule.assignedMechanicId,
      chiefMechanicId: completedSchedule.chiefMechanicId,
      chiefMechanic: completedSchedule.chiefMechanic,
      accountType: completedSchedule.accountType,
      outsourcedProvider: completedSchedule.outsourcedProvider,
      checklistTemplateId: completedSchedule.checklistTemplateId,
      garageId: vehicle.garageId,
      priority: completedSchedule.priority,
      odometerReading: vehicle.odometer,
      triggerType: completedSchedule.triggerType,
      intervalKm: completedSchedule.intervalKm,
      bufferDistanceKm: completedSchedule.bufferDistanceKm,
      startingReferenceReadingKm: isOdometerRecurring
        ? completionOdometer
        : null,
      intervalType: recurrenceIntervalType,
      timeIntervalValue: isTimeRecurring ? timeInterval.value : null,
      timeIntervalUnit: isTimeRecurring ? timeInterval.unit : null,
      startReferenceDate: isTimeRecurring ? referenceDate : null,
      previousScheduleId: completedSchedule.id,
      workOrderProgress: Prisma.DbNull,
      expectedReturnDate: null,
      startedAt: null,
      partsCost: null,
      laborCost: null,
      totalCost: null,
      logNumber: null,
      deletedAt: null,
      completedAt: null,
      createdAt: referenceDate,
    };
    const nextWorkOrderNumber = existingSuccessor?.workOrderNumber
      ? dateBasedWorkOrderNumber(
          existingSuccessor.workOrderNumber,
          referenceDate,
        )
      : await newWorkOrderNumber(referenceDate);
    const nextSchedule = await prisma.maintenanceSchedule.upsert({
      where: { id: recurrenceId },
      update: { ...nextScheduleData, workOrderNumber: nextWorkOrderNumber },
      create: {
        id: recurrenceId,
        ...nextScheduleData,
        workOrderNumber: nextWorkOrderNumber,
      },
    });
    if (nextSchedule.status === MaintenanceStatus.UPCOMING) {
      registerPendingSchedule(nextSchedule);
      existingPendingIds.add(nextSchedule.id);
    }
    return nextSchedule;
  };

  let createdMaintenanceSchedulesCount = 0;
  for (const schedule of maintenanceSchedulesData) {
    assertCompletedScheduleHasProgress(schedule);
    const scheduleId = seedId(`schedule:${schedule.seedIdentity}`);
    const pendingKey = pendingScheduleKey(schedule);
    if (
      schedule.status === MaintenanceStatus.UPCOMING &&
      hasPendingScheduleConflict(pendingKey, scheduleId) &&
      !existingPendingIds.has(scheduleId)
    ) {
      console.log(
        `  Skipped duplicate schedule for ${schedule.vehicleId}: ${schedule.title}; a matching pending order already exists in this seed.`,
      );
      continue;
    }

    const isMaintenanceLog = schedule.status === MaintenanceStatus.COMPLETED;
    const maintenanceClass = (
      schedule as typeof schedule & {
        maintenanceClass?: 'REPAIR' | 'PREVENTIVE';
      }
    ).maintenanceClass;
    if (isMaintenanceLog && !maintenanceClass) {
      throw new Error(
        `Completed sample schedule "${schedule.title}" requires an explicit Repair or Preventive classification.`,
      );
    }
    const scheduleData = { ...schedule } as Record<string, any>;
    delete scheduleData.maintenanceClass;
    delete scheduleData.seedIdentity;
    scheduleData.targetDueDate =
      schedule.triggerType === MaintenanceTriggerType.ODOMETER
        ? null
        : (scheduleData.targetDueDate ?? sampleTargetDueDate(scheduleData));
    const existingSchedule = await prisma.maintenanceSchedule.findUnique({
      where: { id: scheduleId },
      select: { logNumber: true, workOrderNumber: true },
    });
    const [generatedLog] =
      isMaintenanceLog && !existingSchedule?.logNumber
        ? await prisma.$queryRaw<Array<{ logNumber: string }>>`
        WITH next_log_number AS (
          SELECT NEXTVAL('maintenance_log_number_seq') AS value
        )
        SELECT 'MLG-' || TO_CHAR(${schedule.createdAt}::timestamptz AT TIME ZONE 'Asia/Manila', 'YYYYMMDD') || '-' ||
          LPAD(next_log_number.value::TEXT, GREATEST(4, LENGTH(next_log_number.value::TEXT)), '0') AS "logNumber"
        FROM next_log_number
      `
        : [];
    const persistedSchedule = {
      ...scheduleData,
      logNumber: isMaintenanceLog
        ? (existingSchedule?.logNumber ?? generatedLog?.logNumber ?? null)
        : null,
      ...stateForStorage(
        {
          ...((schedule.workOrderProgress ?? {}) as Record<string, any>),
          ...(isMaintenanceLog
            ? {
                maintenanceClass,
                maintenanceRemarks:
                  (
                    schedule.workOrderProgress as
                      Record<string, unknown> | undefined
                  )?.maintenanceRemarks ??
                  maintenanceRemarksFor(schedule.title),
                serviceOdometerReading: schedule.odometerReading,
                workCompletedAt:
                  (
                    schedule.workOrderProgress as
                      Record<string, unknown> | undefined
                  )?.workCompletedAt ?? schedule.createdAt.toISOString(),
                laborCost: schedule.laborCost ?? 0,
              }
            : {}),
        },
        schedule.status,
      ),
    };
    const createData = (
      schedule.status === MaintenanceStatus.COMPLETED
        ? {
            ...persistedSchedule,
            approvalStatus: MaintenanceApprovalStatus.VERIFIED,
            completedAt: schedule.createdAt,
          }
        : persistedSchedule
    ) as any;
    const updateData = {
      ...persistedSchedule,
      workOrderNumber: existingSchedule?.workOrderNumber
        ? dateBasedWorkOrderNumber(
            existingSchedule.workOrderNumber,
            schedule.createdAt,
          )
        : null,
      approvalStatus: isMaintenanceLog
        ? MaintenanceApprovalStatus.VERIFIED
        : MaintenanceApprovalStatus.UNVERIFIED,
      completedAt: isMaintenanceLog ? schedule.createdAt : null,
      startingReferenceReadingKm: schedule.startingReferenceReadingKm ?? null,
      intervalType: schedule.intervalType ?? null,
      startReferenceDate: schedule.startReferenceDate ?? null,
      timeIntervalValue: null,
      timeIntervalUnit: null,
      previousScheduleId: null,
      workOrderProgress:
        schedule.workOrderProgress == null
          ? Prisma.DbNull
          : persistedSchedule.workOrderProgress,
      partsCost: schedule.partsCost ?? null,
      laborCost: schedule.laborCost ?? null,
      totalCost: schedule.totalCost ?? null,
      deletedAt: null,
    };
    const seedWorkOrderNumber =
      updateData.workOrderNumber ??
      (await newWorkOrderNumber(schedule.createdAt));
    const createdSchedule = await prisma.maintenanceSchedule.upsert({
      where: { id: scheduleId },
      update: { ...updateData, workOrderNumber: seedWorkOrderNumber },
      create: {
        ...createData,
        id: scheduleId,
        workOrderNumber: seedWorkOrderNumber,
      },
    });
    createdMaintenanceSchedulesCount += 1;
    if (createdSchedule.status === MaintenanceStatus.UPCOMING) {
      registerPendingSchedule(createdSchedule);
      existingPendingIds.add(createdSchedule.id);
    }

    if (createdSchedule.status === MaintenanceStatus.COMPLETED) {
      const nextSchedule =
        await createNextSeedMaintenanceSchedule(createdSchedule);
      if (nextSchedule) createdMaintenanceSchedulesCount += 1;
    }
  }

  console.log(
    `  Processed ${createdMaintenanceSchedulesCount} maintenance schedules.\n`,
  );

  await syncSeededVehicleStatuses(prisma, seededVehiclePlates);
}
