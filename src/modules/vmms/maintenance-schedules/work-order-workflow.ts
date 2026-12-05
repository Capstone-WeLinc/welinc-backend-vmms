import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MaintenanceSchedule, MaintenanceStatus } from '@prisma/client';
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

export type AssignedChecklistItem = {
  id: string;
  text: string;
  requiresNote?: boolean;
  requiresPhoto?: boolean;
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
    const entry = entries.find((item) => isRecord(item) && item.id === requiredItem.id);
    if (!isRecord(entry)) return [];
    const problems: string[] = [];
    if (requiredItem.requiresNote && !(typeof entry.note === 'string' && entry.note.trim())) {
      problems.push(`${requiredItem.text}: add the required note.`);
    }
    if (requiredItem.requiresPhoto) {
      const partDetails = isRecord(partDetailsValue) ? partDetailsValue : {};
      const partValue = partDetails[requiredItem.id];
      const part = isRecord(partValue) ? partValue : {};
      if (!Array.isArray(part.attachments) || !part.attachments.length) problems.push(`${requiredItem.text}: upload the required photo.`);
    }
    return problems;
  });
  if (missingEvidence.length) throw new BadRequestException(missingEvidence.join('\n'));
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
  const intent = action ?? 'SAVE';
  if (
    ![
      'SAVE',
      'START',
      'SUBMIT',
      'APPROVE',
      'REJECT',
      'REPAIR',
      'RETURN',
    ].includes(intent as string)
  )
    throw new BadRequestException('Invalid workflow action.');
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
    if (
      incoming.laborCost != null &&
      (!Number.isFinite(Number(incoming.laborCost)) || Number(incoming.laborCost) < 0)
    )
      throw new BadRequestException('Enter a valid labor cost of zero or more.');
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
      throw new BadRequestException('Inspection results must be Pass, Failed, or Not Checked.');
    if (intent !== 'SAVE') {
      const execution = records(prior.executionItems);
      if (
        !items.length ||
        !items.every(
          (item) =>
            typeof item.status === 'string' &&
            ['pass', 'fail', 'notChecked'].includes(item.status),
        ) ||
        execution.length !== items.length ||
        new Set(items.map((item) => item.id)).size !== items.length ||
        !execution.every((item) =>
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
      if (intent === 'REPAIR' && !items.some((item) => item.status === 'fail'))
        throw new BadRequestException(
          'At least one failed inspection item is required before sending this work order for repair.',
        );
      if (intent === 'REPAIR' && items.some((item) => item.status === 'notChecked'))
        throw new BadRequestException(
          'Return an inspection with unchecked items so the mechanic can complete the unfinished work.',
        );
      if (intent === 'RETURN' && !items.some((item) => item.status === 'notChecked'))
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
      if (intent === 'APPROVE') {
        const laborCost = progress.laborCost ?? schedule.laborCost;
        if (
          laborCost == null ||
          !Number.isFinite(Number(laborCost)) ||
          Number(laborCost) < 0
        )
          throw new BadRequestException(
            'Enter a valid labor cost of zero or more before approving the maintenance log.',
          );
      }
      progress.approvalStatus =
        intent === 'APPROVE'
          ? 'Verified'
          : intent === 'REJECT'
            || intent === 'RETURN'
            ? 'Rejected'
            : 'For Repair';
      progress.workflowStatus =
        intent === 'APPROVE'
          ? 'Completed'
          : intent === 'REPAIR'
            ? 'For Repair'
            : 'Returned';
      const priorHistory = Array.isArray(prior.inspectionHistory)
        ? prior.inspectionHistory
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
      if (intent === 'REPAIR' || intent === 'RETURN') {
        const returnedStatus = intent === 'REPAIR' ? 'fail' : 'notChecked';
        const returnedItems = items.filter(
          (item) => item.status === returnedStatus,
        );
        const returnedIds = new Set(
          returnedItems.map((item) => String(item.id)),
        );
        progress.mechanicReturnedItemIds = [...returnedIds];
        progress.executionItems = records(prior.executionItems)
          .filter((item) => returnedIds.has(String(item.id)))
          .map((item) => ({ ...item, status: 'pending', note: '' }));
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
      progress.mechanicReturned = intent === 'REPAIR' || intent === 'RETURN' || intent === 'REJECT';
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
        !['PENDING', 'DUE', 'OVERDUE'].includes(schedule.status) &&
        !['Rejected', 'Returned', 'For Repair'].includes(
          String(prior.workflowStatus),
        )
      )
        throw new BadRequestException('This work order has already started.');
      status = MaintenanceStatus.IN_PROGRESS;
      delete progress.overdueFromStatus;
      delete progress.mechanicReturned;
      progress.workflowStatus = 'In Progress';
      progress.approvalStatus = 'Unverified';
      progress.mechanicSubmitted = false;
      progress.inspectionItems = [];
      if (!Array.isArray(progress.mechanicReturnedItemIds))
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
        'partDetails',
        'chiefMechanic',
        'maintenanceClass',
        'laborCost',
        'serviceOdometerReading',
        'laborCost',
      ])
        if (incoming[key] !== undefined) progress[key] = incoming[key];
      if (incoming.maintenanceRemarks !== undefined) {
        if (typeof incoming.maintenanceRemarks !== 'string')
          throw new BadRequestException('Maintenance remarks must be text.');
        progress.maintenanceRemarks = incoming.maintenanceRemarks;
      }
      if (intent === 'SUBMIT') {
        const items = records(progress.executionItems);
        const returnedIds = Array.isArray(progress.mechanicReturnedItemIds)
          ? new Set(
              progress.mechanicReturnedItemIds.filter(
                (id): id is string => typeof id === 'string',
              ),
            )
          : null;
        const requiredItems = returnedIds
          ? (assignedItems ?? []).filter((item) => returnedIds.has(item.id))
          : assignedItems;
        validateChecklistSubmission(items, requiredItems, progress.partDetails);
        for (const item of items.filter((item) => item.status === 'changed')) {
          const itemId = typeof item.id === 'string' ? item.id : '';
          const partDetails = isRecord(progress.partDetails)
            ? progress.partDetails
            : {};
          const rawPart = partDetails[itemId];
          const part = isRecord(rawPart) ? rawPart : {};
          const attachments = Array.isArray(part.attachments)
            ? part.attachments
            : [];
          const materialCost = part.materialCost;
          const cost =
            typeof materialCost === 'number'
              ? materialCost
              : typeof materialCost === 'string' && materialCost.trim()
                ? Number(materialCost)
                : Number.NaN;
          if (
            typeof part.partsUsed !== 'string' ||
            !part.partsUsed.trim() ||
            !Number.isFinite(Number(part.quantity)) ||
            Number(part.quantity) <= 0 ||
            !Number.isFinite(cost) ||
            cost < 0 ||
            !attachments.length
          )
            throw new BadRequestException(
              'Provide parts, quantity, cost and photos for each changed item.',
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
  return { status, progress };
}
