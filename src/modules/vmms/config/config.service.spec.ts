import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../../../shared/prisma.service';
import { VmmsConfigService } from './config.service';

describe('VmmsConfigService outsourced providers', () => {
  const provider = {
    id: 'provider-1',
    name: 'Northside Service',
    isActive: true,
  };
  const prisma = {
    outsourcedProvider: {
      findMany: jest.fn<(...args: any[]) => Promise<any>>(),
      findUnique: jest.fn<(...args: any[]) => Promise<any>>(),
      findFirst: jest.fn<(...args: any[]) => Promise<any>>(),
      create: jest.fn<(...args: any[]) => Promise<any>>(),
      update: jest.fn<(...args: any[]) => Promise<any>>(),
    },
    maintenanceSchedule: {
      groupBy: jest.fn<(...args: any[]) => Promise<any>>(),
      count: jest.fn<(...args: any[]) => Promise<any>>(),
    },
  };
  const service = new VmmsConfigService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists provider usage case-insensitively across schedule history', async () => {
    prisma.outsourcedProvider.findMany.mockResolvedValue([provider]);
    prisma.maintenanceSchedule.groupBy.mockResolvedValue([
      { outsourcedProvider: 'Northside Service', _count: { _all: 2 } },
      { outsourcedProvider: 'NORTHSIDE SERVICE', _count: { _all: 1 } },
    ]);

    await expect(service.listOutsourcedProviders()).resolves.toEqual([
      { ...provider, usageCount: 3 },
    ]);
    expect(prisma.outsourcedProvider.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { deletedAt: null } }),
    );
    expect(prisma.maintenanceSchedule.groupBy).toHaveBeenCalledWith({
      by: ['outsourcedProvider'],
      where: { outsourcedProvider: { not: null } },
      _count: { _all: true },
    });
  });

  it('rejects renaming a provider referenced by schedule history', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue(provider);
    prisma.maintenanceSchedule.count.mockResolvedValue(1);

    await expect(
      service.updateOutsourcedProvider(provider.id, { name: 'New Name' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.outsourcedProvider.update).not.toHaveBeenCalled();
  });

  it('allows renaming a provider without schedule history', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue(provider);
    prisma.maintenanceSchedule.count.mockResolvedValue(0);
    prisma.outsourcedProvider.findFirst.mockResolvedValue(null);
    prisma.outsourcedProvider.update.mockResolvedValue({
      ...provider,
      name: 'Southside Service',
    });

    await expect(
      service.updateOutsourcedProvider(provider.id, {
        name: 'Southside Service',
      }),
    ).resolves.toEqual({ ...provider, name: 'Southside Service' });
    expect(prisma.outsourcedProvider.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: provider.id },
        data: { name: 'Southside Service' },
      }),
    );
  });

  it('keeps provider names unique without regard to case', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue(provider);
    prisma.maintenanceSchedule.count.mockResolvedValue(0);
    prisma.outsourcedProvider.findFirst.mockResolvedValue({ id: 'provider-2' });

    await expect(
      service.updateOutsourcedProvider(provider.id, {
        name: 'NORTHSIDE SERVICE',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.outsourcedProvider.update).not.toHaveBeenCalled();
  });

  it('restores a soft-deleted provider when Operations creates the same name', async () => {
    const deletedAt = new Date('2026-12-01T00:00:00.000Z');
    prisma.outsourcedProvider.findFirst.mockResolvedValue({
      id: provider.id,
      deletedAt,
    });
    const restored = {
      ...provider,
      contactPerson: 'New Contact',
      phone: null,
      address: null,
      isActive: true,
    };
    prisma.outsourcedProvider.update.mockResolvedValue(restored);

    await expect(
      service.createOutsourcedProvider({
        name: provider.name,
        contactPerson: ' New Contact ',
      }),
    ).resolves.toEqual(restored);
    expect(prisma.outsourcedProvider.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: provider.id },
        data: {
          name: provider.name,
          contactPerson: 'New Contact',
          phone: null,
          address: null,
          isActive: true,
          deletedAt: null,
        },
      }),
    );
    expect(prisma.outsourcedProvider.create).not.toHaveBeenCalled();
  });

  it('does not allow editing a soft-deleted provider by ID', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue({
      ...provider,
      deletedAt: new Date(),
    });

    await expect(
      service.updateOutsourcedProvider(provider.id, { isActive: true }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.outsourcedProvider.update).not.toHaveBeenCalled();
  });

  it('allows status changes and blocks deletion for a used provider', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue(provider);
    prisma.maintenanceSchedule.count.mockResolvedValue(1);
    prisma.outsourcedProvider.update.mockResolvedValue({
      ...provider,
      isActive: false,
    });

    await expect(
      service.updateOutsourcedProvider(provider.id, { isActive: false }),
    ).resolves.toEqual({ ...provider, isActive: false });
    await expect(
      service.deleteOutsourcedProvider(provider.id),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.outsourcedProvider.update).toHaveBeenCalledTimes(1);
  });

  it('soft-deletes an unused provider and leaves its row in place', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue(provider);
    prisma.maintenanceSchedule.count.mockResolvedValue(0);
    prisma.outsourcedProvider.update.mockResolvedValue({
      id: provider.id,
      name: provider.name,
      isActive: false,
    });

    await expect(
      service.deleteOutsourcedProvider(provider.id),
    ).resolves.toEqual({
      id: provider.id,
      name: provider.name,
      isActive: false,
    });
    expect(prisma.outsourcedProvider.update).toHaveBeenCalledWith({
      where: { id: provider.id },
      data: { deletedAt: expect.any(Date), isActive: false },
      select: { id: true, name: true, isActive: true },
    });
  });

  it('returns successfully when a provider is already soft-deleted', async () => {
    prisma.outsourcedProvider.findUnique.mockResolvedValue({
      id: provider.id,
      name: provider.name,
      isActive: false,
      deletedAt: new Date(),
    });

    await expect(
      service.deleteOutsourcedProvider(provider.id),
    ).resolves.toEqual({
      id: provider.id,
      name: provider.name,
      isActive: false,
    });
    expect(prisma.maintenanceSchedule.count).not.toHaveBeenCalled();
    expect(prisma.outsourcedProvider.update).not.toHaveBeenCalled();
  });
});
