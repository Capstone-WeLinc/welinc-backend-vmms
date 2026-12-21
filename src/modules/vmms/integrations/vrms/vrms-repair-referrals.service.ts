import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isUUID } from 'class-validator';
import {
  MaintenanceSchedule,
  Prisma,
  VmmsRepairReferralSource,
  VmmsRepairReferralStatus,
} from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import type { Env } from '../../../../config/env';
import {
  ServiceTokenClient,
  VRMS_REFERRAL_TOKENS,
} from '../../../../auth/verify';
import { PrismaService } from '../../../../shared/prisma.service';
import {
  findingDetails,
  referralPhotos,
  text,
  type ReferralPhoto,
  type WorkOrderBeforeRepair,
} from './vrms-referral-details';

const REQUEST_TIMEOUT_MS = 5_000;
const CLAIM_LEASE_MS = 15_000;
const RETRY_BASE_SECONDS = 30;
const RETRY_MAX_SECONDS = 60 * 60;

type InspectionReferralPayload = {
  referralId: string;
  vmmsVehicleId: string;
  vehiclePlate: string;
  maintenanceScheduleId: string;
  workOrderNumber: string;
  odometerReading: number;
  findings: Array<
    {
      checklistItemId: string;
      label: string;
      note: string;
    } & ReturnType<typeof findingDetails>
  >;
  chiefMechanicRemarks: string | null;
  photos?: ReferralPhoto[];
  inspection?: Awaited<
    ReturnType<VrmsRepairReferralsService['inspectionDetails']>
  >['inspection'];
};

type FuelAnomalyReferralPayload = {
  referralId: string;
  source: 'FUEL_ANOMALY';
  fuelTransactionId: string;
  vmmsVehicleId: string;
  vehiclePlate: string;
  odometerReading: number;
  findings: Array<{
    checklistItemId: string;
    label: string;
    note: string;
  }>;
  chiefMechanicRemarks: null;
  fuel: {
    entryDate: string;
    liters: number;
    stationName: string;
    efficiencyKmPerL: number;
    rollingAverageKmPerL: number;
    thresholdPercent: number | null;
    filledBy: string | null;
  };
};

type ReferralPayload = InspectionReferralPayload | FuelAnomalyReferralPayload;

class ReferralResponseError extends Error {
  constructor(readonly status: number) {
    super(`VRMS answered with status ${status}.`);
    this.name = 'ReferralResponseError';
  }
}

@Injectable()
export class VrmsRepairReferralsService {
  private readonly logger = new Logger(VrmsRepairReferralsService.name);
  private readonly gatewayUrl: string;
  private readonly maxAgeMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
    @Inject(VRMS_REFERRAL_TOKENS)
    private readonly tokens: ServiceTokenClient,
  ) {
    this.gatewayUrl = config
      .get('SUITE_GATEWAY_INTERNAL_URL', { infer: true })
      .replace(/\/+$/, '');
    this.maxAgeMs =
      config.get('VMMS_REPAIR_REFERRAL_MAX_AGE_HOURS', { infer: true }) *
      60 *
      60 *
      1000;
  }

  async createFromWorkOrder(
    tx: Prisma.TransactionClient,
    schedule: MaintenanceSchedule,
    progress: Record<string, unknown>,
    before?: WorkOrderBeforeRepair,
  ): Promise<{ id: string; created: boolean }> {
    const previous = await tx.vmmsRepairReferral.findFirst({
      where: {
        maintenanceScheduleId: schedule.id,
        status: {
          in: [
            VmmsRepairReferralStatus.QUEUED,
            VmmsRepairReferralStatus.SENT,
            VmmsRepairReferralStatus.FAILED,
            VmmsRepairReferralStatus.ACCEPTED,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (previous) return { id: previous.id, created: false };

    const vehicle = await tx.vehicle.findFirst({
      where: {
        plateNumber: schedule.vehicleId,
        isActive: true,
        deletedAt: null,
      },
      select: { id: true, plateNumber: true, odometer: true },
    });
    if (!vehicle) {
      throw new NotFoundException('The assigned truck could not be found.');
    }

    const rawInspectionItems: unknown = progress.inspectionItems;
    const inspectionItems: unknown[] = Array.isArray(rawInspectionItems)
      ? rawInspectionItems
      : [];
    const findings = inspectionItems
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' &&
          item !== null &&
          !Array.isArray(item) &&
          'status' in item &&
          item.status === 'fail',
      )
      .map((item) => ({
        checklistItemId: typeof item.id === 'string' ? item.id : '',
        label: typeof item.label === 'string' ? item.label : '',
        note: typeof item.note === 'string' ? item.note : '',
      }));
    if (!findings.length) {
      throw new HttpException(
        'Mark at least one inspection item as failed before referring the work order.',
        400,
      );
    }

    const serviceOdometer = progress.serviceOdometerReading;
    const odometerReading =
      typeof serviceOdometer === 'number' &&
      Number.isSafeInteger(serviceOdometer) &&
      serviceOdometer >= 0
        ? serviceOdometer
        : vehicle.odometer;
    const id = randomUUID();
    const payload: ReferralPayload = {
      referralId: id,
      vmmsVehicleId: vehicle.id,
      vehiclePlate: vehicle.plateNumber,
      maintenanceScheduleId: schedule.id,
      workOrderNumber: schedule.workOrderNumber,
      odometerReading,
      findings,
      chiefMechanicRemarks:
        typeof progress.inspectorRemarks === 'string'
          ? progress.inspectorRemarks.trim()
          : '',
    };
    if (before) {
      const { inspection, checklistItems } = await this.inspectionDetails(
        tx,
        schedule,
        before,
      );
      payload.findings = findings.map((finding) => ({
        ...finding,
        ...findingDetails(
          finding.checklistItemId,
          before,
          checklistItems.get(finding.checklistItemId),
        ),
      }));
      const photos = referralPhotos(
        schedule.id,
        findings.map((finding) => finding.checklistItemId),
        before,
      );
      if (photos.length) payload.photos = photos;
      payload.inspection = inspection;
    }

    await tx.vmmsRepairReferral.create({
      data: {
        id,
        vehicleId: vehicle.id,
        source: VmmsRepairReferralSource.INSPECTION,
        maintenanceScheduleId: schedule.id,
        workOrderNumber: schedule.workOrderNumber,
        status: VmmsRepairReferralStatus.QUEUED,
        requestPayload: payload,
      },
    });
    return { id, created: true };
  }

  private async inspectionDetails(
    tx: Prisma.TransactionClient,
    schedule: MaintenanceSchedule,
    before: WorkOrderBeforeRepair,
  ) {
    const template = schedule.checklistTemplateId
      ? await tx.checklistTemplate.findUnique({
          where: { id: schedule.checklistTemplateId },
          select: {
            type: true,
            version: true,
            items: {
              select: {
                id: true,
                expectedResult: true,
                measurementLabel: true,
                measurementUnit: true,
                measurementMinimum: true,
                measurementMaximum: true,
              },
            },
          },
        })
      : null;
    return {
      checklistItems: new Map(
        (template?.items ?? []).map((item) => [item.id, item]),
      ),
      inspection: {
        scheduleTitle: text(schedule.title, 100) ?? '',
        checklistType: text(template?.type, 100),
        checklistVersion: template?.version ?? null,
        priority: schedule.priority ?? null,
        mechanicName: text(schedule.assignedMechanic, 100),
        chiefMechanicName: text(schedule.chiefMechanic, 100),
        outsourcedProvider:
          schedule.accountType === 'IN_HOUSE'
            ? null
            : text(schedule.outsourcedProvider, 150),
        garageId:
          schedule.garageId && isUUID(schedule.garageId)
            ? schedule.garageId
            : null,
        inspectedAt: before.inspectedAt,
        mechanicRemarks: text(before.maintenanceRemarks, 4000),
      },
    };
  }

  async createFromFuelAnomaly(
    anomalyId: string,
  ): Promise<{ id: string; created: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const anomaly = await tx.fuelAnomaly.findUnique({
        where: { id: anomalyId },
        include: {
          fillUp: {
            include: {
              vehicle: {
                select: {
                  id: true,
                  plateNumber: true,
                  odometer: true,
                  isActive: true,
                  deletedAt: true,
                },
              },
            },
          },
        },
      });
      if (!anomaly) {
        throw new NotFoundException('Open fuel anomaly not found.');
      }
      if (!anomaly.fillUp) {
        throw new ConflictException(
          'The fuel anomaly has no source transaction.',
        );
      }
      const vehicle = anomaly.fillUp.vehicle;

      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${`fuel-referral:${anomaly.fillUp.id}`}, 0))
      `;
      const previous = await tx.vmmsRepairReferral.findUnique({
        where: { fuelTransactionId: anomaly.fillUp.id },
        select: { id: true },
      });
      if (previous) return { id: previous.id, created: false };

      if (anomaly.status !== 'OPEN') {
        throw new NotFoundException('Open fuel anomaly not found.');
      }
      if (anomaly.fillUp.isVoided) {
        throw new ConflictException(
          'A voided fuel transaction cannot be referred for repair.',
        );
      }
      if (!vehicle.isActive || vehicle.deletedAt) {
        throw new ConflictException(
          'Only an active vehicle can be referred for repair.',
        );
      }

      const fillUpOdometer = anomaly.fillUp.odometer;
      const odometerReading =
        Number.isSafeInteger(fillUpOdometer) && fillUpOdometer >= 0
          ? fillUpOdometer
          : vehicle.odometer;
      const id = randomUUID();
      const efficiency = Number(anomaly.efficiency);
      const rollingAverage = Number(anomaly.rollingAverage);
      const payload: FuelAnomalyReferralPayload = {
        referralId: id,
        source: 'FUEL_ANOMALY',
        fuelTransactionId: anomaly.fillUp.id,
        vmmsVehicleId: vehicle.id,
        vehiclePlate: vehicle.plateNumber,
        odometerReading,
        findings: [
          {
            checklistItemId: anomaly.id,
            label: 'Fuel efficiency anomaly',
            note: [
              `Recorded efficiency ${efficiency} km/L versus rolling average ${rollingAverage} km/L.`,
              anomaly.note?.trim() ?? '',
            ]
              .filter(Boolean)
              .join(' ')
              .slice(0, 2000),
          },
        ],
        chiefMechanicRemarks: null,
        fuel: {
          entryDate: anomaly.fillUp.entryDate.toISOString().slice(0, 10),
          liters: Number(anomaly.fillUp.liters),
          stationName: text(anomaly.fillUp.stationNameSnapshot, 100) ?? '',
          efficiencyKmPerL: efficiency,
          rollingAverageKmPerL: rollingAverage,
          thresholdPercent:
            anomaly.thresholdPercent == null
              ? null
              : Number(anomaly.thresholdPercent),
          filledBy: text(anomaly.fillUp.filledBy, 100),
        },
      };

      await tx.vmmsRepairReferral.create({
        data: {
          id,
          vehicleId: vehicle.id,
          source: VmmsRepairReferralSource.FUEL_ANOMALY,
          fuelTransactionId: anomaly.fillUp.id,
          status: VmmsRepairReferralStatus.QUEUED,
          requestPayload: payload,
        },
      });
      await tx.workflowHistoryEvent.create({
        data: {
          subjectType: 'FUEL_ANOMALY',
          subjectId: anomaly.id,
          eventType: 'REPAIR_REFERRAL_CREATED',
          source: 'VMMS',
          fromStatus: anomaly.status,
          toStatus: anomaly.status,
          details: { referralId: id, vehiclePlate: vehicle.plateNumber },
        },
      });
      return { id, created: true };
    });
  }

  async retryFailed(id: string) {
    const referral = await this.prisma.vmmsRepairReferral.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!referral) throw new NotFoundException('Repair referral not found.');
    if (referral.status !== VmmsRepairReferralStatus.FAILED) {
      throw new HttpException(
        'Only failed repair referrals can be retried.',
        409,
      );
    }
    await this.prisma.vmmsRepairReferral.updateMany({
      where: { id, status: VmmsRepairReferralStatus.FAILED },
      data: {
        status: VmmsRepairReferralStatus.QUEUED,
        attemptWindowStartedAt: new Date(),
        nextAttemptAt: new Date(),
        attempts: 0,
        failedAt: null,
        lastErrorCode: null,
        manualRetryCount: { increment: 1 },
      },
    });
    await this.deliverOne(id);
    return this.getReferral(id);
  }

  async getLatestForSchedule(maintenanceScheduleId: string) {
    return this.prisma.vmmsRepairReferral.findFirst({
      where: { maintenanceScheduleId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        repairTicketId: true,
        repairTicketNumber: true,
        repairStatus: true,
        outsideShopName: true,
        outcomeReason: true,
        lastErrorCode: true,
        createdAt: true,
      },
    });
  }

  @Cron('*/1 * * * *', { waitForCompletion: true })
  async deliverPending(): Promise<void> {
    try {
      const now = new Date();
      const due = await this.prisma.vmmsRepairReferral.findMany({
        where: {
          status: VmmsRepairReferralStatus.QUEUED,
          nextAttemptAt: { lte: now },
        },
        orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
        take: 100,
        select: { id: true },
      });
      for (const referral of due) {
        await this.deliverOne(referral.id);
      }
    } catch (error) {
      this.logger.error(
        'VRMS repair-referral delivery queue failed.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async deliverOne(id: string): Promise<void> {
    const referral = await this.prisma.vmmsRepairReferral.findUnique({
      where: { id },
      select: {
        id: true,
        requestPayload: true,
        status: true,
        attempts: true,
        attemptWindowStartedAt: true,
        nextAttemptAt: true,
      },
    });
    if (
      !referral ||
      referral.status !== VmmsRepairReferralStatus.QUEUED ||
      !referral.nextAttemptAt ||
      referral.nextAttemptAt > new Date()
    ) {
      return;
    }
    const now = new Date();
    if (!(await this.claim(id, now))) return;
    if (
      now.getTime() - referral.attemptWindowStartedAt.getTime() >=
      this.maxAgeMs
    ) {
      await this.markFailed(id, 'retry_window_expired');
      return;
    }

    try {
      await this.send(referral.id, referral.requestPayload);
      await this.prisma.vmmsRepairReferral.updateMany({
        where: { id, status: VmmsRepairReferralStatus.QUEUED },
        data: {
          status: VmmsRepairReferralStatus.SENT,
          deliveredAt: new Date(),
          nextAttemptAt: null,
          lastErrorCode: null,
        },
      });
    } catch (error) {
      const errorCode = this.errorCode(error);
      if (!this.isRetryable(error)) {
        await this.markFailed(id, errorCode);
      } else {
        const age = Date.now() - referral.attemptWindowStartedAt.getTime();
        if (age >= this.maxAgeMs) {
          await this.markFailed(id, 'retry_window_expired');
          return;
        }
        const attempt = referral.attempts + 1;
        const delay = Math.min(
          RETRY_BASE_SECONDS * 2 ** Math.min(attempt - 1, 10),
          RETRY_MAX_SECONDS,
        );
        await this.prisma.vmmsRepairReferral.updateMany({
          where: { id, status: VmmsRepairReferralStatus.QUEUED },
          data: {
            nextAttemptAt: new Date(Date.now() + delay * 1000),
            lastErrorCode: errorCode,
          },
        });
        this.logger.warn(
          `VRMS referral ${id} delivery failed (${errorCode}); retrying in ${delay}s.`,
        );
      }
    }
  }

  private async claim(id: string, now: Date): Promise<boolean> {
    const result = await this.prisma.vmmsRepairReferral.updateMany({
      where: {
        id,
        status: VmmsRepairReferralStatus.QUEUED,
        nextAttemptAt: { lte: now },
      },
      data: {
        attempts: { increment: 1 },
        lastAttemptAt: now,
        nextAttemptAt: new Date(now.getTime() + CLAIM_LEASE_MS),
      },
    });
    return result.count === 1;
  }

  private async send(
    referralId: string,
    payload: Prisma.JsonValue,
  ): Promise<void> {
    await this.tokens.withToken(async (token) => {
      const response = await fetch(
        `${this.gatewayUrl}/vrms/integrations/vmms/repair-referrals`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': referralId,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      if (response.status === 401) {
        throw new HttpException('VRMS service rejected the token.', 401);
      }
      if (response.status !== 202) {
        throw new ReferralResponseError(response.status);
      }
    });
  }

  private async markFailed(id: string, errorCode: string): Promise<void> {
    await this.prisma.vmmsRepairReferral.updateMany({
      where: {
        id,
        status: VmmsRepairReferralStatus.QUEUED,
      },
      data: {
        status: VmmsRepairReferralStatus.FAILED,
        failedAt: new Date(),
        nextAttemptAt: null,
        lastErrorCode: errorCode,
      },
    });
  }

  private async getReferral(id: string) {
    const referral = await this.getLatestReferralById(id);
    if (!referral) throw new NotFoundException('Repair referral not found.');
    return referral;
  }

  private getLatestReferralById(id: string) {
    return this.prisma.vmmsRepairReferral.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        repairTicketId: true,
        repairTicketNumber: true,
        repairStatus: true,
        outsideShopName: true,
        outcomeReason: true,
        lastErrorCode: true,
        createdAt: true,
      },
    });
  }

  private errorCode(error: unknown): string {
    if (error instanceof ReferralResponseError) return `http_${error.status}`;
    if (error instanceof HttpException) return `http_${error.getStatus()}`;
    const name = (error as { name?: unknown } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
    return 'network_error';
  }

  private isRetryable(error: unknown): boolean {
    if (error instanceof ReferralResponseError) {
      return (
        error.status === 401 ||
        error.status === 403 ||
        error.status === 408 ||
        error.status === 429 ||
        error.status >= 500
      );
    }
    if (error instanceof HttpException) {
      const status = error.getStatus();
      return (
        status === 401 ||
        status === 403 ||
        status === 408 ||
        status === 429 ||
        status >= 500
      );
    }
    return true;
  }
}
