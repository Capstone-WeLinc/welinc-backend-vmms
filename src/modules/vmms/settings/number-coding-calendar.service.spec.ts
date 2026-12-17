import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma.service';
import { CreateNumberCodingExceptionDto } from './number-coding-calendar.dto';
import {
  NumberCodingCalendarActor,
  NumberCodingCalendarService,
} from './number-coding-calendar.service';

const creator: NumberCodingCalendarActor = {
  sub: '10000000-0000-4000-8000-000000000001',
  name: 'Policy Author',
  email: 'author@example.test',
  roles: [{ system: 'VMMS', role: 'ADMIN' }],
};
const reviewer: NumberCodingCalendarActor = {
  sub: '10000000-0000-4000-8000-000000000002',
  name: 'Policy Reviewer',
  email: 'reviewer@example.test',
  roles: [{ system: 'VMMS', role: 'ADMIN' }],
};
const input: CreateNumberCodingExceptionDto = {
  serviceDate: '2027-03-25',
  label: 'Maundy Thursday suspension',
  scope: 'ALL_ROUTES',
  suspendFrom: undefined,
  suspendUntil: undefined,
  authority: 'Presidential Communications Office',
  authorityReference: 'Proclamation No. 1427',
  sourceUrl: 'https://pco.gov.ph/official-notice',
};

function exception(status: 'DRAFT' | 'PUBLISHED' | 'REVOKED' = 'DRAFT') {
  const date = new Date('2027-03-25T00:00:00.000Z');
  const timestamp = new Date('2026-12-17T00:00:00.000Z');
  return {
    id: '20000000-0000-4000-8000-000000000001',
    serviceDate: date,
    label: input.label,
    scope: 'ALL_ROUTES' as const,
    suspendFrom: null,
    suspendUntil: null,
    authority: input.authority,
    authorityReference: input.authorityReference,
    sourceUrl: input.sourceUrl,
    status,
    createdById: creator.sub,
    createdByName: creator.name,
    updatedById: creator.sub,
    updatedByName: creator.name,
    publishedById: status === 'PUBLISHED' ? reviewer.sub : null,
    publishedByName: status === 'PUBLISHED' ? reviewer.name : null,
    reviewNote:
      status === 'PUBLISHED' ? 'Verified against the official notice.' : null,
    publishedAt: status === 'PUBLISHED' ? timestamp : null,
    revokedById: status === 'REVOKED' ? reviewer.sub : null,
    revokedByName: status === 'REVOKED' ? reviewer.name : null,
    revokeReason:
      status === 'REVOKED'
        ? 'A newer official notice replaced this entry.'
        : null,
    revokedAt: status === 'REVOKED' ? timestamp : null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function arrange() {
  const current = exception();
  const tx = {
    numberCodingException: {
      create: jest.fn().mockResolvedValue(current),
      findUnique: jest.fn().mockResolvedValue(current),
      findUniqueOrThrow: jest.fn().mockResolvedValue(current),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    numberCodingCalendarAudit: { create: jest.fn().mockResolvedValue({}) },
    numberCodingCalendarState: {
      update: jest.fn().mockResolvedValue({ revision: 1 }),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: unknown) => unknown) =>
      callback(tx),
    ),
  };
  const service = new NumberCodingCalendarService(
    prisma as unknown as PrismaService,
  );
  return { service, prisma, tx, current };
}

describe('NumberCodingCalendarService', () => {
  it('requires a VMMS Admin even when invoked outside the controller', async () => {
    const { service, tx } = arrange();
    await expect(
      service.createDraft(input, { ...creator, roles: [] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.numberCodingException.create).not.toHaveBeenCalled();
  });

  it('creates only a draft and records its source in the append-only audit', async () => {
    const { service, tx } = arrange();
    await service.createDraft(input, creator);
    expect(tx.numberCodingException.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        serviceDate: new Date('2027-03-25T00:00:00.000Z'),
        sourceUrl: input.sourceUrl,
        createdById: creator.sub,
      }),
    });
    expect(tx.numberCodingCalendarAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'CREATED',
          actorId: creator.sub,
        }),
      }),
    );
  });

  it('prevents the last editor from publishing their own draft', async () => {
    const { service } = arrange();
    await expect(
      service.publish(
        exception().id,
        'Verified against official source.',
        creator,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires a different Admin, publishes atomically, and advances the revision', async () => {
    const { service, tx } = arrange();
    await service.publish(
      exception().id,
      'Verified against official source.',
      reviewer,
    );
    expect(tx.numberCodingException.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'DRAFT',
          updatedById: creator.sub,
        }),
        data: expect.objectContaining({
          status: 'PUBLISHED',
          publishedById: reviewer.sub,
        }),
      }),
    );
    expect(tx.numberCodingCalendarState.update).toHaveBeenCalledWith({
      where: { id: 'default' },
      data: { revision: { increment: 1 } },
    });
    expect(tx.numberCodingCalendarAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'PUBLISHED',
          actorId: reviewer.sub,
        }),
      }),
    );
  });

  it('rejects an overlapping published exception', async () => {
    const { service, tx, current } = arrange();
    tx.numberCodingException.findMany.mockResolvedValue([
      {
        ...current,
        status: 'PUBLISHED',
        suspendFrom: '12:00',
        suspendUntil: '18:00',
      },
    ]);
    await expect(
      service.publish(
        exception().id,
        'Verified against official source.',
        reviewer,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.numberCodingCalendarState.update).not.toHaveBeenCalled();
  });

  it('revokes with an audit reason and advances the revision', async () => {
    const { service, tx } = arrange();
    tx.numberCodingException.findUnique.mockResolvedValue(
      exception('PUBLISHED'),
    );
    tx.numberCodingException.findUniqueOrThrow.mockResolvedValue(
      exception('REVOKED'),
    );
    await service.revoke(
      exception().id,
      'Replaced by a newer official notice.',
      reviewer,
    );
    expect(tx.numberCodingException.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'PUBLISHED' }),
        data: expect.objectContaining({
          status: 'REVOKED',
          revokedById: reviewer.sub,
          revokeReason: 'Replaced by a newer official notice.',
        }),
      }),
    );
    expect(tx.numberCodingCalendarAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'REVOKED',
          reason: 'Replaced by a newer official notice.',
        }),
      }),
    );
  });
});
