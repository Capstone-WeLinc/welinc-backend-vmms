import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma.service';
import { CreateChecklistDto, UpdateChecklistDto } from './dto';

type ChecklistItemInput = {
  id?: string;
  text: string;
  instruction?: string | null;
  expectedResult?: string | null;
  requiresNote?: boolean;
  requiresPhoto?: boolean;
  measurementLabel?: string | null;
  measurementUnit?: string | null;
  measurementMinimum?: number | null;
  measurementMaximum?: number | null;
};
type ChecklistDb = Prisma.TransactionClient | PrismaService;

const templateInclude = {
  items: { where: { deletedAt: null }, orderBy: { order: 'asc' as const } },
};

@Injectable()
export class ChecklistsService {
  constructor(private prisma: PrismaService) {}

  private itemData(items: ChecklistItemInput[]) {
    return items.map((item, index) => ({
      text: item.text,
      instruction: item.instruction?.trim() || null,
      expectedResult: item.expectedResult?.trim() || null,
      requiresNote: item.requiresNote ?? false,
      requiresPhoto: item.requiresPhoto ?? false,
      measurementLabel: item.measurementLabel?.trim() || null,
      measurementUnit: item.measurementUnit?.trim() || null,
      measurementMinimum: item.measurementMinimum ?? null,
      measurementMaximum: item.measurementMaximum ?? null,
      order: index,
    }));
  }

  private validateItems(items: ChecklistItemInput[]) {
    for (const [index, item] of items.entries()) {
      const label = item.text.trim() || `Checklist item ${index + 1}`;
      const hasMeasurement = Boolean(
        item.measurementLabel?.trim() ||
        item.measurementUnit?.trim() ||
        item.measurementMinimum != null ||
        item.measurementMaximum != null,
      );
      if (!hasMeasurement) continue;
      if (
        !item.measurementLabel?.trim() ||
        !item.measurementUnit?.trim() ||
        (item.measurementMinimum == null && item.measurementMaximum == null)
      ) {
        throw new BadRequestException(
          `${label}: measurement label, unit, and at least one limit are required.`,
        );
      }
      if (
        (item.measurementMinimum != null &&
          !Number.isFinite(Number(item.measurementMinimum))) ||
        (item.measurementMaximum != null &&
          !Number.isFinite(Number(item.measurementMaximum))) ||
        (item.measurementMinimum != null &&
          item.measurementMaximum != null &&
          Number(item.measurementMinimum) > Number(item.measurementMaximum))
      ) {
        throw new BadRequestException(
          `${label}: enter valid measurement limits with the minimum at or below the maximum.`,
        );
      }
    }
  }

  /** Publish immutable checklist content; the prior revision stays attached to existing work orders. */
  private async publish(
    db: ChecklistDb,
    type: string,
    items: ChecklistItemInput[],
  ) {
    const normalizedType = type.trim();
    this.validateItems(items);
    const current = await db.checklistTemplate.findFirst({
      where: { type: normalizedType, isActive: true, deletedAt: null },
      include: templateInclude,
    });
    const nextItems = this.itemData(items);
    const currentItems = current?.items.map(
      ({
        text,
        instruction,
        expectedResult,
        requiresNote,
        requiresPhoto,
        measurementLabel,
        measurementUnit,
        measurementMinimum,
        measurementMaximum,
        order,
      }) => ({
        text,
        instruction: instruction ?? null,
        expectedResult: expectedResult ?? null,
        requiresNote,
        requiresPhoto,
        measurementLabel: measurementLabel ?? null,
        measurementUnit: measurementUnit ?? null,
        measurementMinimum:
          measurementMinimum == null ? null : Number(measurementMinimum),
        measurementMaximum:
          measurementMaximum == null ? null : Number(measurementMaximum),
        order,
      }),
    );
    if (current && JSON.stringify(currentItems) === JSON.stringify(nextItems))
      return current;

    const latest = await db.checklistTemplate.findFirst({
      where: { type: normalizedType },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const oldDefaults = current
      ? await db.vehicleMaintenanceDefault.findMany({
          where: { checklistTemplateId: current.id },
        })
      : [];
    if (current) {
      await db.checklistTemplate.update({
        where: { id: current.id },
        data: { isActive: false, activeType: null },
      });
    }
    const revision = await db.checklistTemplate.create({
      data: {
        type: normalizedType,
        version: (latest?.version ?? 0) + 1,
        isActive: true,
        activeType: normalizedType,
        items: { create: nextItems },
      },
      include: templateInclude,
    });
    for (const entry of oldDefaults) {
      await db.vehicleMaintenanceDefault.upsert({
        where: {
          vehicleId_checklistTemplateId: {
            vehicleId: entry.vehicleId,
            checklistTemplateId: revision.id,
          },
        },
        create: {
          vehicleId: entry.vehicleId,
          checklistTemplateId: revision.id,
          intervalKm: entry.intervalKm,
          bufferDistanceKm: entry.bufferDistanceKm,
        },
        update: {
          intervalKm: entry.intervalKm,
          bufferDistanceKm: entry.bufferDistanceKm,
        },
      });
    }
    return revision;
  }

  async create(dto: CreateChecklistDto) {
    return this.prisma.$transaction((tx) =>
      this.publish(tx, dto.type, dto.items),
    );
  }

  async findAll() {
    const templates = await this.prisma.checklistTemplate.findMany({
      where: { deletedAt: null, isActive: true },
      include: templateInclude,
      orderBy: { type: 'asc' },
    });
    return Object.fromEntries(
      templates.map((template) => [template.type, template.items]),
    );
  }

  async findSnapshot() {
    return this.prisma.checklistTemplate.findMany({
      include: { items: { orderBy: { order: 'asc' } } },
      orderBy: [{ type: 'asc' }, { version: 'asc' }],
    });
  }

  async findOne(id: string) {
    return this.prisma.checklistTemplate.findFirst({
      where: { id },
      include: { items: { orderBy: { order: 'asc' } } },
    });
  }

  async findByType(type: string) {
    return this.prisma.checklistTemplate.findFirst({
      where: { type, deletedAt: null, isActive: true },
      include: templateInclude,
    });
  }

  async update(id: string, dto: UpdateChecklistDto) {
    const existing = await this.prisma.checklistTemplate.findFirst({
      where: { id, deletedAt: null, isActive: true },
      include: templateInclude,
    });
    if (!existing)
      throw new NotFoundException('Active checklist template not found.');
    const nextType = dto.type?.trim() || existing.type;
    const nextItems =
      dto.items ??
      existing.items.map(
        ({
          text,
          instruction,
          expectedResult,
          requiresNote,
          requiresPhoto,
          measurementLabel,
          measurementUnit,
          measurementMinimum,
          measurementMaximum,
        }) => ({
          text,
          instruction: instruction ?? undefined,
          expectedResult: expectedResult ?? undefined,
          requiresNote,
          requiresPhoto,
          measurementLabel: measurementLabel ?? undefined,
          measurementUnit: measurementUnit ?? undefined,
          measurementMinimum:
            measurementMinimum == null ? undefined : Number(measurementMinimum),
          measurementMaximum:
            measurementMaximum == null ? undefined : Number(measurementMaximum),
        }),
      );
    return this.prisma.$transaction(async (tx) => {
      if (nextType !== existing.type) {
        await tx.checklistTemplate.update({
          where: { id },
          data: { isActive: false, activeType: null },
        });
      }
      return this.publish(tx, nextType, nextItems);
    });
  }

  async updateByType(type: string, dto: UpdateChecklistDto) {
    const current = await this.findByType(type);
    if (!dto.items) {
      if (!current)
        throw new NotFoundException('Checklist template not found.');
      if (!dto.type || dto.type.trim() === type.trim()) return current;
      return this.update(current.id, { type: dto.type });
    }
    if (current) return this.update(current.id, dto);
    if (!dto.items)
      throw new NotFoundException('Checklist template not found.');
    return this.prisma.$transaction((tx) =>
      this.publish(tx, dto.type ?? type, dto.items!),
    );
  }

  async remove(id: string) {
    const template = await this.prisma.checklistTemplate.findFirst({
      where: { id, isActive: true, deletedAt: null },
    });
    if (!template)
      throw new NotFoundException('Active checklist template not found.');
    return this.prisma.checklistTemplate.update({
      where: { id },
      data: { isActive: false, activeType: null },
    });
  }

  async removeByType(type: string) {
    const template = await this.findByType(type);
    return template ? this.remove(template.id) : null;
  }

  async upsertMany(payload: unknown) {
    const templates = this.normalizeSyncPayload(payload);
    return this.prisma.$transaction(async (tx) => {
      const activeTypes = templates.map((template) => template.type.trim());
      const current = await tx.checklistTemplate.findMany({
        where: { isActive: true, deletedAt: null },
      });
      for (const template of current) {
        if (!activeTypes.includes(template.type)) {
          await tx.checklistTemplate.update({
            where: { id: template.id },
            data: { isActive: false, activeType: null },
          });
        }
      }
      const result: Record<string, unknown> = {};
      for (const input of templates) {
        const template = await this.publish(tx, input.type, input.items);
        result[template.type] = template.items;
      }
      return result;
    });
  }

  private normalizeSyncPayload(payload: unknown): CreateChecklistDto[] {
    if (Array.isArray(payload)) {
      return payload.map((entry: unknown) => {
        if (
          !entry ||
          typeof entry !== 'object' ||
          typeof (entry as Record<string, unknown>).type !== 'string' ||
          !Array.isArray((entry as Record<string, unknown>).items)
        ) {
          throw new BadRequestException(
            'Each checklist sync entry must include a type and items array.',
          );
        }
        return entry as unknown as CreateChecklistDto;
      });
    }
    if (!payload || typeof payload !== 'object') {
      throw new BadRequestException(
        'Checklist sync payload must be a checklist map or an array.',
      );
    }
    const record = payload as Record<string, unknown>;
    if (typeof record.type === 'string' && Array.isArray(record.items)) {
      return [record as unknown as CreateChecklistDto];
    }
    return Object.entries(record).map(([type, value]) => {
      if (Array.isArray(value)) {
        const items: unknown[] = value;
        return { type, items } as unknown as CreateChecklistDto;
      }
      if (
        !value ||
        typeof value !== 'object' ||
        !Array.isArray((value as Record<string, unknown>).items)
      ) {
        throw new BadRequestException(
          `Checklist sync entry ${type} must contain an items array.`,
        );
      }
      return {
        type,
        ...(value as Record<string, unknown>),
      } as unknown as CreateChecklistDto;
    });
  }
}
