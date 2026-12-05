ALTER TABLE "maintenance_schedules"
ALTER COLUMN "work_order_number" SET DEFAULT (
  'WO-' || LPAD(
    NEXTVAL('maintenance_schedule_work_order_number_seq')::TEXT,
    6,
    '0'
  )
);
