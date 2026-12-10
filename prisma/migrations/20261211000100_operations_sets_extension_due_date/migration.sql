ALTER TABLE "maintenance_schedule_extensions"
  ALTER COLUMN "requested_due_date" DROP NOT NULL,
  ADD COLUMN "approved_due_date" DATE;

ALTER TABLE "maintenance_schedule_extension_audits"
  ALTER COLUMN "requested_due_date" DROP NOT NULL,
  ADD COLUMN "approved_due_date" DATE;

UPDATE "maintenance_schedule_extensions"
SET "approved_due_date" = "requested_due_date"
WHERE "review_status" = 'APPROVED'
  AND "requested_due_date" IS NOT NULL;

UPDATE "maintenance_schedule_extension_audits"
SET "approved_due_date" = "requested_due_date"
WHERE "event_type" = 'APPROVED'
  AND "requested_due_date" IS NOT NULL;
