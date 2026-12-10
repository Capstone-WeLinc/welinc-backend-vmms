ALTER TABLE "maintenance_schedules"
ADD COLUMN "bms_feed_version" INTEGER NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION increment_bms_maintenance_schedule_feed_version()
RETURNS trigger AS $$
BEGIN
  IF ROW(
    NEW."vehicle_id",
    NEW."work_order_number",
    NEW."start_date",
    NEW."target_due_date",
    NEW."expected_return_date",
    NEW."status",
    NEW."deleted_at"
  ) IS DISTINCT FROM ROW(
    OLD."vehicle_id",
    OLD."work_order_number",
    OLD."start_date",
    OLD."target_due_date",
    OLD."expected_return_date",
    OLD."status",
    OLD."deleted_at"
  ) THEN
    NEW."bms_feed_version" := OLD."bms_feed_version" + 1;
  ELSE
    NEW."bms_feed_version" := OLD."bms_feed_version";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER maintenance_schedule_bms_feed_version
BEFORE UPDATE ON "maintenance_schedules"
FOR EACH ROW
EXECUTE FUNCTION increment_bms_maintenance_schedule_feed_version();
