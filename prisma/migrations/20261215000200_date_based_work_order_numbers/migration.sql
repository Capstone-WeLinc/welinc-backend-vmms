-- Keep work-order numbers consistent with maintenance-log numbers by including
-- the Asia/Manila creation date while retaining the existing global sequence.
UPDATE "maintenance_schedules"
SET "work_order_number" =
  'WO-' || TO_CHAR("created_at" AT TIME ZONE 'Asia/Manila', 'YYYYMMDD') || '-' ||
  LPAD(SUBSTRING("work_order_number" FROM '^WO-([0-9]{6})$'), 6, '0')
WHERE "work_order_number" ~ '^WO-[0-9]{6}$';

ALTER TABLE "maintenance_schedules"
ALTER COLUMN "work_order_number" SET DEFAULT (
  'WO-' || TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila', 'YYYYMMDD') || '-' ||
  LPAD(NEXTVAL('maintenance_schedule_work_order_number_seq')::TEXT, 6, '0')
);
