import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  NumberCodingCalendarAuditAction,
  NumberCodingExceptionStatus,
  Prisma,
  type NumberCodingException,
} from '@prisma/client';
import { PrismaService } from '../../../shared/prisma.service';
import type {
  CreateNumberCodingExceptionDto,
  NumberCodingExceptionListQueryDto,
} from './number-coding-calendar.dto';

export type NumberCodingCalendarActor = {
  sub: string;
  name: string;
  email: string;
  roles: Array<{ system: string; role: string }>;
};

const CALENDAR_STATE_ID = 'default';

type CalendarTx = Prisma.TransactionClient;

@Injectable()
export class NumberCodingCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  private requireAdmin(actor: NumberCodingCalendarActor) {
    if (
      !actor.roles.some(
        (assignment) =>
          assignment.system === 'VMMS' && assignment.role === 'ADMIN',
      )
    ) {
      throw new ForbiddenException('Only VMMS Admin can manage this calendar.');
    }
  }

  private assertInput(input: CreateNumberCodingExceptionDto) {
    const parsed = new Date(`${input.serviceDate}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(input.serviceDate) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== input.serviceDate
    ) {
      throw new BadRequestException(
        'Service date must be a valid calendar date.',
      );
    }
    if (
      input.suspendFrom &&
      input.suspendUntil &&
      input.suspendFrom >= input.suspendUntil
    ) {
      throw new BadRequestException(
        'Suspension end must be later than its start on the service date.',
      );
    }
    let source: URL;
    try {
      source = new URL(input.sourceUrl);
    } catch {
      throw new BadRequestException('Source URL must be a valid HTTPS link.');
    }
    if (source.protocol !== 'https:' || source.username || source.password) {
      throw new BadRequestException('Source URL must be a valid HTTPS link.');
    }
    for (const field of [
      input.label,
      input.authority,
      input.authorityReference,
    ]) {
      if (!field.trim()) {
        throw new BadRequestException('Calendar details cannot be blank.');
      }
    }
  }

  private snapshot(exception: NumberCodingException): Prisma.InputJsonObject {
    return {
      id: exception.id,
      serviceDate: exception.serviceDate.toISOString().slice(0, 10),
      label: exception.label,
      scope: exception.scope,
      suspendFrom: exception.suspendFrom,
      suspendUntil: exception.suspendUntil,
      authority: exception.authority,
      authorityReference: exception.authorityReference,
      sourceUrl: exception.sourceUrl,
      status: exception.status,
      createdById: exception.createdById,
      createdByName: exception.createdByName,
      updatedById: exception.updatedById,
      updatedByName: exception.updatedByName,
      publishedById: exception.publishedById,
      publishedByName: exception.publishedByName,
      reviewNote: exception.reviewNote,
      publishedAt: exception.publishedAt?.toISOString() ?? null,
      revokedById: exception.revokedById,
      revokedByName: exception.revokedByName,
      revokeReason: exception.revokeReason,
      revokedAt: exception.revokedAt?.toISOString() ?? null,
      createdAt: exception.createdAt.toISOString(),
      updatedAt: exception.updatedAt.toISOString(),
    };
  }

  private async writeAudit(
    tx: CalendarTx,
    exception: NumberCodingException,
    action: NumberCodingCalendarAuditAction,
    actor: NumberCodingCalendarActor,
    reason?: string,
  ) {
    await tx.numberCodingCalendarAudit.create({
      data: {
        exceptionId: exception.id,
        action,
        actorId: actor.sub,
        actorName: actor.name,
        reason: reason?.trim() || null,
        snapshot: this.snapshot(exception),
      },
    });
  }

  async list(
    query: NumberCodingExceptionListQueryDto,
    actor: NumberCodingCalendarActor,
  ) {
    this.requireAdmin(actor);
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException(
        'Date range end must not precede its start.',
      );
    }
    const [state, exceptions] = await Promise.all([
      this.prisma.numberCodingCalendarState.findUnique({
        where: { id: CALENDAR_STATE_ID },
        select: { revision: true },
      }),
      this.prisma.numberCodingException.findMany({
        where: {
          ...(query.status ? { status: query.status } : {}),
          ...(query.from || query.to
            ? {
                serviceDate: {
                  ...(query.from
                    ? { gte: new Date(`${query.from}T00:00:00.000Z`) }
                    : {}),
                  ...(query.to
                    ? { lte: new Date(`${query.to}T00:00:00.000Z`) }
                    : {}),
                },
              }
            : {}),
        },
        include: { audits: { orderBy: { createdAt: 'asc' } } },
        orderBy: [{ serviceDate: 'desc' }, { createdAt: 'desc' }],
        take: 250,
      }),
    ]);
    return {
      policyVersion: `number-coding-v3-r${state?.revision ?? 0}`,
      calendarRevision: state?.revision ?? 0,
      exceptions,
    };
  }

  async createDraft(
    input: CreateNumberCodingExceptionDto,
    actor: NumberCodingCalendarActor,
  ) {
    this.requireAdmin(actor);
    this.assertInput(input);
    return this.prisma.$transaction(async (tx) => {
      const exception = await tx.numberCodingException.create({
        data: {
          serviceDate: new Date(`${input.serviceDate}T00:00:00.000Z`),
          label: input.label.trim(),
          scope: input.scope,
          suspendFrom: input.suspendFrom ?? null,
          suspendUntil: input.suspendUntil ?? null,
          authority: input.authority.trim(),
          authorityReference: input.authorityReference.trim(),
          sourceUrl: input.sourceUrl.trim(),
          createdById: actor.sub,
          createdByName: actor.name,
          updatedById: actor.sub,
          updatedByName: actor.name,
        },
      });
      await this.writeAudit(
        tx,
        exception,
        NumberCodingCalendarAuditAction.CREATED,
        actor,
      );
      return exception;
    });
  }

  async updateDraft(
    id: string,
    input: CreateNumberCodingExceptionDto,
    actor: NumberCodingCalendarActor,
  ) {
    this.requireAdmin(actor);
    this.assertInput(input);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.numberCodingException.findUnique({
        where: { id },
      });
      if (!existing) throw new NotFoundException('Calendar draft not found.');
      if (existing.status !== NumberCodingExceptionStatus.DRAFT) {
        throw new ConflictException(
          'Published calendar entries are immutable.',
        );
      }
      const changed = await tx.numberCodingException.updateMany({
        where: { id, status: NumberCodingExceptionStatus.DRAFT },
        data: {
          serviceDate: new Date(`${input.serviceDate}T00:00:00.000Z`),
          label: input.label.trim(),
          scope: input.scope,
          suspendFrom: input.suspendFrom ?? null,
          suspendUntil: input.suspendUntil ?? null,
          authority: input.authority.trim(),
          authorityReference: input.authorityReference.trim(),
          sourceUrl: input.sourceUrl.trim(),
          updatedById: actor.sub,
          updatedByName: actor.name,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          'This draft changed. Reload and try again.',
        );
      }
      const updated = await tx.numberCodingException.findUniqueOrThrow({
        where: { id },
      });
      await this.writeAudit(
        tx,
        updated,
        NumberCodingCalendarAuditAction.UPDATED,
        actor,
      );
      return updated;
    });
  }

  private interval(exception: {
    suspendFrom: string | null;
    suspendUntil: string | null;
  }): [number, number] {
    const toMinute = (time: string | null, fallback: number) =>
      time == null
        ? fallback
        : Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    return [
      toMinute(exception.suspendFrom, 0),
      toMinute(exception.suspendUntil, 1440),
    ];
  }

  private async assertNoActiveOverlap(
    tx: CalendarTx,
    draft: NumberCodingException,
  ) {
    const published = await tx.numberCodingException.findMany({
      where: {
        serviceDate: draft.serviceDate,
        status: NumberCodingExceptionStatus.PUBLISHED,
      },
      select: { id: true, suspendFrom: true, suspendUntil: true },
    });
    const [start, end] = this.interval(draft);
    const overlap = published.some((entry) => {
      const [otherStart, otherEnd] = this.interval(entry);
      return start < otherEnd && end > otherStart;
    });
    if (overlap) {
      throw new ConflictException(
        'Another published exception already overlaps this date and time. Revoke it before publishing a replacement.',
      );
    }
  }

  async publish(
    id: string,
    reviewNote: string,
    actor: NumberCodingCalendarActor,
  ) {
    this.requireAdmin(actor);
    const note = reviewNote.trim();
    if (note.length < 10) {
      throw new BadRequestException(
        'Review note must be at least 10 characters.',
      );
    }
    return this.prisma.$transaction(
      async (tx) => {
        const draft = await tx.numberCodingException.findUnique({
          where: { id },
        });
        if (!draft) throw new NotFoundException('Calendar draft not found.');
        if (draft.status !== NumberCodingExceptionStatus.DRAFT) {
          throw new ConflictException('Only a draft can be published.');
        }
        if (draft.updatedById === actor.sub) {
          throw new ForbiddenException(
            'A different VMMS Admin must review and publish this draft.',
          );
        }
        await this.assertNoActiveOverlap(tx, draft);
        const result = await tx.numberCodingException.updateMany({
          where: {
            id,
            status: NumberCodingExceptionStatus.DRAFT,
            updatedById: draft.updatedById,
          },
          data: {
            status: NumberCodingExceptionStatus.PUBLISHED,
            publishedById: actor.sub,
            publishedByName: actor.name,
            reviewNote: note,
            publishedAt: new Date(),
          },
        });
        if (result.count !== 1) {
          throw new ConflictException(
            'This draft changed. Reload and review it again.',
          );
        }
        const published = await tx.numberCodingException.findUniqueOrThrow({
          where: { id },
        });
        await this.writeAudit(
          tx,
          published,
          NumberCodingCalendarAuditAction.PUBLISHED,
          actor,
          note,
        );
        await tx.numberCodingCalendarState.update({
          where: { id: CALENDAR_STATE_ID },
          data: { revision: { increment: 1 } },
        });
        return published;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async revoke(id: string, reason: string, actor: NumberCodingCalendarActor) {
    this.requireAdmin(actor);
    const note = reason.trim();
    if (note.length < 10) {
      throw new BadRequestException(
        'Revocation reason must be at least 10 characters.',
      );
    }
    return this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.numberCodingException.findUnique({
          where: { id },
        });
        if (!existing) throw new NotFoundException('Calendar entry not found.');
        if (existing.status !== NumberCodingExceptionStatus.PUBLISHED) {
          throw new ConflictException('Only a published entry can be revoked.');
        }
        const result = await tx.numberCodingException.updateMany({
          where: { id, status: NumberCodingExceptionStatus.PUBLISHED },
          data: {
            status: NumberCodingExceptionStatus.REVOKED,
            revokedById: actor.sub,
            revokedByName: actor.name,
            revokeReason: note,
            revokedAt: new Date(),
          },
        });
        if (result.count !== 1) {
          throw new ConflictException(
            'This entry changed. Reload and try again.',
          );
        }
        const revoked = await tx.numberCodingException.findUniqueOrThrow({
          where: { id },
        });
        await this.writeAudit(
          tx,
          revoked,
          NumberCodingCalendarAuditAction.REVOKED,
          actor,
          note,
        );
        await tx.numberCodingCalendarState.update({
          where: { id: CALENDAR_STATE_ID },
          data: { revision: { increment: 1 } },
        });
        return revoked;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
