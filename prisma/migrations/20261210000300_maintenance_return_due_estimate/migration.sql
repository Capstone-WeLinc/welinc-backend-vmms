-- Derive the return date from the maintenance due date. Odometer schedules have
-- no stored calendar due date, so their estimate is supplied from prediction
-- history when the schedule is saved; discard any prior manually entered value.
UPDATE "maintenance_schedules"
SET "expected_return_date" = "target_due_date"
WHERE "target_due_date" IS NOT NULL
  AND "expected_return_date" IS DISTINCT FROM "target_due_date";

UPDATE "maintenance_schedules"
SET "expected_return_date" = NULL
WHERE "target_due_date" IS NULL
  AND "expected_return_date" IS NOT NULL;
