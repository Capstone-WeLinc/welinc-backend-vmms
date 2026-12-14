CREATE TYPE "MaintenanceCostThresholdPeriod" AS ENUM ('MONTHLY', 'ANNUAL');

ALTER TABLE "maintenance_costing_settings"
ADD COLUMN "threshold_period" "MaintenanceCostThresholdPeriod" NOT NULL DEFAULT 'MONTHLY';

ALTER TABLE "maintenance_costing_vehicle_thresholds"
ADD COLUMN "threshold_period" "MaintenanceCostThresholdPeriod" NOT NULL DEFAULT 'MONTHLY';

ALTER TABLE "maintenance_costing_threshold_audit"
ADD COLUMN "previous_threshold_period" "MaintenanceCostThresholdPeriod",
ADD COLUMN "new_threshold_period" "MaintenanceCostThresholdPeriod";

UPDATE "maintenance_costing_threshold_audit"
SET "previous_threshold_period" = 'MONTHLY'
WHERE "previous_threshold" IS NOT NULL;

UPDATE "maintenance_costing_threshold_audit"
SET "new_threshold_period" = 'MONTHLY'
WHERE "new_threshold" IS NOT NULL;

ALTER TABLE "maintenance_costing_vehicle_threshold_audit"
ADD COLUMN "previous_threshold_period" "MaintenanceCostThresholdPeriod",
ADD COLUMN "new_threshold_period" "MaintenanceCostThresholdPeriod";

UPDATE "maintenance_costing_vehicle_threshold_audit"
SET "previous_threshold_period" = 'MONTHLY'
WHERE "previous_threshold" IS NOT NULL;

UPDATE "maintenance_costing_vehicle_threshold_audit"
SET "new_threshold_period" = 'MONTHLY'
WHERE "new_threshold" IS NOT NULL;
