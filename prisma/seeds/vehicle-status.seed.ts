import { MaintenanceStatus, Prisma, VehicleStatus } from '@prisma/client';

/** Reconcile the seeded fleet status from the active work orders just written. */
export async function syncSeededVehicleStatuses(
  prisma: Prisma.TransactionClient,
  seededVehiclePlates: string[],
): Promise<void> {
  if (!seededVehiclePlates.length) return;

  const [vehicles, activeOrders] = await Promise.all([
    prisma.vehicle.findMany({
      where: {
        plateNumber: { in: seededVehiclePlates },
        isActive: true,
        deletedAt: null,
      },
      select: { id: true, plateNumber: true, status: true },
    }),
    prisma.maintenanceSchedule.findMany({
      where: {
        vehicleId: { in: seededVehiclePlates },
        deletedAt: null,
        OR: [
          { status: MaintenanceStatus.IN_PROGRESS },
          { status: MaintenanceStatus.DONE },
          {
            status: MaintenanceStatus.OVERDUE,
            workOrderProgress: {
              path: ['overdueFromStatus'],
              equals: MaintenanceStatus.IN_PROGRESS,
            },
          },
        ],
      },
      select: { vehicleId: true },
    }),
  ]);
  const activePlates = new Set(activeOrders.map(({ vehicleId }) => vehicleId));

  for (const vehicle of vehicles) {
    if (vehicle.status === VehicleStatus.UNDER_REPAIR) continue;
    const status = activePlates.has(vehicle.plateNumber)
      ? VehicleStatus.UNDER_MAINTENANCE
      : VehicleStatus.AVAILABLE;
    if (vehicle.status === status) continue;

    await prisma.vehicle.updateMany({
      where: {
        id: vehicle.id,
        deletedAt: null,
        status: { not: VehicleStatus.UNDER_REPAIR },
      },
      data: {
        status,
        availabilityVersion: { increment: 1 },
      },
    });
  }
}
