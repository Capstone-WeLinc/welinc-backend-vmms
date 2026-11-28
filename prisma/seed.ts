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

type AppendOnlyTable =
  | 'maintenance_schedule_extension_audits'
  | 'maintenance_schedule_reschedule_audits'
  | 'maintenance_log_edit_audits'
  | 'maintenance_costing_export_audit'
  | 'fuel_anomaly_threshold_audits'
  | 'fuel_audit_logs'
  | 'vehicle_audit_logs'
  | 'maintenance_costing_threshold_audit';

async function clearAppendOnlyRows(
  prisma: Prisma.TransactionClient,
  table: AppendOnlyTable,
  deleteRows: () => Promise<{ count: number }>,
) {
  // This development reset temporarily disables audit immutability and always restores it.
  await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
  try {
    await deleteRows();
  } finally {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "${table}" ENABLE TRIGGER USER`,
    );
  }
}

async function cleanDatabase(prisma: Prisma.TransactionClient) {
  console.log('Cleaning VMMS database...');

  await prisma.notification.deleteMany({});
  await prisma.scheduledFleetReport.deleteMany({});
  await prisma.maintenanceNotification.deleteMany({});
  await clearAppendOnlyRows(
    prisma,
    'maintenance_schedule_extension_audits',
    () => prisma.maintenanceScheduleExtensionAudit.deleteMany({}),
  );
  await clearAppendOnlyRows(
    prisma,
    'maintenance_schedule_reschedule_audits',
    () => prisma.maintenanceScheduleRescheduleAudit.deleteMany({}),
  );
  await clearAppendOnlyRows(prisma, 'maintenance_log_edit_audits', () =>
    prisma.maintenanceLogEditAudit.deleteMany({}),
  );
  await prisma.maintenanceScheduleCancellation.deleteMany({});
  await prisma.maintenanceScheduleExtension.deleteMany({});
  await prisma.maintenanceLogEditUnlock.deleteMany({});
  await clearAppendOnlyRows(prisma, 'maintenance_costing_export_audit', () =>
    prisma.maintenanceCostingExportAudit.deleteMany({}),
  );
  await clearAppendOnlyRows(prisma, 'maintenance_costing_threshold_audit', () =>
    prisma.maintenanceCostingThresholdAudit.deleteMany({}),
  );
  await clearAppendOnlyRows(prisma, 'fuel_anomaly_threshold_audits', () =>
    prisma.fuelAnomalyThresholdAudit.deleteMany({}),
  );
  await clearAppendOnlyRows(prisma, 'fuel_audit_logs', () =>
    prisma.fuelAuditLog.deleteMany({}),
  );
  await clearAppendOnlyRows(prisma, 'vehicle_audit_logs', () =>
    prisma.vehicleAuditLog.deleteMany({}),
  );
  await prisma.fuelAnomalyAttachment.deleteMany({});
  await prisma.fuelReceiptAttachment.deleteMany({});
  await prisma.fuelAnomaly.deleteMany({});
  await prisma.vrmsRepairReferralEventReceipt.deleteMany({});
  await prisma.vmmsRepairReferral.deleteMany({});
  await prisma.vrmsRetirementDecisionOutbox.deleteMany({});
  await prisma.vrmsRetirementRequest.deleteMany({});
  await prisma.vrmsRepairOdometerReview.deleteMany({});
  await prisma.vrmsRepairEventReceipt.deleteMany({});
  await prisma.vrmsRepairIntegrationState.deleteMany({});
  await prisma.vrmsRepeatRepairAlert.deleteMany({});
  await prisma.bmsVehicleAvailabilityEvent.deleteMany({});
  await prisma.bmsFleetChangeEvent.deleteMany({});
  await prisma.fuelImportDraft.deleteMany({});
  await prisma.vehicleMaintenanceDefault.deleteMany({});
  await prisma.maintenanceSchedule.deleteMany({});
  await prisma.fuelFillUp.deleteMany({});
  await prisma.fuelStation.deleteMany({});
  await prisma.vehicle.deleteMany({});
  await prisma.garage.deleteMany({});
  await prisma.checklistItem.deleteMany({});
  await prisma.checklistTemplate.deleteMany({});
  await prisma.outsourcedProvider.deleteMany({});
  await prisma.mechanic.deleteMany({});
  await prisma.fuelAnomalySetting.deleteMany({});
  await prisma.maintenanceCostingSetting.deleteMany({});
  await prisma.vmmsPerson.deleteMany({});
  await prisma.directorySyncState.deleteMany({});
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
  console.log('Resetting VMMS data and seeding demo fixtures...');
  await prisma.$transaction(
    async (tx) => {
      await cleanDatabase(tx);
      await seedGarages(tx);
      await seedUsers(tx); // copies suite people; creates no local accounts
      await seedVehicles(tx);
      await seedVmms(tx);
      await seedRelationalDemoData(tx);
    },
    { maxWait: 30_000, timeout: 120_000 },
  );
  console.log('VMMS database reset and demo fixtures seeded successfully.');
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
