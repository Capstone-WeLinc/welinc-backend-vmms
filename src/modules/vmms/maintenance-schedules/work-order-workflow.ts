import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { MaintenanceSchedule, MaintenanceStatus } from '@prisma/client';
import type { WorkOrderBeforeRepair } from '../integrations/vrms/vrms-referral-details';
import { ScheduleActor } from './schedule-access';
import { getWorkOrderStartDateError } from './work-order-start-date';
import {
  normalizeChecklistProgressIds,
  progressForClient,
} from './work-order-state';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function records(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function checklistLabel(item: UnknownRecord): string {
  return typeof item.label === 'string' && item.label.trim()
    ? item.label
    : 'Checklist item';
}

function checklistItemId(item: UnknownRecord): string {
  return typeof item.id === 'string' ? item.id : '';
}

export type AssignedChecklistItem = {
  id: string;
  text: string;
  requiresNote?: boolean;
  requiresPhoto?: boolean;
  measurementLabel?: string | null;
  measurementUnit?: string | null;
  measurementMinimum?: number | null;
  measurementMaximum?: number | null;
};

function validateChecklistSubmission(
  items: unknown,
  assignedItems?: AssignedChecklistItem[],
  partDetailsValue?: unknown,
) {
  const entries: unknown[] = Array.isArray(items) ? items : [];
  const required: AssignedChecklistItem[] =
    assignedItems ??
    entries.map((item, index) => {
      const entry = isRecord(item) ? item : {};
      return {
        id: typeof entry.id === 'string' ? entry.id : '',
        text:
          typeof entry.label === 'string' && entry.label
            ? entry.label
            : `Checklist item ${index + 1}`,
      };
    });
  if (!required.length) {
    throw new BadRequestException(
      'No checklist items are assigned. Ask Operations to assign a checklist before submitting.',
    );
  }
  const incompleteItems = required
    .filter((requiredItem) => {
      const matches = entries.filter(
        (item) => isRecord(item) && item.id === requiredItem.id,
      );
      return (
        matches.length !== 1 ||
        !isRecord(matches[0]) ||
        !['checked', 'changed'].includes(String(matches[0].status))
      );
    })
    .map((item) => ({ id: item.id, label: item.text }));
  if (incompleteItems.length) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      code: 'INCOMPLETE_CHECKLIST',
      message: `Complete every assigned checklist item before submitting:\n${incompleteItems.map((item) => `- ${item.label}`).join('\n')}`,
      incompleteItems,
    });
  }
  const missingEvidence = required.flatMap((requiredItem) => {
    const entry = entries.find(
      (item) => isRecord(item) && item.id === requiredItem.id,
    );
    if (!isRecord(entry)) return [];
    const problems: string[] = [];
    if (
      requiredItem.requiresNote &&
      !(typeof entry.note === 'string' && entry.note.trim())
    ) {
      problems.push(`${requiredItem.text}: add the required note.`);
    }
    if (requiredItem.requiresPhoto) {
      const partDetails = isRecord(partDetailsValue) ? partDetailsValue : {};
      const partValue = partDetails[requiredItem.id];
      const part = isRecord(partValue) ? partValue : {};
      if (!Array.isArray(part.attachments) || !part.attachments.length)
        problems.push(`${requiredItem.text}: upload the required photo.`);
    }
    if (requiredItem.measurementLabel) {
      const value = Number(entry.measurementValue);
      if (
        entry.measurementValue == null ||
        entry.measurementValue === '' ||
        !Number.isFinite(value)
      ) {
        problems.push(
          `${requiredItem.text}: enter a valid ${requiredItem.measurementLabel} (${requiredItem.measurementUnit}).`,
        );
      }
    }
    return problems;
  });
  if (missingEvidence.length)
    throw new BadRequestException(missingEvidence.join('\n'));
  if (
    !Array.isArray(items) ||
    entries.length !== required.length ||
    entries.some(
      (item) =>
        !isRecord(item) ||
        typeof item.id !== 'string' ||
        !item.id.trim() ||
        !required.some((requiredItem) => requiredItem.id === item.id),
    ) ||
    new Set(
      entries.map((item) =>
        isRecord(item) && typeof item.id === 'string' ? item.id : null,
      ),
    ).size !== entries.length
  ) {
    throw new BadRequestException(
      'Checklist items do not match the assigned checklist. Refresh the work order and try again.',
    );
  }
}

export function applyWorkOrderWorkflow(
  schedule: MaintenanceSchedule,
  incoming: UnknownRecord,
  action: unknown,
  actor: ScheduleActor,
  assignedItems?: AssignedChecklistItem[],
) {
  incoming = normalizeChecklistProgressIds(incoming, assignedItems);
  const prior = progressForClient(schedule, assignedItems);
  const chief =
    actor.roles.some(
      (r) => r.system === 'VMMS' && r.role === 'CHIEF_MECHANIC',
    ) && schedule.chiefMechanicId === actor.sub;
  const mechanic =
    actor.roles.some((r) => r.system === 'VMMS' && r.role === 'MECHANIC') &&
    schedule.assignedMechanicId === actor.sub;
  if (!chief && !mechanic)
    throw new ForbiddenException(
      'Only the assigned mechanic or chief mechanic may progress this work order.',
    );
  if (['COMPLETED', 'CANCELLED'].includes(schedule.status))
    throw new BadRequestException('This work order is closed.');
  const progress: UnknownRecord = { ...prior };
  const overdueInProgress =
    schedule.status === MaintenanceStatus.OVERDUE &&
    progress.overdueFromStatus === 'IN_PROGRESS';
  let status = schedule.status;
  let beforeRepair: WorkOrderBeforeRepair | undefined;
  const intent = action ?? 'SAVE';
  if (
    ![
      'SAVE',
      'START',
      'RESUME',
      'SUBMIT',
      'APPROVE',
      'REJECT',
      'REPAIR',
      'RETURN',
    ].includes(intent as string)
  )
    throw new BadRequestException('Invalid workflow action.');
  const repairHold = isRecord(prior.maintenanceRepairHold)
    ? prior.maintenanceRepairHold
    : null;
  if (intent === 'RESUME') {
    if (!mechanic)
      throw new ForbiddenException(
        'Only the assigned mechanic can resume a work order held for repair.',
      );
    if (!repairHold)
      throw new BadRequestException('This work order is not held for repair.');
    if (repairHold.state !== 'READY_TO_RESUME')
      throw new ConflictException(
        'This work order can resume after all vehicle repairs are closed.',
      );
    if (schedule.status !== MaintenanceStatus.IN_PROGRESS && !overdueInProgress)
      throw new BadRequestException(
        'Only an in-progress work order can resume after repair.',
      );
    delete progress.maintenanceRepairHold;
    return { status, progress };
  }
  if (repairHold) {
    const message =
      repairHold.state === 'BLOCKED'
        ? 'This work order is on hold while the vehicle repair is open.'
        : 'Resume this work order before continuing maintenance.';
    throw new ConflictException(message);
  }
  if (chief) {
    if (!prior.mechanicSubmitted)
      throw new BadRequestException(
        'The mechanic must submit the work before review.',
      );
    if (['START', 'SUBMIT'].includes(intent as string))
      throw new ForbiddenException(
        'Only the assigned mechanic can execute the work.',
      );
    for (const key of ['inspectionItems', 'inspectorRemarks', 'laborCost'])
      if (incoming[key] !== undefined) progress[key] = incoming[key];
    if (incoming.partDetails !== undefined) {
      const previousParts = isRecord(prior.partDetails)
        ? prior.partDetails
        : {};
      const requestedParts = isRecord(incoming.partDetails)
        ? incoming.partDetails
        : {};
      const reviewedParts = { ...previousParts };
      const executionIds = new Set(
        records(prior.executionItems)
          .map((item) => item.id)
          .filter((itemId): itemId is string => typeof itemId === 'string'),
      );
      for (const [itemId, requestedValue] of Object.entries(requestedParts)) {
        if (!executionIds.has(itemId) || !isRecord(requestedValue)) {
          continue;
        }
        const existing = isRecord(previousParts[itemId])
          ? previousParts[itemId]
          : {};
        reviewedParts[itemId] = {
          ...existing,
          ...Object.fromEntries(
            ['partsUsed', 'quantity', 'materialCost']
              .filter((key) =>
                Object.prototype.hasOwnProperty.call(requestedValue, key),
              )
              .map((key) => [key, requestedValue[key]]),
          ),
        };
      }
      progress.partDetails = reviewedParts;
    }
    if (
      incoming.laborCost != null &&
      (!Number.isFinite(Number(incoming.laborCost)) ||
        Number(incoming.laborCost) < 0)
    )
      throw new BadRequestException(
        'Enter a valid labor cost of zero or more.',
      );
    if (
      incoming.inspectorRemarks !== undefined &&
      typeof incoming.inspectorRemarks !== 'string'
    )
      throw new BadRequestException('Inspection remarks must be text.');
    const items = records(progress.inspectionItems);
    if (
      items.some(
        (item) =>
          typeof item.status !== 'string' ||
          !['pass', 'fail', 'notChecked', 'pending'].includes(item.status),
      )
    )
      throw new BadRequestException(
        'Inspection results must be Pass, Failed, or Not Checked.',
      );
    if (intent !== 'SAVE') {
      const execution = records(prior.executionItems);
      const returnedItemIds = new Set(
        Array.isArray(prior.mechanicReturnedItemIds)
          ? prior.mechanicReturnedItemIds.filter(
              (itemId): itemId is string => typeof itemId === 'string',
            )
          : [],
      );
      const reviewExecution = returnedItemIds.size
        ? execution.filter(
            (item) =>
              typeof item.id === 'string' && returnedItemIds.has(item.id),
          )
        : execution;
      if (
        !items.length ||
        !items.every(
          (item) =>
            typeof item.status === 'string' &&
            ['pass', 'fail', 'notChecked'].includes(item.status),
        ) ||
        (returnedItemIds.size > 0 &&
          returnedItemIds.size !== reviewExecution.length) ||
        reviewExecution.length !== items.length ||
        new Set(items.map((item) => item.id)).size !== items.length ||
        !reviewExecution.every((item) =>
          items.some((inspection) => inspection.id === item.id),
        )
      ) {
        throw new BadRequestException(
          'Complete the inspection for every execution checklist item.',
        );
      }
      if (intent === 'APPROVE' && items.some((item) => item.status !== 'pass'))
        throw new BadRequestException(
          'Every inspection item must pass before completion.',
        );
      const executionById = new Map(
        records(prior.executionItems).map((item) => [String(item.id), item]),
      );
      const outOfRangeItems = (assignedItems ?? []).filter((item) => {
        if (!item.measurementLabel) return false;
        const executionItem = executionById.get(item.id);
        const value = Number(executionItem?.measurementValue);
        if (!Number.isFinite(value)) return true;
        return (
          (item.measurementMinimum != null &&
            value < item.measurementMinimum) ||
          (item.measurementMaximum != null && value > item.measurementMaximum)
        );
      });
      if (intent === 'APPROVE' && outOfRangeItems.length) {
        throw new BadRequestException(
          `Measured values outside the approved range cannot pass inspection:\n${outOfRangeItems.map((item) => `- ${item.text}`).join('\n')}`,
        );
      }
      if (intent === 'APPROVE') {
        const execution = records(prior.executionItems);
        const returnedItemIds = new Set(
          Array.isArray(prior.mechanicReturnedItemIds)
            ? prior.mechanicReturnedItemIds.filter(
                (itemId): itemId is string => typeof itemId === 'string',
              )
            : [],
        );
        const partDetails = isRecord(progress.partDetails)
          ? progress.partDetails
          : {};
        const missingParts = execution.filter((item) => {
          if (
            typeof item.id !== 'string' ||
            (item.status !== 'changed' && !returnedItemIds.has(item.id))
          )
            return false;
          const rawPart = partDetails[item.id];
          const part = isRecord(rawPart) ? rawPart : {};
          return (
            typeof part.partsUsed !== 'string' ||
            !part.partsUsed.trim() ||
            !Number.isFinite(Number(part.quantity)) ||
            Number(part.quantity) <= 0 ||
            !Number.isFinite(Number(part.materialCost)) ||
            Number(part.materialCost) < 0
          );
        });
        const requiredPhotoIds = new Set([
          ...execution
            .filter(
              (item) =>
                item.status === 'changed' && typeof item.id === 'string',
            )
            .map((item) => String(item.id)),
          ...(assignedItems ?? [])
            .filter((item) => item.requiresPhoto)
            .map((item) => item.id),
        ]);
        const missingPhotos = [...requiredPhotoIds].filter((itemId) => {
          const rawPart = partDetails[itemId];
          const part = isRecord(rawPart) ? rawPart : {};
          return !Array.isArray(part.attachments) || !part.attachments.length;
        });
        if (missingParts.length || missingPhotos.length) {
          const labels = new Map(
            execution.map((item) => [
              checklistItemId(item),
              checklistLabel(item),
            ]),
          );
          const missing = [
            ...missingParts.map(
              (item) =>
                `${checklistLabel(item)}: enter the part, quantity, and unit price.`,
            ),
            ...missingPhotos.map(
              (itemId) =>
                `${labels.get(itemId) ?? 'Checklist item'}: ask the assigned mechanic to attach the required photo.`,
            ),
          ];
          throw new BadRequestException(missing.join('\n'));
        }
      }
      if (intent === 'REPAIR' && !items.some((item) => item.status === 'fail'))
        throw new BadRequestException(
          'At least one failed inspection item is required before sending this work order for repair.',
        );
      if (
        intent === 'REPAIR' &&
        items.some((item) => item.status === 'notChecked')
      )
        throw new BadRequestException(
          'Return an inspection with unchecked items so the mechanic can complete the unfinished work.',
        );
      if (
        intent === 'RETURN' &&
        !items.some((item) => item.status === 'notChecked')
      )
        throw new BadRequestException(
          'At least one unchecked inspection item is required before returning this work order.',
        );
      if (['REPAIR', 'RETURN', 'REJECT'].includes(intent as string)) {
        const remarks =
          typeof progress.inspectorRemarks === 'string'
            ? progress.inspectorRemarks.trim()
            : '';
        if (!remarks)
          throw new BadRequestException(
            intent === 'REJECT'
              ? 'Add rejection remarks before returning this work order to the mechanic.'
              : 'Add inspection remarks before returning this work order to the mechanic.',
          );
      }
      progress.approvalStatus =
        intent === 'APPROVE'
          ? 'Verified'
          : intent === 'REJECT' || intent === 'RETURN'
            ? 'Rejected'
            : 'For Repair';
      if (intent === 'REPAIR') progress.maintenanceClass = 'REPAIR';
      else if (intent === 'APPROVE') progress.maintenanceClass = 'PREVENTIVE';
      progress.workflowStatus =
        intent === 'APPROVE'
          ? 'Completed'
          : intent === 'REPAIR'
            ? 'For Repair'
            : 'Returned';
      const priorInspectionHistory: unknown = prior.inspectionHistory;
      const priorHistory: unknown[] = Array.isArray(priorInspectionHistory)
        ? priorInspectionHistory
        : [];
      progress.inspectionHistory = [
        ...priorHistory,
        {
          outcome:
            intent === 'APPROVE'
              ? 'PASS'
              : intent === 'REPAIR'
                ? 'FAILED'
                : items.some((item) => item.status === 'notChecked')
                  ? 'NOT_CHECKED'
                  : 'REJECTED',
          items: items.map((item) => ({
            id: item.id,
            label: item.label,
            status: item.status,
            note: typeof item.note === 'string' ? item.note : '',
          })),
          remarks:
            typeof progress.inspectorRemarks === 'string'
              ? progress.inspectorRemarks.trim()
              : '',
          actorId: actor.sub,
          reviewedAt: new Date().toISOString(),
        },
      ];
      if (intent === 'REPAIR') {
        beforeRepair = {
          executionItems: records(prior.executionItems),
          partDetails: isRecord(progress.partDetails)
            ? progress.partDetails
            : {},
          maintenanceRemarks: prior.maintenanceRemarks,
          inspectedAt: new Date().toISOString(),
        };
      }
      if (intent === 'REPAIR' || intent === 'RETURN') {
        const returnedStatus = intent === 'REPAIR' ? 'fail' : 'notChecked';
        const returnedItems = items.filter(
          (item) => item.status === returnedStatus,
        );
        const returnedIds = new Set(
          returnedItems.map((item) => String(item.id)),
        );
        progress.mechanicReturnedItemIds = [...returnedIds];
        progress.executionItems = records(prior.executionItems).map((item) =>
          returnedIds.has(String(item.id))
            ? { ...item, status: 'pending', note: '' }
            : item,
        );
        if (isRecord(progress.partDetails)) {
          const partDetails = { ...progress.partDetails };
          for (const id of returnedIds) delete partDetails[id];
          progress.partDetails = partDetails;
        }
      } else if (intent === 'APPROVE') {
        delete progress.mechanicReturnedItemIds;
      }
      if (intent === 'REJECT') {
        const rejectionRemarks =
          typeof progress.inspectorRemarks === 'string'
            ? progress.inspectorRemarks.trim()
            : '';
        progress.rejectionRemarks = rejectionRemarks;
      }
      progress.mechanicReturned =
        intent === 'REPAIR' || intent === 'RETURN' || intent === 'REJECT';
      progress.mechanicSubmitted = intent === 'APPROVE';
      status =
        intent === 'APPROVE'
          ? MaintenanceStatus.COMPLETED
          : MaintenanceStatus.IN_PROGRESS;
    }
  } else {
    if (
      ['APPROVE', 'REJECT', 'REPAIR', 'RETURN'].includes(intent as string) ||
      incoming.workflowStatus === 'Completed' ||
      incoming.approvalStatus === 'Verified'
    )
      throw new ForbiddenException(
        'Only the assigned chief mechanic can approve completion.',
      );
    if (prior.mechanicSubmitted)
      throw new BadRequestException('Work is awaiting chief mechanic review.');
    if (intent === 'START') {
      const startDateError = getWorkOrderStartDateError(schedule.startDate);
      if (startDateError) throw new BadRequestException(startDateError);
      if (
        !['UPCOMING', 'DUE', 'OVERDUE'].includes(schedule.status) &&
        !['Rejected', 'Returned', 'For Repair'].includes(
          String(prior.workflowStatus),
        )
      )
        throw new BadRequestException('This work order has already started.');
      status = MaintenanceStatus.IN_PROGRESS;
      progress.maintenanceClass = 'PREVENTIVE';
      delete progress.overdueFromStatus;
      delete progress.mechanicReturned;
      progress.workflowStatus = 'In Progress';
      progress.approvalStatus = 'Unverified';
      progress.mechanicSubmitted = false;
      progress.inspectionItems = [];
      if (
        !Array.isArray(progress.mechanicReturnedItemIds) &&
        prior.approvalStatus !== 'Rejected' &&
        prior.workflowStatus !== 'Rejected'
      )
        progress.executionItems = [];
      if (
        (prior.workflowStatus === 'Rejected' ||
          prior.approvalStatus === 'Rejected') &&
        !progress.rejectionRemarks &&
        typeof prior.inspectorRemarks === 'string'
      )
        progress.rejectionRemarks = prior.inspectorRemarks;
      progress.inspectorRemarks = '';
    } else {
      if (
        (status !== MaintenanceStatus.IN_PROGRESS && !overdueInProgress) ||
        ['Rejected', 'Returned', 'For Repair'].includes(
          String(prior.workflowStatus),
        )
      )
        throw new BadRequestException(
          'Start work before updating the checklist.',
        );
      for (const key of [
        'executionItems',
        'chiefMechanic',
        'serviceOdometerReading',
      ])
        if (incoming[key] !== undefined) progress[key] = incoming[key];
      progress.maintenanceClass = 'PREVENTIVE';
      if (incoming.maintenanceRemarks !== undefined) {
        if (typeof incoming.maintenanceRemarks !== 'string')
          throw new BadRequestException('Maintenance remarks must be text.');
        progress.maintenanceRemarks = incoming.maintenanceRemarks;
      }
      if (incoming.partDetails !== undefined) {
        const previousParts = isRecord(prior.partDetails)
          ? prior.partDetails
          : {};
        const requestedParts = isRecord(incoming.partDetails)
          ? incoming.partDetails
          : {};
        const mechanicParts: UnknownRecord = { ...previousParts };
        for (const [itemId, requestedValue] of Object.entries(requestedParts)) {
          if (!isRecord(requestedValue)) continue;
          const priorValue = previousParts[itemId];
          const priorEntry = isRecord(priorValue) ? priorValue : {};
          if (
            Object.prototype.hasOwnProperty.call(requestedValue, 'attachments')
          ) {
            mechanicParts[itemId] = {
              ...priorEntry,
              attachments: requestedValue.attachments,
            };
          }
        }
        progress.partDetails = mechanicParts;
      }
      if (intent === 'SUBMIT') {
        const items = records(progress.executionItems);
        const returnedItemIds = new Set(
          Array.isArray(prior.mechanicReturnedItemIds)
            ? prior.mechanicReturnedItemIds.filter(
                (itemId): itemId is string => typeof itemId === 'string',
              )
            : [],
        );
        const submissionItems = returnedItemIds.size
          ? assignedItems?.filter((item) => returnedItemIds.has(item.id))
          : assignedItems;
        validateChecklistSubmission(
          items,
          submissionItems,
          progress.partDetails,
        );
        const partDetails = isRecord(progress.partDetails)
          ? progress.partDetails
          : {};
        const missingChangedPhotos = items
          .filter(
            (item) => item.status === 'changed' && typeof item.id === 'string',
          )
          .filter((item) => {
            const rawPart = partDetails[String(item.id)];
            const part = isRecord(rawPart) ? rawPart : {};
            return !Array.isArray(part.attachments) || !part.attachments.length;
          });
        if (missingChangedPhotos.length) {
          throw new BadRequestException(
            `Upload a photo for each changed item:\n${missingChangedPhotos.map((item) => `- ${checklistLabel(item)}`).join('\n')}`,
          );
        }
        progress.workflowStatus = 'Done';
        progress.approvalStatus = 'Unverified';
        progress.mechanicSubmitted = true;
        delete progress.mechanicReturned;
        progress.rejectionRemarks = '';
        progress.inspectionItems = items.map((item) => ({
          id: item.id,
          label: item.label,
          status: 'pending',
          note: '',
        }));
        status = MaintenanceStatus.DONE;
        delete progress.overdueFromStatus;
      }
    }
  }
  return { status, progress, beforeRepair };
}
