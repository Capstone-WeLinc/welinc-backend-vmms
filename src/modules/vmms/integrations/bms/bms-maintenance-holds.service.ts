import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import type { Env } from '../../../../config/env';
import {
  BMS_MAINTENANCE_WRITE_TOKENS,
  BMS_SCHEDULE_READ_TOKENS,
  ServiceTokenClient,
} from '../../../../auth/verify';
import { PrismaService } from '../../../../shared/prisma.service';

const REQUEST_TIMEOUT_MS = 5_000;
const CLAIM_LEASE_MS = 15_000;
const RETRY_BASE_SECONDS = 30;
const RETRY_MAX_SECONDS = 60 * 60;
const MAX_RETRY_AGE_MS = 24 * 60 * 60 * 1000;

type BmsConflict = {
  bookingNumber: string | null;
  jobOrderNumber: string | null;
  serviceDate: string;
  dispatchTime: string | null;
  status: string;
};

type HoldResponse = {
  holdId: string;
  expiresAt?: string;
  conflicts?: BmsConflict[];
  duplicate?: boolean;
};

type BmsErrorBody = {
  code?: string;
  message?: string;
  conflicts?: BmsConflict[];
};

class BmsResponseError extends Error {
  constructor(
    readonly status: number,
    readonly body: BmsErrorBody | null,
  ) {
    super(`BMS answered with status ${status}.`);
    this.name = 'BmsResponseError';
  }
}

@Injectable()
export class BmsMaintenanceHoldsService {
  private readonly logger = new Logger(BmsMaintenanceHoldsService.name);
  private readonly gatewayUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
    @Inject(BMS_SCHEDULE_READ_TOKENS)
    private readonly scheduleTokens: ServiceTokenClient,
    @Inject(BMS_MAINTENANCE_WRITE_TOKENS)
    private readonly maintenanceTokens: ServiceTokenClient,
  ) {
    this.gatewayUrl = config
      .get('SUITE_GATEWAY_INTERNAL_URL', { infer: true })
      .replace(/\/+$/, '');
  }

  async preview(vehicleId: string, startDate: string, endDate: string) {
    const days = this.validateWindow(startDate, endDate);
    const [schedule, dateCheck] = await Promise.all([
      this.scheduleTokens.withToken((token) =>
        this.request<BmsScheduleResponse>(
          `/bms/integrations/vmms/vehicles/${encodeURIComponent(vehicleId)}/schedule?days=31`,
          token,
        ),
      ),
      this.scheduleTokens.withToken((token) =>
        this.request<BmsDateCheckResponse>(
          `/bms/integrations/vmms/vehicles/${encodeURIComponent(vehicleId)}/maintenance-check?start=${encodeURIComponent(startDate)}&days=${days}`,
          token,
        ),
      ),
    ]);
    return { schedule, dateCheck, startDate, endDate };
  }

  async requestHold(
    input: {
      scheduleId: string;
      vehicleId: string;
      vehiclePlate: string;
      startDate: string;
      endDate: string;
    },
    requestId?: string,
  ) {
    this.validateWindow(input.startDate, input.endDate);
    const holdRequestId = requestId ?? randomUUID();
    const existing = await this.prisma.bmsMaintenanceHold.findUnique({
      where: { holdRequestId },
    });
    if (
      existing &&
      (existing.scheduleId !== input.scheduleId ||
        existing.vehicleId !== input.vehicleId ||
        existing.startDate.toISOString().slice(0, 10) !== input.startDate ||
        existing.endDate.toISOString().slice(0, 10) !== input.endDate)
    )
      throw new ConflictException(
        'The BMS hold request ID is already bound to different schedule dates.',
      );
    const hold =
      existing ??
      (await this.prisma.bmsMaintenanceHold.create({
        data: {
          holdRequestId,
          scheduleId: input.scheduleId,
          vehicleId: input.vehicleId,
          startDate: new Date(`${input.startDate}T00:00:00.000Z`),
          endDate: new Date(`${input.endDate}T00:00:00.000Z`),
          status: 'REQUESTED',
        },
      }));
    const body = {
      holdRequestId,
      vmmsVehicleId: input.vehicleId,
      vehiclePlate: input.vehiclePlate,
      maintenanceScheduleId: input.scheduleId,
      startDate: input.startDate,
      endDate: input.endDate,
    };
    try {
      const answer = await this.maintenanceTokens.withToken((token) =>
        this.request<HoldResponse>(
          '/bms/integrations/vmms/maintenance-holds',
          token,
          'POST',
          body,
        ),
      );
      if (!answer.holdId)
        throw new ServiceUnavailableException(
          'BMS returned no maintenance hold ID.',
        );
      const saved = await this.prisma.bmsMaintenanceHold.update({
        where: { id: hold.id },
        data: {
          holdId: answer.holdId,
          status: 'HELD',
          conflicts: answer.conflicts ?? [],
          conflictHash: this.conflictHash(answer.conflicts ?? []),
          lastErrorCode: null,
        },
      });
      return {
        hold: saved,
        conflicts: answer.conflicts ?? [],
        conflictHash: saved.conflictHash,
      };
    } catch (error) {
      const bmsError = error instanceof BmsResponseError ? error : null;
      await this.prisma.bmsMaintenanceHold.update({
        where: { id: hold.id },
        data: {
          status: bmsError?.status === 409 ? 'CONFLICTED' : 'FAILED',
          conflicts: bmsError?.body?.conflicts ?? [],
          conflictHash: this.conflictHash(bmsError?.body?.conflicts ?? []),
          lastErrorCode: this.errorCode(error),
        },
      });
      if (bmsError?.status === 409) {
        throw new ConflictException({
          code: bmsError.body?.code ?? 'BMS_MAINTENANCE_CONFLICT',
          message:
            'BMS could not reserve these dates. Review the conflicts and choose another date.',
          conflicts: bmsError.body?.conflicts ?? [],
        });
      }
      if (bmsError?.status === 400) {
        throw new ConflictException({
          code: bmsError.body?.code ?? 'BMS_MAINTENANCE_REQUEST_INVALID',
          message:
            bmsError.body?.message ??
            'BMS rejected the maintenance hold request.',
        });
      }
      if (error instanceof UnauthorizedException) throw error;
      throw new ServiceUnavailableException(
        'BMS maintenance holds are unavailable; the VMMS schedule was not saved.',
      );
    }
  }

  async releaseUnconfirmedHold(requestId: string) {
    const hold = await this.prisma.bmsMaintenanceHold.findUnique({
      where: { holdRequestId: requestId },
    });
    if (!hold || !hold.holdId) return { released: false };
    if (hold.status === 'CONFIRMED')
      throw new ConflictException(
        'A confirmed maintenance block must be cancelled through the schedule cancellation workflow.',
      );
    const event = await this.queueRelease(hold.id);
    return {
      released: false,
      queued: Boolean(event),
      holdRequestId: requestId,
    };
  }

  async queueConfirm(
    tx: Prisma.TransactionClient,
    holdId: string,
    schedule: { id: string; workOrderNumber: string },
  ) {
    await this.supersedeUnresolvedAcquisitions(tx, schedule.id);
    const hold = await tx.bmsMaintenanceHold.findFirst({ where: { holdId } });
    if (!hold)
      throw new Error('Cannot queue BMS confirmation for an unknown hold.');
    return this.queueEvent(tx, {
      scheduleId: schedule.id,
      holdId: hold.id,
      eventType: 'CONFIRM_HOLD',
      payload: {
        holdId,
        workOrderNumber: schedule.workOrderNumber,
        maintenanceScheduleId: schedule.id,
      },
    });
  }

  async queueAcquireHold(
    tx: Prisma.TransactionClient,
    input: {
      scheduleId: string;
      vehicleId: string;
      vehiclePlate: string;
      startDate: string;
      endDate: string;
      requestId: string;
      workOrderNumber: string;
    },
  ) {
    await this.supersedeUnresolvedAcquisitions(tx, input.scheduleId);
    const hold = await tx.bmsMaintenanceHold.upsert({
      where: { holdRequestId: input.requestId },
      create: {
        holdRequestId: input.requestId,
        scheduleId: input.scheduleId,
        vehicleId: input.vehicleId,
        startDate: new Date(`${input.startDate}T00:00:00.000Z`),
        endDate: new Date(`${input.endDate}T00:00:00.000Z`),
        status: 'NEEDS_REVIEW',
        lastErrorCode: 'bms_unavailable',
      },
      update: {},
    });
    const eventId = randomUUID();
    const eventVersion = await this.nextEventVersion(tx, input.scheduleId);
    return tx.bmsMaintenanceEvent.create({
      data: {
        eventId,
        scheduleId: input.scheduleId,
        holdId: hold.id,
        eventVersion,
        eventType: 'ACQUIRE_HOLD',
        payload: {
          holdRequestId: input.requestId,
          vmmsVehicleId: input.vehicleId,
          vehiclePlate: input.vehiclePlate,
          maintenanceScheduleId: input.scheduleId,
          startDate: input.startDate,
          endDate: input.endDate,
          workOrderNumber: input.workOrderNumber,
        },
      },
    });
  }

  async queueRelease(holdRecordId: string) {
    return this.prisma.$transaction(async (tx) => {
      const hold = await tx.bmsMaintenanceHold.findUnique({
        where: { id: holdRecordId },
      });
      if (!hold || !hold.holdId || hold.status === 'RELEASED') return null;
      return this.queueEvent(tx, {
        scheduleId: hold.scheduleId,
        holdId: hold.id,
        eventType: 'RELEASE_HOLD',
        payload: { holdId: hold.holdId },
      });
    });
  }

  async queueCancellation(
    tx: Prisma.TransactionClient,
    input: {
      scheduleId: string;
      vmmsVehicleId: string;
      workOrderNumber: string;
    },
  ) {
    await this.supersedeUnresolvedAcquisitions(tx, input.scheduleId);
    const eventId = randomUUID();
    const eventVersion = await this.nextEventVersion(tx, input.scheduleId);
    const occurredAt = new Date();
    return tx.bmsMaintenanceEvent.create({
      data: {
        eventId,
        scheduleId: input.scheduleId,
        eventVersion,
        eventType: 'CANCELLED',
        payload: {
          eventId,
          eventVersion,
          eventType: 'CANCELLED',
          vmmsVehicleId: input.vmmsVehicleId,
          maintenanceScheduleId: input.scheduleId,
          workOrderNumber: input.workOrderNumber,
          occurredAt: occurredAt.toISOString(),
        },
      },
    });
  }

  async listIssues() {
    const events = await this.prisma.bmsMaintenanceEvent.findMany({
      where: {
        OR: [
          { status: { in: ['FAILED', 'NEEDS_REVIEW'] } },
          { eventType: 'ACQUIRE_HOLD', status: 'PENDING' },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { eventVersion: 'asc' }],
      take: 100,
      include: { hold: true },
    });
    const scheduleIds = [...new Set(events.map((event) => event.scheduleId))];
    const schedules = await this.prisma.maintenanceSchedule.findMany({
      where: { id: { in: scheduleIds } },
      select: { id: true, workOrderNumber: true, title: true, vehicleId: true },
    });
    const byId = new Map(schedules.map((schedule) => [schedule.id, schedule]));
    return events.map((event) => ({
      ...event,
      schedule: byId.get(event.scheduleId) ?? null,
    }));
  }

  async retryEvent(eventId: string) {
    const result = await this.prisma.bmsMaintenanceEvent.updateMany({
      where: { eventId, status: 'FAILED' },
      data: {
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(),
        lastErrorCode: null,
      },
    });
    if (result.count !== 1)
      throw new ConflictException(
        'Only a failed BMS maintenance event can be retried.',
      );
    return { eventId, status: 'PENDING' };
  }

  async confirmRecoveredConflicts(eventId: string) {
    return this.prisma.$transaction(async (tx) => {
      const event = await tx.bmsMaintenanceEvent.findUnique({
        where: { eventId },
      });
      if (
        !event ||
        !['CONFIRM_HOLD', 'ACQUIRE_HOLD'].includes(event.eventType) ||
        event.status !== 'NEEDS_REVIEW' ||
        event.lastErrorCode !== 'conflicts_after_hold_expiry' ||
        !event.holdId
      ) {
        throw new ConflictException(
          'This event is not awaiting confirmation of newly conflicting bookings.',
        );
      }
      await tx.bmsMaintenanceHold.update({
        where: { id: event.holdId },
        data: { status: 'HELD', lastErrorCode: null },
      });
      await tx.bmsMaintenanceEvent.update({
        where: { id: event.id },
        data: {
          status: 'PENDING',
          attempts: 0,
          nextAttemptAt: new Date(),
          lastErrorCode: null,
        },
      });
      return { eventId, status: 'PENDING' };
    });
  }

  @Cron('*/1 * * * *', { waitForCompletion: true })
  async deliverPending() {
    try {
      const now = new Date();
      const events = await this.prisma.bmsMaintenanceEvent.findMany({
        where: { status: 'PENDING', nextAttemptAt: { lte: now } },
        orderBy: [{ scheduleId: 'asc' }, { eventVersion: 'asc' }],
        take: 100,
      });
      const blockedSchedules = new Set<string>();
      for (const event of events) {
        if (blockedSchedules.has(event.scheduleId)) continue;
        if (!(await this.claim(event.id, event.scheduleId, now))) {
          blockedSchedules.add(event.scheduleId);
          continue;
        }
        try {
          await this.send(event);
          await this.markSent(event);
        } catch (error) {
          if (
            ['CONFIRM_HOLD', 'ACQUIRE_HOLD'].includes(event.eventType) &&
            error instanceof BmsResponseError &&
            error.status === 410
          ) {
            const recovered = await this.recoverExpiredHold(event);
            if (recovered) continue;
            blockedSchedules.add(event.scheduleId);
            continue;
          }
          await this.recordFailure(event, error);
          blockedSchedules.add(event.scheduleId);
        }
      }
    } catch (error) {
      this.logger.error(
        'BMS maintenance outbox processing failed.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async request<T>(
    path: string,
    token: string,
    method = 'GET',
    body?: unknown,
  ): Promise<T> {
    const response = await fetch(`${this.gatewayUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 401) throw new UnauthorizedException();
    if (response.status < 200 || response.status >= 300) {
      const responseBody = (await response
        .json()
        .catch(() => null)) as BmsErrorBody | null;
      throw new BmsResponseError(response.status, responseBody);
    }
    return response.json() as Promise<T>;
  }

  private async queueEvent(
    tx: Prisma.TransactionClient,
    input: {
      scheduleId: string;
      holdId: string;
      eventType: 'CONFIRM_HOLD' | 'RELEASE_HOLD';
      payload: Record<string, unknown>;
    },
  ) {
    const eventVersion = await this.nextEventVersion(tx, input.scheduleId);
    const eventId = randomUUID();
    return tx.bmsMaintenanceEvent.create({
      data: {
        eventId,
        scheduleId: input.scheduleId,
        holdId: input.holdId,
        eventVersion,
        eventType: input.eventType,
        payload: input.payload as Prisma.InputJsonObject,
      },
    });
  }

  private async supersedeUnresolvedAcquisitions(
    tx: Prisma.TransactionClient,
    scheduleId: string,
  ) {
    await tx.bmsMaintenanceEvent.updateMany({
      where: {
        scheduleId,
        eventType: 'ACQUIRE_HOLD',
        status: { in: ['PENDING', 'FAILED', 'NEEDS_REVIEW'] },
      },
      data: {
        status: 'SUPERSEDED',
        lastErrorCode: 'superseded_by_schedule_change',
      },
    });
  }

  private async nextEventVersion(
    tx: Prisma.TransactionClient,
    scheduleId: string,
  ) {
    const latest = await tx.bmsMaintenanceEvent.findFirst({
      where: { scheduleId },
      orderBy: { eventVersion: 'desc' },
      select: { eventVersion: true },
    });
    return (latest?.eventVersion ?? 0) + 1;
  }

  private async claim(id: string, scheduleId: string, now: Date) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`bms-maintenance:${scheduleId}`}, 0))`;
      const previous = await tx.bmsMaintenanceEvent.findFirst({
        where: {
          scheduleId,
          eventVersion: {
            lt:
              (
                await tx.bmsMaintenanceEvent.findUnique({
                  where: { id },
                  select: { eventVersion: true },
                })
              )?.eventVersion ?? 0,
          },
          status: { notIn: ['SENT', 'SUPERSEDED'] },
        },
        select: { id: true },
      });
      if (previous) return false;
      const result = await tx.bmsMaintenanceEvent.updateMany({
        where: { id, status: 'PENDING', nextAttemptAt: { lte: now } },
        data: {
          attempts: { increment: 1 },
          lastAttemptAt: now,
          nextAttemptAt: new Date(now.getTime() + CLAIM_LEASE_MS),
        },
      });
      return result.count === 1;
    });
  }

  private async send(event: { eventType: string; payload: Prisma.JsonValue }) {
    const payload = event.payload as Record<string, unknown>;
    if (event.eventType === 'CANCELLED') {
      return this.maintenanceTokens.withToken((token) =>
        this.request(
          '/bms/integrations/vmms/maintenance-events',
          token,
          'POST',
          payload,
        ),
      );
    }
    if (event.eventType === 'ACQUIRE_HOLD') {
      const acquired = await this.requestHold(
        {
          scheduleId: String(payload.maintenanceScheduleId),
          vehicleId: String(payload.vmmsVehicleId),
          vehiclePlate: String(payload.vehiclePlate),
          startDate: String(payload.startDate),
          endDate: String(payload.endDate),
        },
        String(payload.holdRequestId),
      );
      await this.maintenanceTokens.withToken((token) =>
        this.request(
          `/bms/integrations/vmms/maintenance-holds/${encodeURIComponent(acquired.hold.holdId!)}/confirm`,
          token,
          'POST',
          {
            workOrderNumber: payload.workOrderNumber,
            maintenanceScheduleId: payload.maintenanceScheduleId,
          },
        ),
      );
      return;
    }
    const holdId = typeof payload.holdId === 'string' ? payload.holdId : '';
    const suffix = event.eventType === 'CONFIRM_HOLD' ? 'confirm' : 'release';
    const body =
      event.eventType === 'CONFIRM_HOLD'
        ? {
            workOrderNumber: payload.workOrderNumber,
            maintenanceScheduleId: payload.maintenanceScheduleId,
          }
        : undefined;
    return this.maintenanceTokens.withToken((token) =>
      this.request(
        `/bms/integrations/vmms/maintenance-holds/${encodeURIComponent(holdId)}/${suffix}`,
        token,
        'POST',
        body,
      ),
    );
  }

  private async markSent(event: {
    id: string;
    eventType: string;
    holdId: string | null;
  }) {
    await this.prisma.$transaction(async (tx) => {
      await tx.bmsMaintenanceEvent.updateMany({
        where: { id: event.id, status: 'PENDING' },
        data: { status: 'SENT', sentAt: new Date(), lastErrorCode: null },
      });
      if (event.holdId && ['CONFIRM_HOLD', 'ACQUIRE_HOLD'].includes(event.eventType)) {
        await tx.bmsMaintenanceHold.updateMany({
          where: { id: event.holdId },
          data: {
            status: 'CONFIRMED',
            confirmedAt: new Date(),
            lastErrorCode: null,
          },
        });
      } else if (event.holdId && event.eventType === 'RELEASE_HOLD') {
        await tx.bmsMaintenanceHold.updateMany({
          where: { id: event.holdId },
          data: {
            status: 'RELEASED',
            releasedAt: new Date(),
            lastErrorCode: null,
          },
        });
      } else if (event.eventType === 'CANCELLED') {
        const full = await tx.bmsMaintenanceEvent.findUnique({
          where: { id: event.id },
          select: { scheduleId: true },
        });
        if (full)
          await tx.bmsMaintenanceHold.updateMany({
            where: { scheduleId: full.scheduleId, status: 'CONFIRMED' },
            data: { status: 'RELEASED', releasedAt: new Date() },
          });
      }
    });
  }

  private async recoverExpiredHold(event: {
    id: string;
    eventId: string;
    scheduleId: string;
    holdId: string | null;
    payload: Prisma.JsonValue;
  }) {
    if (!event.holdId) {
      await this.markNeedsReview(event.id, null, 'hold_not_found');
      return false;
    }
    const oldHold = await this.prisma.bmsMaintenanceHold.findUnique({
      where: { id: event.holdId },
    });
    if (!oldHold) {
      await this.markNeedsReview(event.id, null, 'hold_not_found');
      return false;
    }
    try {
      const vehicle = await this.prisma.vehicle.findUniqueOrThrow({
        where: { id: oldHold.vehicleId },
        select: { id: true, plateNumber: true },
      });
      const { hold, conflicts } = await this.requestHold(
        {
          scheduleId: oldHold.scheduleId,
          vehicleId: vehicle.id,
          vehiclePlate: vehicle.plateNumber,
          startDate: oldHold.startDate.toISOString().slice(0, 10),
          endDate: oldHold.endDate.toISOString().slice(0, 10),
        },
        event.eventId,
      );
      await this.prisma.$transaction(async (tx) => {
        const payload = event.payload as Record<string, unknown>;
        const queued = await this.queueEvent(tx, {
          scheduleId: event.scheduleId,
          holdId: hold.id,
          eventType: 'CONFIRM_HOLD',
          payload: { ...payload, holdId: hold.holdId },
        });
        await tx.bmsMaintenanceEvent.update({
          where: { id: event.id },
          data: { status: 'SUPERSEDED', lastErrorCode: null },
        });
        await tx.bmsMaintenanceHold.update({
          where: { id: oldHold.id },
          data: { status: 'EXPIRED' },
        });
        if (conflicts.length)
          this.logger.warn(
            `BMS hold ${hold.holdId} was reacquired with ${conflicts.length} conflicting trip(s); confirmation is queued so BMS can reschedule them around maintenance.`,
          );
        return queued;
      });
      return true;
    } catch (error) {
      const conflicts =
        error instanceof ConflictException
          ? (error.getResponse() as { conflicts?: BmsConflict[] }).conflicts
          : undefined;
      await this.markNeedsReview(
        event.id,
        oldHold.id,
        error instanceof BmsResponseError
          ? this.errorCode(error)
          : 'hold_reacquisition_conflict',
        conflicts,
      );
      return false;
    }
  }

  private async markNeedsReview(
    eventId: string,
    holdRecordId: string | null,
    errorCode: string,
    conflicts?: BmsConflict[],
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.bmsMaintenanceEvent.updateMany({
        where: { id: eventId },
        data: { status: 'NEEDS_REVIEW', lastErrorCode: errorCode },
      });
      if (holdRecordId)
        await tx.bmsMaintenanceHold.updateMany({
          where: { id: holdRecordId },
          data: {
            status: 'NEEDS_REVIEW',
            lastErrorCode: errorCode,
            ...(conflicts ? { conflicts: conflicts } : {}),
          },
        });
    });
  }

  private async recordFailure(
    event: {
      id: string;
      createdAt: Date;
      eventType: string;
      holdId: string | null;
    },
    error: unknown,
  ) {
    const rejectedAcquisition =
      event.eventType === 'ACQUIRE_HOLD' && error instanceof ConflictException;
    const response =
      rejectedAcquisition && error instanceof ConflictException
        ? error.getResponse()
        : null;
    const rejectionCode =
      response && typeof response === 'object' && 'code' in response &&
      typeof response.code === 'string'
        ? response.code
        : 'bms_hold_rejected';
    const code = rejectedAcquisition ? rejectionCode : this.errorCode(error);
    const responseStatus =
      error instanceof BmsResponseError ? error.status : null;
    const permanentClientError =
      responseStatus !== null &&
      responseStatus >= 400 &&
      responseStatus < 500 &&
      ![401, 403, 408, 429].includes(responseStatus);
    const status = rejectedAcquisition
      ? 'NEEDS_REVIEW'
      : permanentClientError ||
      Date.now() - event.createdAt.getTime() >= MAX_RETRY_AGE_MS
        ? 'FAILED'
        : 'PENDING';
    const attempt = await this.prisma.bmsMaintenanceEvent.findUnique({
      where: { id: event.id },
      select: { attempts: true },
    });
    const delay = Math.min(
      RETRY_BASE_SECONDS * 2 ** Math.min((attempt?.attempts ?? 1) - 1, 10),
      RETRY_MAX_SECONDS,
    );
    await this.prisma.bmsMaintenanceEvent.updateMany({
      where: { id: event.id, status: 'PENDING' },
      data: {
        status,
        lastErrorCode: code,
        nextAttemptAt: new Date(Date.now() + delay * 1000),
      },
    });
    if (rejectedAcquisition && event.holdId) {
      await this.prisma.bmsMaintenanceHold.updateMany({
        where: { id: event.holdId },
        data: { status: 'NEEDS_REVIEW', lastErrorCode: code },
      });
    }
    if (status === 'FAILED')
      this.logger.error(
        `BMS maintenance event ${event.id} failed after 24 hours (${code}).`,
      );
    else if (status === 'PENDING')
      this.logger.warn(
        `BMS maintenance event ${event.id} failed (${code}); retrying in ${delay}s.`,
      );
    else
      this.logger.warn(
        `BMS maintenance event ${event.id} needs review (${code}); the VMMS schedule remains saved.`,
      );
  }

  private validateWindow(startDate: string, endDate: string) {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);
    if (
      !datePattern.test(startDate) ||
      !datePattern.test(endDate) ||
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start.toISOString().slice(0, 10) !== startDate ||
      end.toISOString().slice(0, 10) !== endDate
    ) {
      throw new ConflictException(
        'Maintenance dates must be valid YYYY-MM-DD dates.',
      );
    }
    const days = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
    if (days < 1 || days > 14)
      throw new ConflictException(
        'BMS maintenance holds must cover 1 to 14 inclusive calendar days.',
      );
    return days;
  }

  private errorCode(error: unknown) {
    if (error instanceof BmsResponseError) return `http_${error.status}`;
    if (error instanceof UnauthorizedException) return 'auth_denied';
    const name = (error as { name?: unknown } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
    return 'network_error';
  }

  private conflictHash(conflicts: BmsConflict[]) {
    return createHash('sha256').update(JSON.stringify(conflicts)).digest('hex');
  }
}

type BmsScheduleResponse = { items: Array<Record<string, unknown>> };
type BmsDateCheckResponse = { conflict: boolean; conflicts: BmsConflict[] };
