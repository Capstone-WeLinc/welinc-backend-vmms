DO $$
BEGIN
    CREATE TYPE "MaintenanceCostThresholdPeriod" AS ENUM ('MONTHLY', 'ANNUAL');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "maintenance_costing_settings"
ADD COLUMN IF NOT EXISTS "threshold_period" "MaintenanceCostThresholdPeriod" NOT NULL DEFAULT 'MONTHLY';

ALTER TABLE "maintenance_costing_vehicle_thresholds"
ADD COLUMN IF NOT EXISTS "threshold_period" "MaintenanceCostThresholdPeriod" NOT NULL DEFAULT 'MONTHLY';

ALTER TABLE "maintenance_costing_threshold_audit"
ADD COLUMN IF NOT EXISTS "previous_threshold_period" "MaintenanceCostThresholdPeriod",
ADD COLUMN IF NOT EXISTS "new_threshold_period" "MaintenanceCostThresholdPeriod";

ALTER TABLE "maintenance_costing_vehicle_threshold_audit"
ADD COLUMN IF NOT EXISTS "previous_threshold_period" "MaintenanceCostThresholdPeriod",
ADD COLUMN IF NOT EXISTS "new_threshold_period" "MaintenanceCostThresholdPeriod";

-- Historical audit rows are immutable. NULL cadence on rows created before this feature means MONTHLY.
COMMENT ON COLUMN "maintenance_costing_threshold_audit"."previous_threshold_period"
IS 'NULL means no previous threshold, or MONTHLY for a legacy row with a previous threshold; audit rows are append-only.';
COMMENT ON COLUMN "maintenance_costing_threshold_audit"."new_threshold_period"
IS 'NULL means no new threshold, or MONTHLY for a legacy row with a new threshold; audit rows are append-only.';
COMMENT ON COLUMN "maintenance_costing_vehicle_threshold_audit"."previous_threshold_period"
IS 'NULL means no previous threshold, or MONTHLY for a legacy row with a previous threshold; audit rows are append-only.';
COMMENT ON COLUMN "maintenance_costing_vehicle_threshold_audit"."new_threshold_period"
IS 'NULL means no new threshold, or MONTHLY for a legacy row with a new threshold; audit rows are append-only.';
