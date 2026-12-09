ALTER TYPE "MaintenanceStatus" RENAME VALUE 'PENDING' TO 'UPCOMING';

UPDATE "maintenance_schedules"
SET "work_order_progress" = jsonb_set(
  "work_order_progress",
  '{overdueFromStatus}',
  '"UPCOMING"'::jsonb
)
WHERE "work_order_progress"->>'overdueFromStatus' = 'PENDING';
