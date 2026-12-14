import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MaintenanceApprovalStatus,
  MaintenanceCostThresholdPeriod,
  MaintenanceStatus,
  Prisma,
} from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../../../shared/prisma.service';

export type MaintenanceCostingActor = { sub: string; email: string };
type MaintenanceCostingExportFormat = 'PDF' | 'XLSX' | 'XLS' | 'CSV';
type MaintenanceCostingExportView = 'COSTING' | 'MAINTENANCE_REPORT';
type ThresholdPeriod = MaintenanceCostThresholdPeriod;
const DEFAULT_THRESHOLD_PERIOD = MaintenanceCostThresholdPeriod.MONTHLY;

type CostSchedule = {
  id: string;
  workOrderNumber: string;
  vehicleId: string;
  title: string;
  assignedMechanic: string;
  completedAt: Date | null;
  partsCost: Prisma.Decimal | null;
  laborCost: Prisma.Decimal | null;
  totalCost: Prisma.Decimal | null;
  workOrderProgress: Prisma.JsonValue | null;
};

type CostRecord = {
  id: string;
  workOrderNumber: string;
  title: string;
  type: string;
  completedAt: Date;
  mechanicName: string;
  partsCost: number | null;
  laborCost: number | null;
  totalCost: number;
};

type DecimalLike = { toNumber(): number };

function isDecimalLike(value: unknown): value is DecimalLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'toNumber' in value &&
    typeof (value as { toNumber?: unknown }).toNumber === 'function'
  );
}

function decimalNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (value instanceof Prisma.Decimal || isDecimalLike(value)) {
    const parsed = value.toNumber();
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function executionPartsCost(progress: Prisma.JsonValue | null): number {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress))
    return 0;
  const data = progress as Record<string, Prisma.JsonValue>;
  const execution = data.execution;
  if (execution && typeof execution === 'object' && !Array.isArray(execution)) {
    const items = (execution as Record<string, Prisma.JsonValue>).items;
    if (Array.isArray(items)) {
      const legacy = items.reduce<number>((sum, item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item))
          return sum;
        const record = item as Record<string, Prisma.JsonValue>;
        const quantity = decimalNumber(record.quantity) ?? 1;
        const unitPrice = decimalNumber(record.partsCost) ?? 0;
        return quantity > 0 ? sum + quantity * unitPrice : sum;
      }, 0);
      if (legacy > 0) return legacy;
    }
  }
  const partDetails = data.partDetails;
  if (
    !partDetails ||
    typeof partDetails !== 'object' ||
    Array.isArray(partDetails)
  )
    return 0;
  return Object.values(
    partDetails as Record<string, Prisma.JsonValue>,
  ).reduce<number>((sum, detail) => {
    if (!detail || typeof detail !== 'object' || Array.isArray(detail))
      return sum;
    const part = detail as Record<string, Prisma.JsonValue>;
    if (typeof part.partsUsed !== 'string' || !part.partsUsed.trim())
      return sum;
    const quantity = decimalNumber(part.quantity) ?? 1;
    const unitPrice = decimalNumber(part.materialCost) ?? 0;
    return quantity > 0 ? sum + quantity * unitPrice : sum;
  }, 0);
}

function scheduleCost(schedule: CostSchedule) {
  const parts = decimalNumber(schedule.partsCost);
  const labor = decimalNumber(schedule.laborCost);
  const storedTotal = decimalNumber(schedule.totalCost);
  const legacyParts = executionPartsCost(schedule.workOrderProgress);
  const partsCost = parts ?? (legacyParts > 0 ? legacyParts : null);
  const derivedTotal =
    partsCost != null || labor != null ? (partsCost ?? 0) + (labor ?? 0) : null;
  const totalCost = derivedTotal ?? storedTotal ?? legacyParts;
  return {
    partsCost,
    laborCost: labor,
    totalCost: Math.round(Math.max(0, totalCost) * 100) / 100,
  };
}

function manilaDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return { year: read('year'), month: read('month'), day: read('day') };
}

function dateKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function defaultPeriod(now: Date) {
  const { year, month } = manilaDateParts(now);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: dateKey(year, month, 1), to: dateKey(year, month, lastDay) };
}

function parseDateOnly(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(`${field} must use YYYY-MM-DD format.`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const normalized = dateKey(year, month, day);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (normalized !== value || utcDate.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException(`${field} must be a valid calendar date.`);
  }
  return new Date(`${value}T00:00:00+08:00`);
}

function nextDate(dateOnly: string) {
  const [year, month, day] = dateOnly.split('-').map(Number);
  return dateKey(
    ...(() => {
      const date = new Date(Date.UTC(year, month - 1, day + 1));
      return [
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
      ] as const;
    })(),
  );
}

function manilaMonthKey(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return year && month ? `${year}-${month}` : '';
}

function monthOffset(monthKey: string, offset: number) {
  const [year, month] = monthKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function manilaYearKey(date: Date) {
  return String(manilaDateParts(date).year);
}

function yearOffset(yearKey: string, offset: number) {
  return String(Number(yearKey) + offset);
}

function thresholdBucketKey(period: ThresholdPeriod, date: Date) {
  return period === MaintenanceCostThresholdPeriod.ANNUAL
    ? manilaYearKey(date)
    : manilaMonthKey(date);
}

function thresholdBucketOffset(
  period: ThresholdPeriod,
  bucketKey: string,
  offset: number,
) {
  return period === MaintenanceCostThresholdPeriod.ANNUAL
    ? yearOffset(bucketKey, offset)
    : monthOffset(bucketKey, offset);
}

function thresholdBucketKeysInRange(
  period: ThresholdPeriod,
  from: Date,
  to: Date,
) {
  const keys: string[] = [];
  const lastKey = thresholdBucketKey(period, to);
  let currentKey = thresholdBucketKey(period, from);
  while (currentKey <= lastKey) {
    keys.push(currentKey);
    currentKey = thresholdBucketOffset(period, currentKey, 1);
  }
  return keys;
}

function manilaTimestamp(date: Date) {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date);
}

function manilaDateString(date: Date) {
  const { year, month, day } = manilaDateParts(date);
  return dateKey(year, month, day);
}

@Injectable()
export class MaintenanceCostingService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboard(
    fromInput?: string,
    toInput?: string,
    now = new Date(),
    allTime = false,
  ) {
    if (allTime && (fromInput || toInput)) {
      throw new BadRequestException(
        'The all-time period cannot be combined with from or to dates.',
      );
    }
    if (!allTime && Boolean(fromInput) !== Boolean(toInput)) {
      throw new BadRequestException(
        'Provide both from and to dates, or neither.',
      );
    }
    const today = manilaDateString(now);
    const period = allTime
      ? { from: today, to: today }
      : fromInput && toInput
        ? { from: fromInput, to: toInput }
        : defaultPeriod(now);
    const from = allTime ? undefined : parseDateOnly(period.from, 'from');
    const toExclusive = parseDateOnly(nextDate(period.to), 'to');
    const toInclusive = parseDateOnly(period.to, 'to');
    if (from && from.getTime() > toInclusive.getTime()) {
      throw new BadRequestException('from must be on or before to.');
    }

    const [vehicles, setting] = await Promise.all([
      this.prisma.vehicle.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          plateNumber: true,
          make: true,
          model: true,
          isActive: true,
          garage: { select: { name: true } },
          maintenanceCostingThreshold: {
            select: { threshold: true, thresholdPeriod: true, updatedAt: true },
          },
        },
        orderBy: { plateNumber: 'asc' },
      }),
      this.prisma.maintenanceCostingSetting.findUnique({
        where: { id: 'default' },
      }),
    ]);

    const threshold =
      setting?.threshold == null ? null : decimalNumber(setting.threshold);
    const thresholdPeriod =
      setting?.thresholdPeriod ?? DEFAULT_THRESHOLD_PERIOD;
    const hasAnnualThreshold =
      (threshold != null &&
        thresholdPeriod === MaintenanceCostThresholdPeriod.ANNUAL) ||
      vehicles.some(
        (vehicle) =>
          decimalNumber(vehicle.maintenanceCostingThreshold?.threshold) !=
            null &&
          vehicle.maintenanceCostingThreshold?.thresholdPeriod ===
            MaintenanceCostThresholdPeriod.ANNUAL,
      );

    const historyStarts: Date[] = [];
    let scheduleQueryToExclusive = toExclusive;
    if (from) {
      historyStarts.push(
        parseDateOnly(`${monthOffset(manilaMonthKey(from), -2)}-01`, 'from'),
        parseDateOnly(`${manilaMonthKey(from)}-01`, 'from'),
      );
      const monthAfterEnd = parseDateOnly(
        `${monthOffset(manilaMonthKey(toInclusive), 1)}-01`,
        'to',
      );
      scheduleQueryToExclusive = monthAfterEnd;
      if (hasAnnualThreshold) {
        const endYear = manilaYearKey(toInclusive);
        historyStarts.push(
          parseDateOnly(`${manilaYearKey(from)}-01-01`, 'from'),
          parseDateOnly(`${yearOffset(endYear, -2)}-01-01`, 'from'),
        );
        const yearAfterEnd = parseDateOnly(
          `${yearOffset(endYear, 1)}-01-01`,
          'to',
        );
        if (yearAfterEnd > scheduleQueryToExclusive) {
          scheduleQueryToExclusive = yearAfterEnd;
        }
      }
    }
    const historyFrom = historyStarts.reduce<Date | undefined>(
      (earliest, candidate) =>
        !earliest || candidate < earliest ? candidate : earliest,
      undefined,
    );
    const schedules = await this.prisma.maintenanceSchedule.findMany({
      where: {
        deletedAt: null,
        status: MaintenanceStatus.COMPLETED,
        approvalStatus: MaintenanceApprovalStatus.VERIFIED,
        completedAt: {
          ...(historyFrom ? { gte: historyFrom } : {}),
          lt: scheduleQueryToExclusive,
        },
      },
      select: {
        id: true,
        workOrderNumber: true,
        vehicleId: true,
        title: true,
        assignedMechanic: true,
        completedAt: true,
        partsCost: true,
        laborCost: true,
        totalCost: true,
        workOrderProgress: true,
      },
      orderBy: { completedAt: 'desc' },
    });

    const vehicleByPlate = new Map(
      vehicles.map((vehicle) => [vehicle.plateNumber, vehicle]),
    );
    const totals = new Map<string, number>();
    const monthlyTotals = new Map<string, Map<string, number>>();
    const annualTotals = new Map<string, Map<string, number>>();
    const recordsByVehicle = new Map<string, CostRecord[]>();
    let earliestCompletion: Date | undefined;
    for (const schedule of schedules as CostSchedule[]) {
      const vehicle = vehicleByPlate.get(schedule.vehicleId);
      if (!vehicle || !schedule.completedAt) continue;
      const cost = scheduleCost(schedule);
      if (!earliestCompletion || schedule.completedAt < earliestCompletion) {
        earliestCompletion = schedule.completedAt;
      }

      const month = manilaMonthKey(schedule.completedAt);
      const byMonth =
        monthlyTotals.get(vehicle.id) ?? new Map<string, number>();
      byMonth.set(month, (byMonth.get(month) ?? 0) + cost.totalCost);
      monthlyTotals.set(vehicle.id, byMonth);

      const year = manilaYearKey(schedule.completedAt);
      const byYear = annualTotals.get(vehicle.id) ?? new Map<string, number>();
      byYear.set(year, (byYear.get(year) ?? 0) + cost.totalCost);
      annualTotals.set(vehicle.id, byYear);

      if (
        (allTime || (from && schedule.completedAt >= from)) &&
        schedule.completedAt < toExclusive
      ) {
        const currentTotal = totals.get(vehicle.id) ?? 0;
        totals.set(vehicle.id, currentTotal + cost.totalCost);
        const rows = recordsByVehicle.get(vehicle.id) ?? [];
        rows.push({
          id: schedule.id,
          workOrderNumber: schedule.workOrderNumber,
          title: schedule.title,
          type: schedule.title,
          completedAt: schedule.completedAt,
          mechanicName: schedule.assignedMechanic,
          ...cost,
        });
        recordsByVehicle.set(vehicle.id, rows);
      }
    }

    const truckCosts = vehicles.map((vehicle) => {
      const totalCost = Math.round((totals.get(vehicle.id) ?? 0) * 100) / 100;
      const months = monthlyTotals.get(vehicle.id) ?? new Map<string, number>();
      const years = annualTotals.get(vehicle.id) ?? new Map<string, number>();
      const overrideThreshold = decimalNumber(
        vehicle.maintenanceCostingThreshold?.threshold,
      );
      const overrideThresholdPeriod =
        overrideThreshold == null
          ? null
          : (vehicle.maintenanceCostingThreshold?.thresholdPeriod ??
            DEFAULT_THRESHOLD_PERIOD);
      const effectiveThreshold = overrideThreshold ?? threshold;
      const effectiveThresholdPeriod =
        overrideThreshold != null
          ? (overrideThresholdPeriod ?? DEFAULT_THRESHOLD_PERIOD)
          : thresholdPeriod;
      const thresholdSource =
        overrideThreshold != null
          ? 'VEHICLE_OVERRIDE'
          : threshold != null
            ? 'FLEET_DEFAULT'
            : 'UNCONFIGURED';
      const periodTotals =
        effectiveThresholdPeriod === MaintenanceCostThresholdPeriod.ANNUAL
          ? years
          : months;
      const selectedBucketKeys = allTime
        ? [...periodTotals.keys()]
        : thresholdBucketKeysInRange(
            effectiveThresholdPeriod,
            from ?? toInclusive,
            toInclusive,
          );
      const lastBucket = thresholdBucketKey(
        effectiveThresholdPeriod,
        toInclusive,
      );
      const recurringHighCost =
        effectiveThreshold != null &&
        [0, 1, 2].every(
          (offset) =>
            (periodTotals.get(
              thresholdBucketOffset(
                effectiveThresholdPeriod,
                lastBucket,
                -offset,
              ),
            ) ?? 0) > effectiveThreshold,
        );
      return {
        vehicleId: vehicle.id,
        plateNumber: vehicle.plateNumber,
        make: vehicle.make,
        model: vehicle.model,
        garageName: vehicle.garage?.name ?? null,
        isActive: vehicle.isActive,
        totalCost,
        overrideThreshold,
        overrideThresholdPeriod,
        effectiveThreshold,
        effectiveThresholdPeriod,
        thresholdSource,
        flagged:
          effectiveThreshold != null &&
          selectedBucketKeys.some(
            (key) => (periodTotals.get(key) ?? 0) > effectiveThreshold,
          ),
        recurringHighCost,
        records: recordsByVehicle.get(vehicle.id) ?? [],
      };
    });

    const totalMaintenanceCosts =
      Math.round(
        truckCosts.reduce((sum, truck) => sum + truck.totalCost, 0) * 100,
      ) / 100;
    const totalActiveTrucks = vehicles.filter(
      (vehicle) => vehicle.isActive,
    ).length;
    const trucksWithCosts = truckCosts.filter(
      (truck) => truck.records.length > 0,
    );
    const mostCostlyTruck =
      truckCosts
        .filter((truck) => truck.records.length > 0)
        .sort((left, right) => right.totalCost - left.totalCost)[0] ?? null;
    const effectivePeriod = allTime
      ? {
          from: earliestCompletion
            ? manilaDateString(earliestCompletion)
            : today,
          to: period.to,
        }
      : period;

    return {
      period: effectivePeriod,
      threshold,
      thresholdPeriod,
      totalMaintenanceCosts,
      mostCostlyTruck: mostCostlyTruck
        ? {
            vehicleId: mostCostlyTruck.vehicleId,
            plateNumber: mostCostlyTruck.plateNumber,
            totalCost: mostCostlyTruck.totalCost,
          }
        : null,
      averageCostPerTruck: totalActiveTrucks
        ? Math.round((totalMaintenanceCosts / totalActiveTrucks) * 100) / 100
        : 0,
      totalActiveTrucks,
      trucksWithCosts: trucksWithCosts.length,
      trucks: truckCosts,
    };
  }

  async updateThreshold(
    value: number,
    actor: MaintenanceCostingActor,
    period?: ThresholdPeriod,
  ) {
    if (
      !Number.isFinite(value) ||
      value <= 0 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 1e-8
    ) {
      throw new BadRequestException(
        'Threshold must be a positive amount with at most two decimal places.',
      );
    }
    const threshold = new Prisma.Decimal(value.toFixed(2));
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.maintenanceCostingSetting.findUnique({
        where: { id: 'default' },
      });
      const thresholdPeriod =
        period ?? previous?.thresholdPeriod ?? DEFAULT_THRESHOLD_PERIOD;
      const saved = await tx.maintenanceCostingSetting.upsert({
        where: { id: 'default' },
        create: {
          id: 'default',
          threshold,
          thresholdPeriod,
          updatedById: actor.sub,
          updatedByEmail: actor.email,
        },
        update: {
          threshold,
          thresholdPeriod,
          updatedById: actor.sub,
          updatedByEmail: actor.email,
        },
      });
      await tx.maintenanceCostingThresholdAudit.create({
        data: {
          actorId: actor.sub,
          actorEmail: actor.email,
          previousThreshold: previous?.threshold ?? null,
          newThreshold: threshold,
          previousThresholdPeriod: previous?.thresholdPeriod ?? null,
          newThresholdPeriod: saved.thresholdPeriod,
        },
      });
      return {
        threshold: decimalNumber(saved.threshold) ?? Number(value.toFixed(2)),
        period: saved.thresholdPeriod,
        updatedAt: saved.updatedAt,
      };
    });
  }

  async getThresholdSettings() {
    const [setting, vehicles] = await Promise.all([
      this.prisma.maintenanceCostingSetting.findUnique({
        where: { id: 'default' },
        select: { threshold: true, thresholdPeriod: true, updatedAt: true },
      }),
      this.prisma.vehicle.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          plateNumber: true,
          make: true,
          model: true,
          isActive: true,
          maintenanceCostingThreshold: {
            select: { threshold: true, thresholdPeriod: true, updatedAt: true },
          },
        },
        orderBy: { plateNumber: 'asc' },
      }),
    ]);
    const fleetThreshold = decimalNumber(setting?.threshold);
    const fleetThresholdPeriod =
      setting?.thresholdPeriod ?? DEFAULT_THRESHOLD_PERIOD;

    return {
      fleetThreshold,
      fleetThresholdPeriod,
      fleetUpdatedAt: setting?.updatedAt ?? null,
      vehicles: vehicles.map((vehicle) => {
        const overrideThreshold = decimalNumber(
          vehicle.maintenanceCostingThreshold?.threshold,
        );
        const overrideThresholdPeriod =
          overrideThreshold == null
            ? null
            : (vehicle.maintenanceCostingThreshold?.thresholdPeriod ??
              DEFAULT_THRESHOLD_PERIOD);
        const effectiveThreshold = overrideThreshold ?? fleetThreshold;
        const effectiveThresholdPeriod =
          overrideThreshold != null
            ? (overrideThresholdPeriod ?? DEFAULT_THRESHOLD_PERIOD)
            : fleetThresholdPeriod;
        return {
          vehicleId: vehicle.id,
          plateNumber: vehicle.plateNumber,
          make: vehicle.make,
          model: vehicle.model,
          isActive: vehicle.isActive,
          overrideThreshold,
          overrideThresholdPeriod,
          effectiveThreshold,
          effectiveThresholdPeriod,
          thresholdSource:
            overrideThreshold != null
              ? 'VEHICLE_OVERRIDE'
              : fleetThreshold != null
                ? 'FLEET_DEFAULT'
                : 'UNCONFIGURED',
          updatedAt: vehicle.maintenanceCostingThreshold?.updatedAt ?? null,
        };
      }),
    };
  }

  async setVehicleThreshold(
    vehicleId: string,
    value: number,
    actor: MaintenanceCostingActor,
    period?: ThresholdPeriod,
  ) {
    if (
      !Number.isFinite(value) ||
      value <= 0 ||
      value > 9999999999.99 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 1e-8
    ) {
      throw new BadRequestException(
        'Threshold must be a positive amount with at most two decimal places.',
      );
    }
    const threshold = new Prisma.Decimal(value.toFixed(2));
    return this.prisma.$transaction(async (tx) => {
      const vehicle = await tx.vehicle.findFirst({
        where: { id: vehicleId, deletedAt: null },
        select: { id: true, plateNumber: true },
      });
      if (!vehicle) throw new NotFoundException('Vehicle not found.');

      const previous = await tx.maintenanceCostingVehicleThreshold.findUnique({
        where: { vehicleId },
      });
      const thresholdPeriod =
        period ?? previous?.thresholdPeriod ?? DEFAULT_THRESHOLD_PERIOD;
      const saved = await tx.maintenanceCostingVehicleThreshold.upsert({
        where: { vehicleId },
        create: {
          vehicleId,
          threshold,
          thresholdPeriod,
          updatedById: actor.sub,
          updatedByEmail: actor.email,
        },
        update: {
          threshold,
          thresholdPeriod,
          updatedById: actor.sub,
          updatedByEmail: actor.email,
        },
      });
      await tx.maintenanceCostingVehicleThresholdAudit.create({
        data: {
          vehicleId,
          vehiclePlate: vehicle.plateNumber,
          action: 'SET',
          actorId: actor.sub,
          actorEmail: actor.email,
          previousThreshold: previous?.threshold ?? null,
          newThreshold: threshold,
          previousThresholdPeriod: previous?.thresholdPeriod ?? null,
          newThresholdPeriod: saved.thresholdPeriod,
        },
      });
      return {
        vehicleId,
        overrideThreshold:
          decimalNumber(saved.threshold) ?? Number(value.toFixed(2)),
        overrideThresholdPeriod: saved.thresholdPeriod,
        updatedAt: saved.updatedAt,
      };
    });
  }

  async clearVehicleThreshold(
    vehicleId: string,
    actor: MaintenanceCostingActor,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const vehicle = await tx.vehicle.findFirst({
        where: { id: vehicleId, deletedAt: null },
        select: { id: true, plateNumber: true },
      });
      if (!vehicle) throw new NotFoundException('Vehicle not found.');

      const previous = await tx.maintenanceCostingVehicleThreshold.findUnique({
        where: { vehicleId },
      });
      if (!previous) {
        return { vehicleId, overrideThreshold: null, cleared: false };
      }

      await tx.maintenanceCostingVehicleThreshold.delete({
        where: { vehicleId },
      });
      await tx.maintenanceCostingVehicleThresholdAudit.create({
        data: {
          vehicleId,
          vehiclePlate: vehicle.plateNumber,
          action: 'CLEAR',
          actorId: actor.sub,
          actorEmail: actor.email,
          previousThreshold: previous.threshold,
          newThreshold: null,
          previousThresholdPeriod: previous.thresholdPeriod,
          newThresholdPeriod: null,
        },
      });
      return { vehicleId, overrideThreshold: null, cleared: true };
    });
  }

  async exportXlsx(
    from: string,
    to: string,
    selectedTruckId: string | undefined,
    actor: MaintenanceCostingActor,
  ): Promise<Buffer> {
    const dashboard = await this.getDashboard(from, to);
    const trucks = this.scopeTrucks(dashboard.trucks, selectedTruckId);
    const generatedAt = new Date();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'WeLinc VMMS';
    workbook.created = generatedAt;

    const summary = workbook.addWorksheet('Cost Summary');
    summary.addRow(['Maintenance Costing Summary']);
    summary.addRow([
      'Period',
      dashboard.period.from,
      'to',
      dashboard.period.to,
    ]);
    summary.addRow(['Generated', manilaTimestamp(generatedAt)]);
    summary.addRow([
      'Garage attribution',
      'Current vehicle assignment; not historical at completion',
    ]);
    summary.addRow([]);
    summary.addRow([
      'Truck Plate',
      'Make',
      'Model',
      'Current Garage',
      'Completed Cost (PHP)',
      'Completed Records',
      'Effective Threshold (PHP)',
      'Effective Threshold Period',
      'Threshold Source',
      'High-Cost Flag',
      'Recurring High-Cost Candidate',
    ]);
    for (const truck of trucks) {
      summary.addRow([
        truck.plateNumber,
        truck.make ?? '',
        truck.model,
        truck.garageName ?? 'Unclassified',
        truck.totalCost,
        truck.records.length,
        truck.effectiveThreshold ?? '',
        truck.effectiveThresholdPeriod,
        truck.thresholdSource === 'VEHICLE_OVERRIDE'
          ? 'Vehicle override'
          : truck.thresholdSource === 'FLEET_DEFAULT'
            ? 'Fleet default'
            : 'Not configured',
        truck.flagged ? 'Yes' : 'No',
        truck.recurringHighCost ? 'Yes' : 'No',
      ]);
    }
    const summaryTotal =
      Math.round(
        trucks.reduce((sum, truck) => sum + truck.totalCost, 0) * 100,
      ) / 100;
    summary.addRow([]);
    summary.addRow([
      'Total',
      '',
      '',
      '',
      summaryTotal,
      trucks.reduce((sum, truck) => sum + truck.records.length, 0),
    ]);
    summary.getRow(6).font = { bold: true };
    summary.getColumn(5).numFmt = '"₱"#,##0.00';
    summary.getColumn(7).numFmt = '"₱"#,##0.00';
    summary.getColumn(5).width = 22;
    summary.columns.forEach((column) => {
      column.width = Math.max(column.width ?? 12, 16);
    });

    const details = workbook.addWorksheet('Completed Work');
    details.addRow(['Maintenance Costing — Completed Work']);
    details.addRow([
      'Period',
      dashboard.period.from,
      'to',
      dashboard.period.to,
    ]);
    details.addRow(['Generated', manilaTimestamp(generatedAt)]);
    details.addRow([
      'Garage attribution',
      'Current vehicle assignment; not historical at completion',
    ]);
    details.addRow([]);
    details.addRow([
      'Truck Plate',
      'Make',
      'Model',
      'Current Garage',
      'Work Order',
      'Completed Date',
      'Maintenance Type',
      'Mechanic',
      'Parts Cost (PHP)',
      'Labor Cost (PHP)',
      'Total Cost (PHP)',
    ]);
    for (const truck of trucks) {
      for (const record of truck.records) {
        details.addRow([
          truck.plateNumber,
          truck.make ?? '',
          truck.model,
          truck.garageName ?? 'Unclassified',
          record.workOrderNumber,
          record.completedAt ? manilaDateString(record.completedAt) : '',
          record.type?.trim() || 'Unclassified',
          record.mechanicName,
          record.partsCost ?? '',
          record.laborCost ?? '',
          record.totalCost,
        ]);
      }
    }
    details.getRow(6).font = { bold: true };
    details.getColumn(9).numFmt = '"₱"#,##0.00';
    details.getColumn(10).numFmt = '"₱"#,##0.00';
    details.getColumn(11).numFmt = '"₱"#,##0.00';
    details.columns.forEach((column) => {
      column.width = Math.max(column.width ?? 12, 16);
    });

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.recordExport(
      'XLSX',
      dashboard.period.from,
      dashboard.period.to,
      trucks.length === 1 && selectedTruckId ? trucks[0].vehicleId : undefined,
      actor,
      trucks.length === 1 && selectedTruckId
        ? trucks[0].plateNumber
        : undefined,
    );
    return buffer;
  }

  async auditPdfExport(
    fromInput: string,
    toInput: string,
    selectedTruckId: string | undefined,
    actor: MaintenanceCostingActor,
  ) {
    const dashboard = await this.getDashboard(fromInput, toInput);
    const trucks = this.scopeTrucks(dashboard.trucks, selectedTruckId);
    await this.recordExport(
      'PDF',
      dashboard.period.from,
      dashboard.period.to,
      trucks.length === 1 && selectedTruckId ? trucks[0].vehicleId : undefined,
      actor,
      trucks.length === 1 && selectedTruckId
        ? trucks[0].plateNumber
        : undefined,
    );
    return { recorded: true };
  }

  async auditMaintenanceReportExport(
    from: string,
    to: string,
    format: MaintenanceCostingExportFormat,
    actor: MaintenanceCostingActor,
  ) {
    const fromDate = parseDateOnly(from, 'from');
    const toDate = parseDateOnly(to, 'to');
    if (fromDate > toDate) {
      throw new BadRequestException('from must be on or before to.');
    }
    await this.recordExport(
      format,
      from,
      to,
      undefined,
      actor,
      undefined,
      'MAINTENANCE_REPORT',
      {
        dateBasis: 'completedAt',
        upcomingTableFiltersApplied: false,
      },
    );
    return { recorded: true };
  }

  private scopeTrucks<T extends { vehicleId: string }>(
    trucks: T[],
    selectedTruckId?: string,
  ): T[] {
    if (!selectedTruckId) return trucks;
    const truck = trucks.find((item) => item.vehicleId === selectedTruckId);
    if (!truck) {
      throw new BadRequestException('Selected truck is not available.');
    }
    return [truck];
  }

  private async recordExport(
    format: MaintenanceCostingExportFormat,
    from: string,
    to: string,
    selectedTruckId: string | undefined,
    actor: MaintenanceCostingActor,
    selectedTruckPlate?: string,
    view: MaintenanceCostingExportView = 'COSTING',
    filters?: Prisma.InputJsonValue,
  ) {
    await this.prisma.maintenanceCostingExportAudit.create({
      data: {
        actorId: actor.sub,
        actorEmail: actor.email,
        format,
        fromDate: parseDateOnly(from, 'from'),
        toDate: parseDateOnly(to, 'to'),
        selectedTruckId: selectedTruckId ?? null,
        selectedTruckPlate: selectedTruckPlate ?? null,
        reportView: view,
        filters,
      },
    });
  }
}
