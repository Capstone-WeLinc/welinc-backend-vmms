import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma.service';
import { SystemType } from '@prisma/client';
import {
  CreateOutsourcedProviderDto,
  UpdateOutsourcedProviderDto,
} from './dto/outsourced-provider.dto';

@Injectable()
export class VmmsConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async listGarages() {
    const garages = await this.prisma.garage.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });

    return garages;
  }

  async listVehicles() {
    const vehicles = await this.prisma.vehicle.findMany({
      where: { isActive: true, deletedAt: null },
      select: {
        id: true,
        plateNumber: true,
        model: true,
        status: true,
        odometer: true,
      },
      orderBy: { plateNumber: 'asc' },
    });

    return vehicles;
  }

  listSystems() {
    return Object.values(SystemType).map((value) => ({
      id: value,
      name: value,
    }));
  }

  async listOutsourcedProviders() {
    const providers = await this.prisma.outsourcedProvider.findMany({
      where: { deletedAt: null },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        contactPerson: true,
        phone: true,
        address: true,
        isActive: true,
      },
    });
    const usageRows = await this.prisma.maintenanceSchedule.groupBy({
      by: ['outsourcedProvider'],
      where: { outsourcedProvider: { not: null } },
      _count: { _all: true },
    });
    const usageCounts = new Map<string, number>();
    for (const row of usageRows) {
      if (row.outsourcedProvider) {
        const key = row.outsourcedProvider.toLowerCase();
        usageCounts.set(key, (usageCounts.get(key) ?? 0) + row._count._all);
      }
    }

    return providers.map((provider) => ({
      ...provider,
      usageCount: usageCounts.get(provider.name.toLowerCase()) ?? 0,
    }));
  }

  async createOutsourcedProvider(input: CreateOutsourcedProviderDto) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 150) {
      throw new BadRequestException(
        'Provider name must contain 1 to 150 characters.',
      );
    }
    const duplicate = await this.prisma.outsourcedProvider.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true, deletedAt: true },
    });
    if (duplicate && !duplicate.deletedAt)
      throw new ConflictException('This provider is already registered.');
    if (duplicate?.deletedAt) {
      return this.prisma.outsourcedProvider.update({
        where: { id: duplicate.id },
        data: {
          name,
          contactPerson: this.normalizeOptionalText(input.contactPerson),
          phone: this.normalizeOptionalText(input.phone),
          address: this.normalizeOptionalText(input.address),
          isActive: true,
          deletedAt: null,
        },
        select: {
          id: true,
          name: true,
          contactPerson: true,
          phone: true,
          address: true,
          isActive: true,
        },
      });
    }
    return this.prisma.outsourcedProvider.create({
      data: {
        name,
        contactPerson: this.normalizeOptionalText(input.contactPerson),
        phone: this.normalizeOptionalText(input.phone),
        address: this.normalizeOptionalText(input.address),
      },
    });
  }

  async updateOutsourcedProvider(
    id: string,
    input: UpdateOutsourcedProviderDto,
  ) {
    const current = await this.prisma.outsourcedProvider.findUnique({
      where: { id },
    });
    if (!current || current.deletedAt)
      throw new NotFoundException('Outsourced provider not found.');
    if (
      input.name !== undefined &&
      (typeof input.name !== 'string' ||
        !input.name.trim() ||
        input.name.trim().length > 150)
    ) {
      throw new BadRequestException(
        'Provider name must contain 1 to 150 characters.',
      );
    }
    if (input.isActive !== undefined && typeof input.isActive !== 'boolean') {
      throw new BadRequestException(
        'Provider active status must be true or false.',
      );
    }

    const name = input.name?.trim();
    if (name && name !== current.name) {
      const usageCount = await this.countOutsourcedProviderUsage(current.name);
      if (usageCount > 0) {
        throw new ConflictException(
          'A provider used by maintenance schedules cannot be renamed. Change its active status instead.',
        );
      }
      const duplicate = await this.prisma.outsourcedProvider.findFirst({
        where: { id: { not: id }, name: { equals: name, mode: 'insensitive' } },
        select: { id: true },
      });
      if (duplicate)
        throw new ConflictException('This provider is already registered.');
    }
    return this.prisma.outsourcedProvider.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(input.contactPerson !== undefined
          ? { contactPerson: this.normalizeOptionalText(input.contactPerson) }
          : {}),
        ...(input.phone !== undefined
          ? { phone: this.normalizeOptionalText(input.phone) }
          : {}),
        ...(input.address !== undefined
          ? { address: this.normalizeOptionalText(input.address) }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: {
        id: true,
        name: true,
        contactPerson: true,
        phone: true,
        address: true,
        isActive: true,
      },
    });
  }

  async deleteOutsourcedProvider(id: string) {
    const current = await this.prisma.outsourcedProvider.findUnique({
      where: { id },
      select: { id: true, name: true, isActive: true, deletedAt: true },
    });
    if (!current) throw new NotFoundException('Outsourced provider not found.');
    if (current.deletedAt) {
      return { id: current.id, name: current.name, isActive: false };
    }

    const usageCount = await this.countOutsourcedProviderUsage(current.name);
    if (usageCount > 0) {
      throw new ConflictException(
        'A provider used by maintenance schedules cannot be deleted. Change its active status instead.',
      );
    }

    return this.prisma.outsourcedProvider.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
      select: { id: true, name: true, isActive: true },
    });
  }

  private countOutsourcedProviderUsage(name: string) {
    return this.prisma.maintenanceSchedule.count({
      where: {
        outsourcedProvider: { equals: name, mode: 'insensitive' },
      },
    });
  }

  private normalizeOptionalText(value: string | null | undefined) {
    const normalized = value?.trim();
    return normalized || null;
  }

  async listMechanics() {
    const rows = await this.prisma.mechanic.findMany({
      where: {
        isActive: true,
        isOutsourced: false,
        userId: { not: null },
        role: { in: ['MECHANIC', 'CHIEF_MECHANIC'] },
      },
      orderBy: { name: 'asc' },
      select: {
        userId: true,
        name: true,
        email: true,
        role: true,
        temporaryRoles: true,
      },
    });
    return rows
      .filter(
        (row) =>
          row.userId && row.role && !row.temporaryRoles.includes(row.role),
      )
      .map((row) => ({
        id: row.userId!,
        userId: row.userId!,
        name: row.name,
        email: row.email,
        role: row.role,
        roles: [{ role: row.role!, system: 'VMMS' }],
        temporaryRoles: row.temporaryRoles,
      }));
  }
}
