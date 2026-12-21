// The optional referral details of route 1 (docs: repair integration, "details and photos").
// Built once, when the referral is queued, and stored with it: a resend carries identical values.
// No costs and no driver.
import { extname } from 'node:path';
import { isUUID } from 'class-validator';

/** The work order just before For Repair, which clears the failed items' parts and notes. */
export type WorkOrderBeforeRepair = {
  executionItems: Array<Record<string, unknown>>;
  partDetails: Record<string, unknown>;
  maintenanceRemarks: unknown;
  inspectedAt: string | null;
};

export type ReferralChecklistItem = {
  id: string;
  expectedResult: string | null;
  measurementLabel: string | null;
  measurementUnit: string | null;
  measurementMinimum: unknown;
  measurementMaximum: unknown;
};

export type ReferralPhoto = {
  photoId: string;
  checklistItemId: string;
  fileName: string;
};

/** The photo types VRMS keeps, among those VMMS accepts. */
export const REFERRAL_PHOTO_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

/** VRMS keeps the first 20. */
const MAX_PHOTOS = 20;

export function workOrderPhotoKey(
  scheduleId: string,
  photoId: string,
  fileName: string,
): string {
  return `work-orders/${scheduleId}/${photoId}${extname(fileName).toLowerCase()}`;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, max) || null;
}

function finite(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function findingDetails(
  itemId: string,
  before: WorkOrderBeforeRepair,
  checklistItem?: ReferralChecklistItem,
) {
  const execution = record(
    before.executionItems.find((item) => item.id === itemId),
  );
  const part = record(before.partDetails[itemId]);
  const mechanicNote = text(execution.note, 2000);
  const expectedResult = text(checklistItem?.expectedResult, 500);
  const label = text(checklistItem?.measurementLabel, 100);
  const value = finite(execution.measurementValue);
  const partsUsed = text(part.partsUsed, 200);
  const quantity = text(
    typeof part.quantity === 'number' ? String(part.quantity) : part.quantity,
    20,
  );
  return {
    ...(mechanicNote && { mechanicNote }),
    ...(expectedResult && { expectedResult }),
    ...(label &&
      value !== null && {
        measurement: {
          label,
          unit: text(checklistItem?.measurementUnit, 30) ?? '',
          value,
          min: finite(checklistItem?.measurementMinimum),
          max: finite(checklistItem?.measurementMaximum),
        },
      }),
    ...(partsUsed && { partsUsed }),
    ...(quantity && { quantity }),
  };
}

/** Cut to 255 characters, keeping the extension: route 18 reads the file type from it. */
function photoName(name: unknown, extension: string): string {
  const full = typeof name === 'string' ? name.trim() : '';
  const stem = full.toLowerCase().endsWith(extension)
    ? full.slice(0, -extension.length)
    : full;
  const suffix = full.toLowerCase().endsWith(extension)
    ? full.slice(-extension.length)
    : extension;
  return `${(stem || 'photo').slice(0, 255 - suffix.length)}${suffix}`;
}

/** The stored photos of the failed items. A file without a uuid or a stored copy is left out. */
export function referralPhotos(
  scheduleId: string,
  itemIds: string[],
  before: WorkOrderBeforeRepair,
): ReferralPhoto[] {
  const photos: ReferralPhoto[] = [];
  for (const checklistItemId of itemIds) {
    if (!isUUID(checklistItemId)) continue;
    const attachments = record(before.partDetails[checklistItemId]).attachments;
    if (!Array.isArray(attachments)) continue;
    for (const raw of attachments) {
      const attachment = record(raw);
      const { id, storageName } = attachment;
      if (typeof id !== 'string' || !isUUID(id)) continue;
      if (typeof storageName !== 'string') continue;
      const extension = extname(storageName).toLowerCase();
      if (!REFERRAL_PHOTO_TYPES[extension]) continue;
      if (storageName !== workOrderPhotoKey(scheduleId, id, storageName)) {
        continue;
      }
      photos.push({
        photoId: id,
        checklistItemId,
        fileName: photoName(attachment.name, extension),
      });
    }
  }
  return photos.slice(0, MAX_PHOTOS);
}
