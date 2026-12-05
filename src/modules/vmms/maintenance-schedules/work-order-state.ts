import {
  MaintenanceApprovalStatus,
  MaintenanceStatus,
  Prisma,
} from '@prisma/client';

const stageLabels: Record<MaintenanceStatus, string> = {
  PENDING: 'Pending',
  DUE: 'Pending',
  IN_PROGRESS: 'In Progress',
  DONE: 'Done',
  COMPLETED: 'Completed',
  OVERDUE: 'Overdue',
  CANCELLED: 'Cancelled',
};
const decisionLabels: Record<MaintenanceApprovalStatus, string> = {
  UNVERIFIED: 'Unverified',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  FOR_REPAIR: 'For Repair',
};
const key = (value: unknown) =>
  typeof value === 'string'
    ? value.trim().toUpperCase().replace(/\s+/g, '_')
    : '';

type ChecklistItemReference = { id: string; text: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Re-key older progress rows by their checklist label before returning them. */
export function normalizeChecklistProgressIds(
  raw: unknown,
  assignedItems?: ChecklistItemReference[],
): Record<string, unknown> {
  const progress = isRecord(raw) ? { ...raw } : {};
  if (!assignedItems?.length) return progress;

  const byId = new Map(assignedItems.map((item) => [item.id, item]));
  const byText = new Map<string, ChecklistItemReference[]>();
  for (const item of assignedItems) {
    const normalizedText = item.text.trim().toLocaleLowerCase();
    byText.set(normalizedText, [...(byText.get(normalizedText) ?? []), item]);
  }
  const resolve = (value: unknown, label: unknown) => {
    if (typeof value === 'string' && byId.has(value)) return byId.get(value);
    if (typeof label !== 'string') return undefined;
    const matches = byText.get(label.trim().toLocaleLowerCase()) ?? [];
    return matches.length === 1 ? matches[0] : undefined;
  };
  const oldToCanonicalId = new Map<string, string>();
  const normalizeRows = (value: unknown) =>
    Array.isArray(value)
      ? value.map((rawItem) => {
          if (!isRecord(rawItem)) return rawItem;
          const item = resolve(
            rawItem.id,
            rawItem.label ?? rawItem.text ?? rawItem.item,
          );
          if (!item) return rawItem;
          if (typeof rawItem.id === 'string')
            oldToCanonicalId.set(rawItem.id, item.id);
          return { ...rawItem, id: item.id, label: item.text };
        })
      : value;

  progress.executionItems = normalizeRows(progress.executionItems);
  progress.inspectionItems = normalizeRows(progress.inspectionItems);

  if (isRecord(progress.partDetails)) {
    const partDetails: Record<string, unknown> = {};
    for (const [oldId, value] of Object.entries(progress.partDetails)) {
      const textMatches = byText.get(oldId.trim().toLocaleLowerCase()) ?? [];
      const canonicalId =
        oldToCanonicalId.get(oldId) ??
        byId.get(oldId)?.id ??
        (textMatches.length === 1 ? textMatches[0].id : oldId);
      partDetails[canonicalId] =
        isRecord(partDetails[canonicalId]) && isRecord(value)
          ? {
              ...(partDetails[canonicalId] as Record<string, unknown>),
              ...value,
            }
          : value;
    }
    progress.partDetails = partDetails;
  }

  return progress;
}

export function approvalEnum(
  value: unknown,
  status: unknown,
): MaintenanceApprovalStatus {
  if (status === MaintenanceStatus.COMPLETED)
    return MaintenanceApprovalStatus.VERIFIED;
  const normalized = key(value);
  if (normalized === 'INCOMPLETE') return MaintenanceApprovalStatus.REJECTED;
  return Object.values(MaintenanceApprovalStatus).includes(
    normalized as MaintenanceApprovalStatus,
  )
    ? (normalized as MaintenanceApprovalStatus)
    : MaintenanceApprovalStatus.UNVERIFIED;
}

// Compatibility labels only. The database stores the stage and decision in enum columns.
export function progressForClient(
  schedule: {
    status: unknown;
    approvalStatus?: unknown;
    workOrderProgress?: unknown;
  },
  assignedItems?: ChecklistItemReference[],
): Record<string, unknown> {
  const progress = normalizeChecklistProgressIds(
    schedule.workOrderProgress,
    assignedItems,
  );
  const decision = approvalEnum(
    schedule.approvalStatus ??
      progress.approvalStatus ??
      progress.workflowStatus,
    schedule.status,
  );
  const returned =
    schedule.status === MaintenanceStatus.IN_PROGRESS &&
    (decision === MaintenanceApprovalStatus.REJECTED ||
      decision === MaintenanceApprovalStatus.FOR_REPAIR);
  const returnedForRepair =
    decision === MaintenanceApprovalStatus.FOR_REPAIR &&
    progress.mechanicReturned === true;
  return {
    ...progress,
    workflowStatus: returned
      ? decision === MaintenanceApprovalStatus.REJECTED
        ? 'Returned'
        : returnedForRepair
          ? 'Returned'
          : decisionLabels[decision]
      : (stageLabels[schedule.status as MaintenanceStatus] ?? 'Pending'),
    approvalStatus: decisionLabels[decision],
    mechanicSubmitted:
      schedule.approvalStatus !== undefined
        ? schedule.status === MaintenanceStatus.DONE ||
          schedule.status === MaintenanceStatus.COMPLETED ||
          (schedule.status === MaintenanceStatus.IN_PROGRESS &&
            decision === MaintenanceApprovalStatus.FOR_REPAIR &&
            !returnedForRepair)
        : progress.mechanicSubmitted === true,
  };
}

export function stateForStorage(
  progress: Record<string, unknown>,
  status: unknown,
) {
  const { workflowStatus, approvalStatus, mechanicSubmitted, ...details } =
    progress;
  // mechanicSubmitted is a UI compatibility field; the database stores the enum status instead.
  void mechanicSubmitted;
  return {
    approvalStatus: approvalEnum(approvalStatus ?? workflowStatus, status),
    workOrderProgress: details as Prisma.InputJsonObject,
  };
}
