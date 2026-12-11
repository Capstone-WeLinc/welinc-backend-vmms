-- `MaintenanceSchedule.vehicleId` is stored as the quoted camel-case
-- `vehicleId` column. The feed-version trigger must use that physical name.
CREATE OR REPLACE FUNCTION increment_bms_maintenance_schedule_feed_version()
RETURNS trigger AS $$
BEGIN
  IF ROW(
    NEW."vehicleId",
    NEW."work_order_number",
    NEW."start_date",
    NEW."target_due_date",
    NEW."expected_return_date",
    NEW."status",
    NEW."deleted_at"
  ) IS DISTINCT FROM ROW(
    OLD."vehicleId",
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
